package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"tarkov-toolbox/internal/db"
	"tarkov-toolbox/internal/wiki"
)

func TestWikiAuthenticationAndValidation(t *testing.T) {
	const task = "/api/tasks/start/guide?mode=pve"
	const image = "/api/wiki/image?url="
	h := start(t, "test-token-wiki")
	h.do("GET", task, "", 401)
	h.do("GET", image, "", 401)
	h.do("GET", task+"&refresh=1", "", 401)
	h.do("GET", "/api/tasks/missing/guide?mode=nope", "", 400, "X-Access-Token", h.token)
	for _, raw := range []string{"", "http://static.wikia.nocookie.net/map", "https://localhost/a", "https://[::1]/map", "https://10.0.0.1/a", "https://notfandom.com/a", "https://static.wikia.nocookie.net.evil.example/file"} {
		h.do("GET", image+url.QueryEscape(raw), "", 400, "X-Access-Token", h.token)
	}
	if h.calls.Load() != 0 {
		t.Fatal("invalid or unauthorized requests loaded catalog")
	}
	h.do("GET", "/api/tasks/missing/guide?mode=pve", "", 404, "X-Access-Token", h.token)
}

func TestWikiCacheRoutesAndSingleTaskRefresh(t *testing.T) {
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	const img = "https://static.wikia.nocookie.net/task-map.png"
	const route = "/api/tasks/start/guide?mode=pve"
	now := time.Now()
	payload := []byte(`{"Task":{"Name":"任务甲","English":"A"},"Guide":{"language":"zh","sections":[{"title":"任务攻略","html":"<p>从海关撤离。</p>"}]}}`)
	if err = store.SaveWikiGuide(t.Context(), "pve", "start", payload, now.Unix()); err != nil {
		t.Fatal(err)
	}
	if err = store.SaveWikiImage(t.Context(), img, db.WikiImage{MediaType: "image/png", Payload: []byte("test-image")}, now.Unix(), now.Add(-wiki.TTL).Unix()); err != nil {
		t.Fatal(err)
	}
	// A persisted hit works before any catalog load, including a cold startup.
	handler, err := New(store, nil, Config{Token: "test-token-wiki"})
	if err != nil {
		t.Fatal(err)
	}
	h := harness{t: t, http: handler, token: "test-token-wiki"}
	cookie := h.do("POST", "/api/auth/login", `{"token":"test-token-wiki"}`, 204).Result().Cookies()[0].String()
	w := h.do("GET", route, "", 200, "Cookie", cookie)
	var g wiki.Guide
	if err := json.Unmarshal(w.Body.Bytes(), &g); err != nil || !g.Cached || g.Stale || g.ExpiresAt-g.UpdatedAt != 86400 {
		t.Fatalf("guide: %+v %v", g, err)
	}
	w = h.do("GET", "/api/wiki/image?url="+url.QueryEscape(img), "", 200, "Cookie", cookie)
	if w.Header().Get("Content-Type") != "image/png" || w.Body.String() != "test-image" || w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("missing image or headers")
	}
	// Substitute only the task lookup, leaving the real route, SQLite and
	// refresh logic in use. Failure must not rewrite or extend the old row.
	calls := 0
	s := &Server{wiki: wiki.New(store, t.Context(), func(_ context.Context, mode, id string, previous wiki.Task) (wiki.Task, error) {
		calls++
		if mode != "pve" || id != "start" || previous.Name != "任务甲" {
			t.Fatalf("wrong lookup %s %s %v", mode, id, previous)
		}
		return wiki.Task{}, wiki.ErrUnavailable
	})}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/tasks/{taskId}/guide", s.guide)
	h.http = mux
	for _, suffix := range []string{"", "&refresh=0", "&refresh=true", "&refresh=1", ""} {
		guide := read[wiki.Guide](h, route+suffix)
		if guide.Stale != (suffix == "&refresh=1") || guide.UpdatedAt != now.Unix() || guide.Stale && !strings.Contains(guide.Warning, "缓存") {
			t.Fatalf("refresh%s: %+v", suffix, guide)
		}
	}
	if calls != 1 {
		t.Fatalf("forced lookup count=%d", calls)
	}
}
