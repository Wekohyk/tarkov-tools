package tarkovdev

import (
	"compress/gzip"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"tarkov-toolbox/internal/db"
)

// Reduced /{mode}/{resource} responses. Translation keys preserve the
// upstream casing: item "Name", task "name", and a bare objective ID.
func sampleResources() map[string]string {
	return map[string]string{
		"items": `{"items":{"i":{"id":"i","name":"i Name","shortName":"i ShortName","lastLowPrice":null,"avg24hPrice":null,
			"sellToTrader":[{"trader":"tr","price":50,"currency":"EUR","priceRUB":6355}],"buyFromTrader":[]}},"itemCategories":{}}`,
		"items_zh": `{"i Name":"轻量化枪托","i ShortName":"枪托"}`,
		"items_en": `{"i Name":"Light Weight buttstock","i ShortName":"Stock"}`,
		"tasks": `{"tasks":{"t":{"id":"t","name":"t name","trader":"tr","map":"m","objectives":[
			{"id":"o","description":"o","type":"visit","maps":["m"],"zones":[{"map":"m","position":{"x":156.2,"y":25.52,"z":-83.59}}]}],
			"finishRewards":{"traderStanding":[{"trader":"tr","standing":0.1}],"items":[{"item":"i","count":1,"attributes":{}}]}}},
			"questItems":{"q":{"name":"q Name"}},"achievements":{},"prestige":[]}`,
		"tasks_zh": `{"t name":"新手上路","o":"前往站点"}`,
		"tasks_en": `{"t name":"First in Line","o":"Visit the station"}`,
		"maps": `{"maps":{"m":{"id":"m","name":"m Name","normalizedName":"factory",
			"extracts":[{"name":"Gate m","faction":"pmc","position":{"x":-17.53,"y":1.99,"z":-61.27}}],
			"locks":[{"lockType":"door","key":"i","needsPower":false}]}},"mobs":{}}`,
		"maps_zh": `{"m Name":"工厂","Gate m":"医疗帐篷大门"}`,
		"maps_en": `{"m Name":"Factory","Gate m":"Med Tent Gate"}`,
		"hideout": `{"s":{"id":"s","name":"hideout_area_6_name","levels":[{"level":1,
			"itemRequirements":[{"item":"i","count":4,"attributes":{"foundInRaid":false}}]}]}}`,
		"hideout_zh": `{"hideout_area_6_name":"集水器"}`,
		"hideout_en": `{"hideout_area_6_name":"Water Collector"}`,
		"crafts": `[{"id":"c","station":"s","level":3,"duration":19500,"requiredItems":[{"item":"i","count":0.66,"attributes":{}}],
			"productItem":{"item":"i","count":1,"attributes":{}}}]`,
		"traders":    `{"tr":{"id":"tr","name":"tr Nickname","currency":"RUB","levels":[{"level":2,"requiredPlayerLevel":15,"requiredReputation":0.2,"requiredCommerce":10000}]}}`,
		"traders_zh": `{"tr Nickname":"商人"}`,
		"traders_en": `{"tr Nickname":"Trader"}`,
	}
}

func TestPublicJSONAndCachedRoundTrip(t *testing.T) {
	wire := sampleResources()
	var calls atomic.Int32
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		key := path.Base(r.URL.Path)
		if r.Method != http.MethodGet || r.Header.Get("Accept-Encoding") != "gzip" || wire[key] == "" {
			t.Errorf("unexpected request %s %s %v", r.Method, r.URL, r.Header)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Encoding", "gzip")
		z := gzip.NewWriter(w)
		fmt.Fprintf(z, `{"data":%s}`, wire[key])
		if err := z.Close(); err != nil {
			t.Error(err)
		}
	})
	for _, mode := range db.Modes {
		for range 2 {
			d, err := c.Load(t.Context(), mode, false)
			if err != nil || len(d.Updated) != 16 || len(d.Issues) != 0 {
				t.Fatalf("%s: %+v, %v", mode, d, err)
			}
			i := d.Items.Items["i"]
			if i.LastLowPrice != 0 || i.Avg24hPrice != 0 || i.SellToTrader[0].PriceRUB != 6355 || d.ItemText.ZH[i.Name] != "轻量化枪托" {
				t.Fatal(i)
			}
			task := d.Tasks.Tasks["t"]
			o := task.Objectives[0]
			if d.TaskText.EN[task.Name] != "First in Line" || d.TaskText.ZH[o.Description] != "前往站点" ||
				o.Zones[0].Map != "m" || *o.Zones[0].Position.Z != -83.59 || task.FinishRewards.TraderStanding[0].Standing != 0.1 {
				t.Fatal(task)
			}
			m := d.Maps.Maps["m"]
			if d.MapText.ZH[m.Extracts[0].Name] != "医疗帐篷大门" || m.Locks[0].Key != "i" ||
				d.Hideout["s"].Levels[0].ItemRequirements[0].Count != 4 || d.Crafts[0].RequiredItems[0].Count != 1 ||
				d.TraderText.ZH[d.Traders["tr"].Name] != "商人" || d.Traders["tr"].Currency != "RUB" ||
				len(d.Traders["tr"].Levels) != 1 || d.Traders["tr"].Levels[0] != (TraderLevel{2, 15, .2, 10000}) {
				t.Fatal("missing map, hideout, craft or trader data")
			}
		}
	}
	if calls.Load() != 42 {
		t.Fatalf("got %d requests, want 13 per mode and 3 shared traders", calls.Load())
	}
}

type slowResources map[string]string

func (wire slowResources) RoundTrip(req *http.Request) (*http.Response, error) {
	name := path.Base(req.URL.Path)
	delay := 6 * time.Second
	if name == "items" {
		delay = 17 * time.Second
	}
	select {
	case <-req.Context().Done():
		return nil, req.Context().Err()
	case <-time.After(delay):
	}
	body := io.NopCloser(strings.NewReader(`{"data":` + wire[name] + `}`))
	return &http.Response{StatusCode: http.StatusOK, Body: body}, nil
}

func TestSlowDownloadAndQueuedResources(t *testing.T) {
	// Advance virtual time past both old cutoffs without network I/O.
	synctest.Test(t, func(t *testing.T) {
		store, err := db.Open(":memory:")
		if err != nil {
			t.Fatal(err)
		}
		defer store.Close()
		c := New(store, "https://offline.invalid", nil)
		c.http.Transport = slowResources(sampleResources())
		start := time.Now()
		d, err := c.Load(t.Context(), "regular", true)
		if err != nil || len(d.Updated) != 16 || len(d.Missing) != 0 || len(d.Items.Items) == 0 {
			t.Fatalf("after %v: data=%+v err=%v", time.Since(start), d, err)
		}
		if time.Since(start) <= 45*time.Second {
			t.Fatal("test did not exercise the full batch timeout")
		}
	})
}

func TestSafeFailureReasons(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{context.DeadlineExceeded, "超时"},
		{&net.DNSError{Name: "host.invalid"}, "DNS"},
		{&net.OpError{Op: "proxyconnect", Err: errors.New("private")}, "HTTPS_PROXY"},
		{&tls.CertificateVerificationError{Err: errors.New("private")}, "证书"},
		{io.ErrUnexpectedEOF, "下载中断"},
		{errors.New("private"), "连接失败"},
	} {
		wrapped := &url.Error{Op: "Get", URL: "https://private:secret@host.invalid/", Err: tc.err}
		reason := failureReason(wrapped)
		if !strings.Contains(reason, tc.want) || strings.Contains(reason, "private") || strings.Contains(reason, "secret") {
			t.Errorf("%T: %s", tc.err, reason)
		}
	}
}

func TestIncompleteSnapshotWithoutUsableData(t *testing.T) {
	wire := sampleResources()
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		key := path.Base(r.URL.Path)
		switch key {
		case "crafts", "tasks_en", "traders_en":
			fmt.Fprintf(w, `{"data":%s}`, wire[key])
			return
		}
		http.Error(w, "private upstream response", http.StatusForbidden)
	})
	d, err := c.Load(t.Context(), "regular", true)
	var unavailable *UnavailableError
	if d != nil || !errors.As(err, &unavailable) || unavailable.Resource != "regular/items" ||
		!strings.Contains(err.Error(), "HTTP 403") || strings.Contains(err.Error(), "private") {
		t.Fatalf("data=%+v err=%v", d, err)
	}
}

func TestCacheFallbackReportsCause(t *testing.T) {
	c := clientFor(t, func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unavailable", http.StatusTooManyRequests)
	})
	if err := c.store.SaveCache(t.Context(), "regular/items", db.CacheEntry{
		UpdatedAt: 100, Payload: []byte(`{"data":{"items":{"a":{"name":"saved"}}}}`),
	}); err != nil {
		t.Fatal(err)
	}
	d, err := c.Load(t.Context(), "regular", true)
	if err != nil || len(d.Stale) != 1 || len(d.Missing) != 15 || len(d.Issues) != 16 || d.Items.Items["a"].Name != "saved" ||
		!strings.Contains(d.Issues["regular/items"], "HTTP 429") || !strings.Contains(d.Issues["regular/maps"], "HTTP 429") {
		t.Fatalf("data=%+v err=%v", d, err)
	}
}
