package wiki

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tarkov-toolbox/internal/db"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Route the client's real GETs to an offline server without adding an endpoint
// override to the application or changing the process-wide HTTP transport.
func localTransport(t *testing.T, handler http.HandlerFunc) http.RoundTripper {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	target, _ := url.Parse(upstream.URL)
	return transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Scheme != "https" || r.Header.Get("Cookie") != "" || r.Header.Get("X-Access-Token") != "" {
			t.Errorf("unexpected outbound request: %s %v", r.Method, r.URL)
		}
		local := r.Clone(r.Context())
		local.URL.Scheme, local.URL.Host = target.Scheme, target.Host
		return upstream.Client().Transport.RoundTrip(local)
	})
}

var sample = Task{Name: "背景调查", English: "Unused", Wiki: origin + "/wiki/Background_Check?foo=bar#Guide"}

func fixtureTask(_ context.Context, _, _ string, _ Task) (Task, error) { return sample, nil }

func newClient(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	c := New(store, t.Context(), fixtureTask)
	c.api.Transport = localTransport(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.Host != "escapefromtarkov.fandom.com" || (r.URL.Path != "/zh/api.php" && r.URL.Path != "/api.php") ||
			q.Get("action") != "parse" || q.Get("formatversion") != "2" || q.Get("redirects") != "1" || q.Get("format") != "json" || !strings.Contains(q.Get("prop"), "text") {
			t.Errorf("unexpected API request: %s %s", r.Host, r.URL)
		}
		w.Header().Set("Content-Type", "application/json")
		handler(w, r)
	})
	return c
}

func pageResponse(w http.ResponseWriter, title, text string) {
	_ = json.NewEncoder(w).Encode(map[string]any{"parse": map[string]any{"title": title, "text": text, "pageid": 134}})
}

const zhHTML = `<div class="mw-parser-output"><h2>任务目标</h2><p>ignored</p>
<h2><span class="mw-headline">任务攻略</span><span class="mw-editsection">[编辑]</span></h2>
<p>前往海关，在三层宿舍二楼找到钥匙。</p><h3>宿舍</h3><p>进入 205 室。</p>
<h2>备注</h2><p>携带怀表后安全撤离。</p><h2>任务奖励</h2><p>ignored</p></div>`

func TestChineseGuideAndRedirect(t *testing.T) {
	var calls atomic.Int32
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/zh/api.php" || r.URL.Query().Get("page") != sample.Name {
			t.Errorf("not Chinese first: %s", r.URL)
		}
		pageResponse(w, "背景调查（任务）", zhHTML)
	})
	g, err := c.Guide(t.Context(), "regular", "task", false)
	if err != nil || calls.Load() != 1 || g.Language != "zh" || g.FallbackUsed || g.Cached || g.Stale ||
		g.WikiURL != origin+"/zh/wiki/"+url.PathEscape("背景调查（任务）") || g.EnWikiURL != origin+"/wiki/Background_Check" ||
		g.PageTitle != "背景调查（任务）" || len(g.Sections) != 2 || g.Sections[0].Title != "任务攻略" ||
		!strings.Contains(g.Sections[0].HTML, "205") || strings.Contains(g.Sections[1].HTML, "ignored") {
		t.Fatalf("Chinese guide: %+v err=%v calls=%d", g, err, calls.Load())
	}
}

func TestEnglishFallback(t *testing.T) {
	for name, stub := range map[string]string{
		"missing": "", "offline": "429", "empty": "<h2>攻略</h2><p>&nbsp;</p>",
		"no walkthrough":  "<h2>任务目标</h2><p>去海关取得一块怀表。</p>",
		"stub":            "<h2>指南</h2>本章节待补充。<table class='va-navbox-border'><tr><td>任务列表和其他内容</td></tr></table>",
		"item table only": `<h2>任务攻略</h2><table><tr><th>任务相关物品</th></tr><tr><td><img src="https://static.wikia.nocookie.net/item.png" width="320" height="48">物品名称和数量要求</td></tr></table>`,
	} {
		t.Run(name, func(t *testing.T) {
			var calls atomic.Int32
			c := newClient(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.URL.Path == "/zh/api.php" {
					switch stub {
					case "":
						fmt.Fprint(w, `{"error":{"code":"missingtitle"}}`)
					case "429":
						w.WriteHeader(http.StatusTooManyRequests)
					default:
						pageResponse(w, sample.Name, stub)
					}
					return
				}
				if r.URL.Query().Get("page") != "Background Check" || !strings.Contains(r.URL.Query().Get("prop"), "langlinks") {
					t.Errorf("unexpected English lookup: %v", r.URL)
				}
				pageResponse(w, "Resolved EN", `<h2>Notes</h2><p>Bring the key first.</p><h2>Guide</h2>Walk to room 205.`)
			})
			g, err := c.Guide(t.Context(), "pve", "id", false)
			if err != nil || calls.Load() != 2 || g.Language != "en" || !g.FallbackUsed || g.WikiURL != origin+"/wiki/Resolved_EN" || g.EnWikiURL != g.WikiURL || len(g.Sections) != 2 {
				t.Fatalf("fallback: %+v, %v; calls=%d", g, err, calls.Load())
			}
		})
	}
}

func TestLanglinkUsesTitleOnly(t *testing.T) {
	var count atomic.Int32
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		count.Add(1)
		switch r.URL.Query().Get("page") {
		case "背景调查":
			fmt.Fprint(w, `{"error":{"code":"missingtitle"}}`)
		case "English name":
			fmt.Fprint(w, `{"parse":{"title":"Canonical","text":"<h2>Guide</h2>Go to the station.","langlinks":[{"lang":"zh","title":"旧译名","url":"https://invalid.example/"}]}}`)
		case "旧译名":
			if r.URL.Path != "/zh/api.php" {
				t.Errorf("incorrect language: %s", r.URL)
			}
			pageResponse(w, "旧译名", zhHTML)
		default:
			t.Errorf("unexpected page: %s", r.URL)
		}
	})
	g, err := c.fetch(t.Context(), Task{Name: sample.Name, English: "English name"})
	if err != nil || count.Load() != 3 || g.Language != "zh" || g.PageTitle != "旧译名" || g.EnWikiURL != origin+"/wiki/Canonical" {
		t.Fatalf("langlink: %+v %v", g, err)
	}
}

func TestGuideCacheLifetimeForceStaleAndRestart(t *testing.T) {
	var upstream, lookup atomic.Int32
	var fail atomic.Bool
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		n := upstream.Add(1)
		if fail.Load() {
			w.WriteHeader(429)
			return
		}
		pageResponse(w, fmt.Sprintf("版本%d", n), zhHTML)
	})
	file := filepath.Join(t.TempDir(), "wiki.db")
	open := func() *db.Store {
		store, err := db.Open(file)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { store.Close() })
		return store
	}
	c.store = open()
	c.lookup = func(_ context.Context, mode, id string, previous Task) (Task, error) {
		lookup.Add(1)
		if mode == "regular" && lookup.Load() > 1 && previous != sample {
			t.Errorf("lost cached source: %+v", previous)
		}
		return sample, nil
	}
	now := time.Unix(1800000000, 0)
	c.now = func() time.Time { return now }
	read := func(force bool) Guide {
		g, err := c.Guide(t.Context(), "regular", "task", force)
		if err != nil {
			t.Fatal(err)
		}
		return g
	}
	first := read(false)
	if first.Cached || first.ExpiresAt-first.UpdatedAt != 86400 || first.UpdatedAt != now.Unix() || upstream.Load() != 1 {
		t.Fatal(first)
	}
	if err := c.store.Close(); err != nil {
		t.Fatal(err)
	}
	restarted := New(open(), t.Context(), c.lookup)
	restarted.now, restarted.api = c.now, c.api
	c = restarted
	now = now.Add(24*time.Hour - time.Second)
	if g := read(false); !g.Cached || g.Stale || g.UpdatedAt != first.UpdatedAt || upstream.Load() != 1 || lookup.Load() != 1 {
		t.Fatalf("cache hit: %+v", g)
	}
	now = now.Add(time.Second)
	if g := read(false); g.Cached || g.UpdatedAt != now.Unix() || g.PageTitle != "版本2" || upstream.Load() != 2 {
		t.Fatalf("expired: %+v", g)
	}
	now = now.Add(time.Minute)
	forced := read(true)
	if forced.Cached || forced.PageTitle != "版本3" || upstream.Load() != 3 {
		t.Fatalf("force: %+v", forced)
	}
	fail.Store(true)
	now = now.Add(25 * time.Hour)
	stale := read(false)
	if !stale.Stale || !stale.Cached || !strings.Contains(stale.Warning, "缓存") || stale.PageTitle != forced.PageTitle || stale.ExpiresAt != forced.ExpiresAt || upstream.Load() != 5 {
		t.Fatalf("stale: %+v", stale)
	}
	if _, err := c.Guide(t.Context(), "pve", "task", false); !errors.Is(err, ErrUnavailable) {
		t.Errorf("cache crossed mode: %v", err)
	}
	fail.Store(false)
	if recovered := read(false); recovered.Cached || recovered.Stale || recovered.Warning != "" || recovered.UpdatedAt != now.Unix() {
		t.Fatalf("did not retry expired entry: %+v", recovered)
	}
}

func TestGuideConcurrent(t *testing.T) {
	var calls atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		pageResponse(w, "背景调查", zhHTML)
	})
	var readers, ready sync.WaitGroup
	for range 24 {
		ready.Add(1)
		readers.Go(func() {
			ready.Done()
			g, err := c.Guide(t.Context(), "pve", "same", false)
			if err != nil || g.Language != "zh" {
				t.Errorf("read: %+v %v", g, err)
			}
		})
	}
	ready.Wait()
	<-started
	close(release)
	readers.Wait()
	if calls.Load() != 1 {
		t.Fatalf("got %d upstream calls", calls.Load())
	}
}

func TestExpiredGuideSurvivesNetworkFailures(t *testing.T) {
	for _, cause := range []error{context.DeadlineExceeded, errors.New("connection refused")} {
		t.Run(cause.Error(), func(t *testing.T) {
			c := newClient(t, func(w http.ResponseWriter, _ *http.Request) {
				pageResponse(w, "背景调查", zhHTML)
			})
			first, err := c.Guide(t.Context(), "regular", "task", false)
			if err != nil {
				t.Fatal(err)
			}
			c.now = func() time.Time { return time.Unix(first.ExpiresAt, 0) }
			c.api.Transport = transportFunc(func(*http.Request) (*http.Response, error) {
				return nil, cause
			})
			g, err := c.Guide(t.Context(), "regular", "task", false)
			if err != nil || !g.Stale || !g.Cached || g.Warning == "" || g.UpdatedAt != first.UpdatedAt ||
				g.Sections[0] != first.Sections[0] || strings.Contains(g.Warning, cause.Error()) {
				t.Fatalf("network fallback: %+v, %v", g, err)
			}
		})
	}
}

func TestEmptyAndBrokenPagesNeverCached(t *testing.T) {
	for _, tc := range []struct {
		body string
		want error
	}{
		{`{"parse":{"title":"x","text":"<h2>Guide</h2>..."}}`, ErrNoGuide},
		{`{"error":{"code":"maxlag"}}`, ErrUnavailable},
		{`not JSON`, ErrUnavailable},
	} {
		c := newClient(t, func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, tc.body) })
		_, err := c.Guide(t.Context(), "regular", "bad", false)
		payload, _, dbErr := c.store.WikiGuide(t.Context(), "regular", "bad")
		if !errors.Is(err, tc.want) || dbErr != nil || len(payload) != 0 {
			t.Fatalf("got %v, cache=%d %v", err, len(payload), dbErr)
		}
	}
}
