package tarkovdev

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"tarkov-toolbox/internal/db"
)

func clientFor(t *testing.T, fn http.HandlerFunc) *Client {
	t.Helper()
	upstream := httptest.NewServer(fn)
	t.Cleanup(upstream.Close)
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	c := New(store, upstream.URL, upstream.Client())
	c.delay = time.Millisecond
	return c
}

func TestCacheAndConditionalRefresh(t *testing.T) {
	var calls atomic.Int32
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/regular/items" {
			t.Errorf("path: %s", r.URL.Path)
		}
		if calls.Add(1) == 1 {
			if r.Header.Get("If-None-Match") != "" {
				t.Error("sent ETag on first request")
			}
			w.Header().Set("ETag", `W/"first"`)
			io.WriteString(w, `{"data":{"items":{"abc":{"name":"name","unneeded":"not-persisted","sellToTrader":[{"trader":{"id":"tr"},"priceRUB":600}]}}}}`)
			return
		}
		if r.Header.Get("If-None-Match") != `W/"first"` {
			t.Error("ETag missing")
		}
		w.WriteHeader(http.StatusNotModified)
	})
	now := time.Unix(1790000000, 0)
	c.now = func() time.Time { return now }
	read := func(force bool, wantCalls int32, wantStamp int64) {
		t.Helper()
		var data Items
		r := bind("regular/items", &data, func(v Items) bool { return len(v.Items) > 0 })
		stamp, stale, err := c.loadOne(t.Context(), r, force)
		if err != nil || stale || calls.Load() != wantCalls || stamp != wantStamp {
			t.Fatalf("read: %d %v %v; requests: %d", stamp, stale, err, calls.Load())
		}
		if data.Items["abc"].SellToTrader[0].Trader != "tr" {
			t.Fatal("lost trader ref")
		}
	}
	first := now.Unix()
	read(false, 1, first)
	now = now.Add(TTL - time.Second)
	read(false, 1, first)
	now = now.Add(time.Second)
	read(false, 2, now.Unix())
	now = now.Add(time.Minute)
	read(true, 3, now.Unix())
	entry, err := c.store.Cache(t.Context(), "regular/items")
	if err != nil || entry.ETag != `W/"first"` || bytes.Contains(entry.Payload, []byte("not-persisted")) {
		t.Fatalf("cached %+v: %v", entry, err)
	}
}

func TestFailurePolicy(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		tries  int32
	}{
		{"unavailable", 503, "", 4}, {"throttled", 429, "", 4}, {"missing", 404, "", 1}, {"malformed", 200, "{", 4}, {"wrong schema", 200, `{"data":{"items":{}}}`, 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var count atomic.Int32
			c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
				count.Add(1)
				w.WriteHeader(tc.status)
				io.WriteString(w, tc.body)
			})
			var data Items
			r := bind("regular/items", &data, func(v Items) bool { return len(v.Items) > 0 })
			if _, _, err := c.loadOne(t.Context(), r, false); err == nil || count.Load() != tc.tries {
				t.Fatalf("cold %v, count %d", err, count.Load())
			}
			cached := db.CacheEntry{ETag: "v1", Payload: []byte(`{"data":{"items":{"a":{"name":"old"}}}}`), UpdatedAt: 1000}
			if err := c.store.SaveCache(t.Context(), r.key, cached); err != nil {
				t.Fatal(err)
			}
			stamp, stale, err := c.loadOne(t.Context(), r, false)
			if err == nil || !stale || stamp != cached.UpdatedAt || data.Items["a"].Name != "old" || count.Load() != 2*tc.tries {
				t.Fatalf("stale=%v stamp=%d err=%v count=%d", stale, stamp, err, count.Load())
			}
		})
	}
}

func TestRetryRecovery(t *testing.T) {
	var calls atomic.Int32
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) < 4 {
			http.Error(w, "later", 502)
			return
		}
		io.WriteString(w, `{"data":[{"id":"c","requiredItems":[{"item":{"id":"a"},"count":0.66,"attributes":[{"name":"foundInRaid","value":"true"}]}]}]}`)
	})
	var crafts []Craft
	_, stale, err := c.loadOne(t.Context(), bind("regular/crafts", &crafts, func(x []Craft) bool { return len(x) > 0 }), false)
	if err != nil || stale || calls.Load() != 4 || len(crafts) != 1 {
		t.Fatalf("retry result %v %v", stale, err)
	}
	input := crafts[0].RequiredItems[0]
	if !input.Attributes.FoundInRaid || input.Count != 1 || input.Item != "a" {
		t.Fatal(input)
	}
}

func TestExpiredCacheSurvivesNetworkCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		cancel()
		<-r.Context().Done()
	})
	var data Items
	r := bind("regular/items", &data, func(v Items) bool { return len(v.Items) > 0 })
	old := db.CacheEntry{Payload: []byte(`{"data":{"items":{"a":{"name":"saved"}}}}`), UpdatedAt: 1000}
	if err := c.store.SaveCache(ctx, r.key, old); err != nil {
		t.Fatal(err)
	}
	stamp, stale, err := c.loadOne(ctx, r, false)
	if err == nil || !stale || stamp != old.UpdatedAt || data.Items["a"].Name != "saved" {
		t.Fatalf("cache fallback: stamp %d stale %v err %v", stamp, stale, err)
	}
}

func TestLoadModeConcurrencyAndTranslations(t *testing.T) {
	var active, peak, total atomic.Int32
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		n := active.Add(1)
		defer active.Add(-1)
		total.Add(1)
		for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
		}
		time.Sleep(4 * time.Millisecond)
		name := path.Base(r.URL.Path)
		mode := "pvp-season"
		if strings.HasPrefix(name, "traders") {
			mode = "regular"
		}
		if r.URL.Path != "/"+mode+"/"+name {
			t.Errorf("invalid path %s", r.URL.Path)
		}
		switch name {
		case "maps", "tasks", "items":
			fmt.Fprintf(w, `{"data":{"%s":{"example":{"id":"example"}}}}`, name)
		case "hideout", "traders":
			io.WriteString(w, `{"data":{"abc":{"name":"ABC"}}}`)
		case "crafts":
			io.WriteString(w, `{"data":[{"id":"c"}]}`)
		case "tasks_zh":
			http.NotFound(w, r)
		default:
			io.WriteString(w, `{"data":{"a":"Alpha"}}`)
		}
	})
	d, err := c.Load(t.Context(), "pvp-season", false)
	if err != nil || total.Load() != 16 || peak.Load() != 2 {
		t.Fatalf("requests %d, peak %d, error %v", total.Load(), peak.Load(), err)
	}
	if len(d.Missing) != 1 || d.Missing[0] != "pvp-season/tasks_zh" || d.TaskText.Text("a", "fallback") != "Alpha" {
		t.Fatalf("fallback %+v", d.Missing)
	}
	if _, err = c.Load(t.Context(), "fake", false); err == nil {
		t.Fatal("invalid mode accepted")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = c.Load(ctx, "regular", true); err == nil {
		t.Fatal("cancelled load succeeded")
	}
}

func TestUpgradeLegacyTaskCache(t *testing.T) {
	var calls atomic.Int32
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") != "" {
			t.Error("legacy etag sent")
		}
		if calls.Add(1) == 1 {
			w.WriteHeader(403)
			return
		}
		io.WriteString(w, `{"data":{"prestige":[{"id":"p","name":"tier","prestigeLevel":2,"conditions":[
 {"type":"playerLevel","playerLevel":30},
 {"type":"taskStatus","task":{"id":"q"},"count":null,"status":["complete"]},
 {"type":"skill","skill":"Strength","level":10},
 {"type":"hideoutStation","station":"s","stationLevel":2},
 {"type":"haveItem","items":["r"],"count":15000000,"foundInRaid":true}
 ],"rewards":{"items":[{"item":"r","count":1}]}}],"tasks":{"q":{
 "requiredPrestige":"p","factionName":"BEAR","kappaRequired":true,"restartable":true,"lightkeeperRequired":true,
 "availableDelaySecondsMin":10,"availableDelaySecondsMax":20,
 "traderRequirements":[{"requirementType":"reputation","compareMethod":">=","value":0.25,"trader":"f"}],
 "failConditions":[{"type":"taskStatus","task":"b","status":["complete"]}],
 "otherRequirements":[{"type":"globalVariable","variableId":"v","value":4,"traders":["f"]}],
 "startRewards":{"traderUnlock":["f"]}}}}}`)
	})
	ctx := t.Context()
	old := db.CacheEntry{ETag: "legacy", UpdatedAt: time.Now().Unix(), Payload: []byte(`{"schema":2,"data":{"tasks":{"q":{"name":"old"}}}}`)}
	if err := c.store.SaveCache(ctx, "regular/tasks", old); err != nil {
		t.Fatal(err)
	}
	var d Data
	r := resources("regular", &d)[1]
	if _, stale, err := c.loadOne(ctx, r, false); !stale || err == nil || d.Tasks.Tasks["q"].Name != "old" {
		t.Fatal(stale, err)
	}
	for range 2 {
		d.Tasks = Tasks{}
		if _, stale, err := c.loadOne(ctx, r, false); stale || err != nil {
			t.Fatal(stale, err)
		}
		p := d.Prestige[0]
		x := p.Conditions
		if p.Name != "tier" || len(x) != 5 || x[0].PlayerLevel != 30 || x[1].Task != "q" || x[1].Count != 0 || x[1].Status[0] != "complete" || x[2].Skill != "Strength" || x[2].Level != 10 || x[3].Station != "s" || x[3].StationLevel != 2 || x[4].Items[0] != "r" || x[4].Count != 15000000 || !x[4].FoundInRaid || p.Rewards.Items[0].Count != 1 {
			t.Fatal(p)
		}
		q := d.Tasks.Tasks["q"]
		if !q.Restartable || !q.KappaRequired || !q.LightkeeperRequired || q.FactionName != "BEAR" || q.AvailableDelaySecondsMin != 10 || q.AvailableDelaySecondsMax != 20 || q.RequiredPrestige != "p" || d.Prestige[0].PrestigeLevel != 2 || q.TraderRequirements[0].Value != .25 || q.FailConditions[0].Task != "b" || q.OtherRequirements[0].VariableID != "v" || q.StartRewards.TraderUnlock[0] != "f" {
			t.Fatal(q)
		}
	}
	entry, err := c.store.Cache(ctx, r.key)
	if err != nil || calls.Load() != 2 || !bytes.Contains(entry.Payload, []byte(`"schema":3`)) {
		t.Fatal(calls.Load(), err)
	}
}
