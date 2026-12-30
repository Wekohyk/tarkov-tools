package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"

	"tarkov-toolbox/internal/db"
	"tarkov-toolbox/internal/domain"
	td "tarkov-toolbox/internal/tarkovdev"
)

// Fixtures mirror the public envelopes, including dictionaries keyed by IDs,
// cross-resource translation keys and a list for crafts.
var fixtures = map[string]string{
	"items": `{"items":{
  "a":{"name":"full","shortName":"short","width":1,"height":2,"lastLowPrice":0,"avg24hPrice":400,
   "buyFromTrader":[{"trader":"tr","priceRUB":220,"minTraderLevel":2}],"sellToTrader":[{"trader":"tr","price":2000}]},
  "b":{"name":"tool","width":1,"height":1},
  "c":{"name":"output","basePrice":1000,"lastLowPrice":1000,"width":2,"height":3}
 }}`,
	"items_zh":   `{"full":"收音机","tool":"钥匙","output":"电线"}`,
	"items_en":   `{"full":"Radio","short":"FM","tool":"Key","output":"Wire"}`,
	"traders":    `{"tr":{"name":"seller"}}`,
	"traders_zh": `{"seller":"商人甲"}`,
	"traders_en": `{"seller":"Merchant"}`,
	"tasks": `{"tasks":{
  "start":{"name":"task","minPlayerLevel":3,"map":"m","trader":"tr","taskRequirements":[{"task":"before","status":["complete"]}],
   "neededKeys":[{"map":"m","keys":["b"]}],"wikiLink":"https://example.fandom.com/wiki/Quest",
   "objectives":[{"id":"o","description":"find","items":["a"],"count":2,"foundInRaid":true,
    "zones":[{"map":"m","position":{"x":163,"z":-35}}]},
    {"id":"deliver","description":"hand","items":["a"],"count":3}],
   "experience":500,"finishRewards":{"items":[{"item":"c","count":3}]}},
  "before":{"failConditions":[{"type":"taskStatus","task":"start","status":["complete"]}],"name":"first","trader":"tr","objectives":[]}
 }}`,
	"tasks_zh": `{"task":"练习","find":"寻找物品","hand":"上交物品"}`,
	"tasks_en": `{"task":"Practice","first":"Introduction","find":"Find","hand":"Hand over"}`,
	"maps": `{"maps":{"m":{"name":"map","normalizedName":"customs",
  "extracts":[{"name":"exit","faction":"pmc","position":{"x":163,"z":-35}},{"name":"bad","position":{"y":2}}],
  "transits":[{"description":"transit","position":{"x":1,"z":1}}],
  "locks":[{"key":"b","lockType":"door","needsPower":true,"position":{"x":2,"z":2}}],
  "switches":[{"name":"switch","position":{"x":3,"z":3}}]}}}`,
	"maps_zh":    `{"map":"海关","exit":"ZB-1011","transit":"前往工厂","switch":"发电机"}`,
	"maps_en":    `{"map":"Customs"}`,
	"hideout":    `{"station":{"name":"bench","levels":[{"level":1,"itemRequirements":[{"item":"a","count":4,"attributes":{"foundInRaid":true}}]}]}}`,
	"hideout_zh": `{"bench":"工作台"}`,
	"hideout_en": `{"bench":"Workbench"}`,
	"crafts": `[{"id":"recipe","level":1,"station":"station","duration":1800,"productItem":{"item":"c","count":2},
  "requiredItems":[{"item":"a","count":2},{"item":"b","count":1,"attributes":{"tool":true}}]}]`,
}

type harness struct {
	t     *testing.T
	http  http.Handler
	token string
	calls *atomic.Int32
}

func start(t *testing.T, token string) harness {
	t.Helper()
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("X-Access-Token") != "" || r.Header.Get("Cookie") != "" {
			t.Error("private headers forwarded")
		}
		payload, ok := fixtures[path.Base(r.URL.Path)]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("If-None-Match") == `"abc"` {
			w.WriteHeader(304)
			return
		}
		w.Header().Set("ETag", `"abc"`)
		fmt.Fprintf(w, `{"data":%s}`, payload)
	}))
	t.Cleanup(upstream.Close)
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	handler, err := New(store, td.New(store, upstream.URL, upstream.Client()), Config{Token: token, URLs: []string{"http://localhost:8080"}})
	if err != nil {
		t.Fatal(err)
	}
	return harness{t, handler, token, &calls}
}

func (h harness) do(method, route, body string, status int, headers ...string) *httptest.ResponseRecorder {
	h.t.Helper()
	req := httptest.NewRequest(method, route, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.http.ServeHTTP(w, req)
	if w.Code != status {
		h.t.Fatalf("%s %s: %d, want %d; %s", method, route, w.Code, status, w.Body.String()[:min(240, w.Body.Len())])
	}
	if h.token != "" && strings.Contains(w.Body.String(), h.token) {
		h.t.Fatal("token in response")
	}
	return w
}

func read[T any](h harness, url string) T {
	h.t.Helper()
	var out T
	if err := json.Unmarshal(h.do("GET", url, "", 200).Body.Bytes(), &out); err != nil {
		h.t.Fatal(err)
	}
	return out
}

func TestAuthenticationAndHeaders(t *testing.T) {
	h := start(t, "test-passphrase-001")
	for _, route := range []string{"/api/config", "/api/catalog", "/api/backup/export", "/api/state", "/api/recipes", "/api/not-found"} {
		h.do("GET", route, "", 401)
	}
	h.do("POST", "/api/backup/import", "{}", 401)
	h.do("GET", "/api/config?token="+h.token, "", 401)
	h.do("POST", "/api/auth/login", `{"token":"wrong"}`, 401)
	h.do("GET", "/api/state", "", 200, "X-Access-Token", h.token)
	h.do("GET", "/api/catalog", "", 200, "X-Access-Token", h.token)
	login := h.do("POST", "/api/auth/login", `{"token":"`+h.token+`"}`, 204)
	cookies := login.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Value == h.token || cookies[0].Path != "/api/" {
		t.Fatal("bad session cookie")
	}
	cookie := cookies[0].String()
	w := h.do("GET", "/api/config", "", 200, "Cookie", cookie)
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing response headers")
	}
	h.do("PUT", "/api/memo", `{"content":"new"}`, 403, "Cookie", cookie, "Origin", "https://other.example")
	h.do("POST", "/api/auth/logout", "", 204, "Cookie", cookie)
	h.do("GET", "/api/config", "", 401, "Cookie", cookie)
	h.do("GET", "/maps/2d/customs.webp", "", 200)
}

func TestCatalogAndManualProgress(t *testing.T) {
	h := start(t, "")
	c := read[domain.Catalog](h, "/api/catalog?mode=pve")
	if len(c.Stale)+len(c.Missing) != 0 || c.UpdatedAt <= 0 || len(c.Items) != 3 || len(c.Tasks) != 2 || len(c.Stations) != 1 || len(c.Crafts) != 1 {
		t.Fatalf("catalog: %+v", c)
	}
	item := c.Items["a"]
	if item.Name != "收音机" || item.English != "Radio" || item.Short != "FM" || item.Buy[0].Trader != "商人甲" || len(item.Sell) != 0 || *item.PerSlot != 200 {
		t.Fatal(item)
	}
	task := c.Tasks["start"]
	if task.Name != "练习" || task.Trader.English != "Merchant" || task.Maps[0].Name != "海关" || task.Maps[0].English != "Customs" || task.Objectives[0].Description != "寻找物品" || task.Wiki == "" || len(task.Rewards) != 2 || !strings.Contains(task.Keys[0], "钥匙") || c.Tasks["before"].Name != "Introduction" {
		t.Fatal(task)
	}
	if c.Stations["station"].Name != "工作台" || *c.Crafts[0].Profit != 1360 || *c.Crafts[0].Hourly != 2720 {
		t.Fatal(c.Crafts[0])
	}
	points := c.Markers["customs/2d/surface"]
	if len(points) != 5 || len(c.Markers["customs/satellite/surface"]) != 5 {
		t.Fatal(points)
	}
	for _, kind := range []string{"extract", "transit", "lock", "switch", "task"} {
		if !slices.ContainsFunc(points, func(m domain.Marker) bool { return m.Type == kind }) {
			t.Errorf("missing %s", kind)
		}
	}
	if points[0].U != .5 || points[0].V != .5 || !strings.Contains(points[0].Detail, "固定开放") || points[2].Label != "钥匙" || points[4].TaskID != "start" {
		t.Fatal(points)
	}
	h.do("PUT", "/api/inventory/a?mode=pve", `{"value":2}`, 204)
	rows := read[[]domain.ChecklistItem](h, "/api/checklist?mode=pve")
	if len(rows) != 1 || rows[0].Required != 7 || rows[0].Shortage != 5 || *rows[0].Estimate != 2000 || !rows[0].FIR {
		t.Fatal(rows)
	}
	src := rows[0].Sources[0]
	h.do("PUT", "/api/done/"+url.PathEscape(src.Key)+"?mode=pve", `{"value":1}`, 204)
	if got := read[[]domain.ChecklistItem](h, "/api/checklist?mode=pve"); got[0].Required != 7-src.Count {
		t.Fatal(got)
	}
	h.do("PUT", "/api/levels/station?mode=pve", `{"value":1}`, 204)
	h.do("PUT", "/api/tasks/start?mode=pve", `{"value":2,"auto":true}`, 204)
	if got := read[[]domain.ChecklistItem](h, "/api/checklist?mode=pve"); len(got) != 0 {
		t.Fatal(got)
	}
	if got := read[db.State](h, "/api/state?mode=pve"); got.Tasks["before"] != 2 || got.Tasks["start"] != 2 {
		t.Fatal(got)
	}
	if got := read[db.State](h, "/api/state"); len(got.Tasks)+len(got.Inventory)+len(got.Levels) != 0 {
		t.Fatal(got)
	}
	if h.calls.Load() != 16 {
		t.Fatal("snapshot missed", h.calls.Load())
	}
	h.do("POST", "/api/refresh?mode=pve", "", 200)
	if h.calls.Load() != 32 {
		t.Fatal("refresh missed")
	}
}

func TestEditPinKeepsLocationAndIdentity(t *testing.T) {
	h := start(t, "")
	h.do("POST", "/api/pins", `{"mapId":"customs","mapStyle":"2d","layerId":"surface","u":0,"v":1,"label":"入口","note":"早上","color":"#efca83"}`, 200)
	want := read[db.State](h, "/api/state").Pins[0]
	route := "/api/pins/" + want.ID
	edit := `{"label":"  出口 ","note":"","color":"#94d5a3"}`
	h.do("PUT", route, edit, 403, "Origin", "https://other.example")
	h.do("PUT", route+"?mode=pve", edit, 204)
	want.Label, want.Note, want.Color = "出口", "", "#94d5a3"
	for _, invalid := range []string{
		`{"label":" ","note":"","color":"#94d5a3"}`,
		`{"label":"改名","color":"#94d5a3"}`,
		`{"label":"改名","note":"","color":"red"}`,
		`{"label":"改名","note":"","color":"#94d5a3","u":1}`,
		strings.Replace(edit, "出口", strings.Repeat("口", 81), 1),
		strings.Replace(edit, `"note":""`, `"note":"`+strings.Repeat("标", 1001)+`"`, 1),
	} {
		h.do("PUT", route, invalid, 400)
	}
	if pins := read[db.Backup](h, "/api/backup/export").Pins; len(pins) != 1 || pins[0] != want {
		t.Fatal(pins)
	}
	h.do("DELETE", route, "", 204)
	h.do("PUT", route, edit, 404)
	if len(read[db.State](h, "/api/state").Pins) != 0 || h.calls.Load() != 0 {
		t.Fatal("editing a deleted pin recreated it or requested public data")
	}
}

func TestBackupAndPins(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/memo", `{"content":"记录"}`, 204)
	h.do("POST", "/api/memo/items/a?mode=pvp-season", `{"count":2}`, 204)
	h.do("POST", "/api/memo/items/a?mode=pvp-season", `{"count":3}`, 204)
	pin := `{"mapId":"customs","mapStyle":"satellite","layerId":"2nd-floor","label":"路口","color":"#abcdef","note":"左转","u":0.1,"v":0.3}`
	h.do("POST", "/api/pins", pin, 200)
	w := h.do("GET", "/api/backup/export", "", 200)
	var backup db.Backup
	if err := json.Unmarshal(w.Body.Bytes(), &backup); err != nil {
		t.Fatal(err)
	}
	if w.Header().Get("Content-Disposition") == "" || backup.Memo != "记录" || backup.Modes["pvp-season"].MemoItems["a"] != 5 || len(backup.Pins) != 1 {
		t.Fatal(backup)
	}
	h.do("DELETE", "/api/pins/"+backup.Pins[0].ID, "", 204)
	h.do("PUT", "/api/memo", `{"content":"new"}`, 204)
	h.do("PUT", "/api/memo/items/a?mode=pvp-season", `{"count":0}`, 204)
	h.do("POST", "/api/backup/import", w.Body.String(), 204)
	if u := h.do("GET", "/api/backup/export", "", 200); !bytes.Equal(u.Body.Bytes(), w.Body.Bytes()) {
		t.Fatal("backup changed")
	}
	for _, b := range []string{
		"{}", `{"version":2}`, w.Body.String() + "{}",
		strings.Replace(w.Body.String(), "2nd-floor", "absent", 1),
		strings.Replace(w.Body.String(), `"memo":"记录",`, "", 1),
		strings.Replace(w.Body.String(), `"memo":"记录"`, `"memo":null`, 1),
		strings.Replace(w.Body.String(), `"u":0.1,`, "", 1),
		strings.Replace(w.Body.String(), `"v":0.3`, `"v":null`, 1),
	} {
		h.do("POST", "/api/backup/import", b, 400)
	}
	for _, bad := range []string{strings.Replace(pin, "customs", "the-lab", 1), strings.Replace(pin, "0.1", "-1", 1), strings.Replace(pin, `"v":0.3`, `"v":1.3`, 1), strings.Replace(pin, `"u":0.1,`, "", 1)} {
		h.do("POST", "/api/pins", bad, 400)
	}
	h.do("GET", "/api/state?mode=invalid", "", 400)
	h.do("PUT", "/api/inventory/a", `{"unexpected":1}`, 400)
	h.do("PUT", "/api/tasks/a", `{"value":4}`, 400)
	h.do("PUT", "/api/memo", `{"content":"`+strings.Repeat("a", 4001)+`"}`, 400)
	h.do("PUT", "/api/memo", `{"content":"wrong"}`, 415, "Content-Type", "text/plain")
	if u := h.do("GET", "/api/backup/export", "", 200); !bytes.Equal(u.Body.Bytes(), w.Body.Bytes()) {
		t.Fatal("failed validation mutated user data")
	}
	if h.calls.Load() != 0 {
		t.Fatal("editing notes requested public data")
	}
}

func TestCompressionNegotiation(t *testing.T) {
	h := start(t, "")
	for _, route := range []string{"/api/config", "/api/catalog", "/api/checklist"} {
		for value, expected := range map[string]string{
			"gzip": "gzip", "br, GZip; q=0.8": "gzip", "identity, gzip;q=0": "", "": "",
		} {
			w := h.do("GET", route, "", 200, "Accept-Encoding", value)
			if w.Header().Get("Content-Encoding") != expected || w.Header().Get("Vary") != "Accept-Encoding" {
				t.Errorf("encoding %q for %s: %v", value, route, w.Header())
			}
		}
	}
}

func TestEmbeddedContent(t *testing.T) {
	h := start(t, "")
	for file, sig := range map[string][]byte{
		"2d/customs.webp": []byte("RIFF"), "2d/the-lab.jpg": {255, 216, 255},
		"2d-layers/customs--underground.webp":        []byte("RIFF"),
		"satellite/layers/customs--underground.webp": []byte("RIFF"),
		"3d/the-lab--3d-zh.webp":                     []byte("RIFF"),
	} {
		if w := h.do("GET", "/maps/"+file, "", 200); !bytes.HasPrefix(w.Body.Bytes(), sig) {
			t.Error(file)
		}
	}
	h.do("GET", "/maps/unknown.webp", "", 404)
	h.do("GET", "/assets/missing.js", "", 404)
	h.do("GET", "/maps/2d/", "", 404)
	recipes := read[struct{ Recipes []json.RawMessage }](h, "/api/recipes")
	if len(recipes.Recipes) != 62 {
		t.Fatalf("recipes: %d", len(recipes.Recipes))
	}
	if h.calls.Load() != 0 {
		t.Fatal("local assets must work without network")
	}
}

func TestBuiltSite(t *testing.T) {
	if _, err := fs.Stat(frontend, "webdist/index.html"); err != nil {
		t.Skip("run make build-web for the built site test")
	}
	h := start(t, "")
	for _, route := range []string{"/", "/market", "/nested/path"} {
		if w := h.do("GET", route, "", 200); !strings.Contains(w.Body.String(), `id="root"`) || !strings.Contains(w.Body.String(), "/assets/") {
			t.Fatal("entry page missing")
		}
	}
}

type waiter struct {
	context.Context
	started chan struct{}
	once    sync.Once
}

func (w *waiter) Done() <-chan struct{} {
	w.once.Do(func() { close(w.started) })
	return w.Context.Done()
}

func TestPendingRequestSurvivesCanceledPeer(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"data":%s}`, fixtures[path.Base(r.URL.Path)])
	}))
	defer upstream.Close()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	atlas, err := domain.LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	initial := &flight{done: make(chan struct{})}
	slot := &snapshot{loading: initial}
	s := &Server{lifetime: t.Context(), atlas: atlas, client: td.New(store, upstream.URL, upstream.Client()), modes: map[string]*snapshot{"regular": slot}}
	ctx := &waiter{Context: t.Context(), started: make(chan struct{})}
	result := make(chan error, 1)
	go func() {
		_, err := s.load(ctx, "regular", false)
		result <- err
	}()
	<-ctx.started
	slot.mu.Lock()
	initial.err = context.Canceled
	slot.loading = nil
	close(initial.done)
	slot.mu.Unlock()
	if err = <-result; err != nil || slot.catalog == nil || len(slot.catalog.Tasks) != 2 {
		t.Fatalf("second browser could not fetch data: %v", err)
	}
}

func TestSimultaneousRequests(t *testing.T) {
	h := start(t, "")
	server := httptest.NewServer(h.http)
	defer server.Close()
	var g sync.WaitGroup
	for range 6 {
		g.Go(func() {
			resp, err := server.Client().Get(server.URL + "/api/catalog")
			if err != nil {
				t.Error(err)
				return
			}
			defer resp.Body.Close()
			b, err := io.ReadAll(resp.Body)
			if err != nil || resp.StatusCode != 200 || !resp.Uncompressed || !json.Valid(b) {
				t.Errorf("response %d, valid=%v err=%v", resp.StatusCode, json.Valid(b), err)
			}
		})
	}
	g.Wait()
	if h.calls.Load() != 16 {
		t.Fatalf("expected a shared refresh, got %d requests", h.calls.Load())
	}
}

func TestPublicLoadSurvivesDisconnectedOwner(t *testing.T) {
	firstRequest := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(firstRequest)
		}
		<-release
		fmt.Fprintf(w, `{"data":%s}`, fixtures[path.Base(r.URL.Path)])
	}))
	defer upstream.Close()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	handler, err := New(store, td.New(store, upstream.URL, upstream.Client()), Config{Lifetime: t.Context()})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(ctx, "GET", "/api/catalog", nil))
	}()
	<-firstRequest
	cancel()
	close(release)
	<-stopped
	c := read[domain.Catalog](harness{t: t, http: handler}, "/api/catalog")
	if len(c.Items) != 3 || len(c.Missing) != 0 || calls.Load() != 16 {
		t.Fatalf("after disconnect: %d items, missing %v, %d requests", len(c.Items), c.Missing, calls.Load())
	}
}

func TestMissingSourceDiagnostics(t *testing.T) {
	var partial atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := path.Base(r.URL.Path)
		if partial.Load() && name != "tasks" {
			fmt.Fprintf(w, `{"data":%s}`, fixtures[name])
			return
		}
		http.Error(w, "private error detail", http.StatusForbidden)
	}))
	defer upstream.Close()
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	handler, err := New(store, td.New(store, upstream.URL, upstream.Client()), Config{Lifetime: t.Context()})
	if err != nil {
		t.Fatal(err)
	}
	h := harness{t: t, http: handler}
	checkError := func(w *httptest.ResponseRecorder, key string) {
		t.Helper()
		var response struct{ Error string }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || !strings.Contains(response.Error, "json.tarkov.dev/"+key) ||
			!strings.Contains(response.Error, "HTTP 403") || strings.Contains(response.Error, "private") {
			t.Fatalf("invalid error response %s", w.Body)
		}
	}
	checkError(h.do("POST", "/api/refresh", "", 503), "regular/items")
	partial.Store(true)
	c := read[domain.Catalog](h, "/api/catalog")
	if len(c.Missing) != 1 || c.Missing[0] != "regular/tasks" || !strings.Contains(c.Issues["regular/tasks"], "HTTP 403") {
		t.Fatalf("missing %v issues %v", c.Missing, c.Issues)
	}
	checkError(h.do("GET", "/api/checklist?source=task", "", 503), "regular/tasks")
	checkError(h.do("PUT", "/api/tasks/start", `{"value":2,"auto":true}`, 503), "regular/tasks")
	for _, route := range []string{"/api/checklist", "/api/checklist?source=hideout"} {
		if len(read[[]domain.ChecklistItem](h, route)) == 0 {
			t.Errorf("lost usable data for %s", route)
		}
	}
}

func TestOriginChecksWithAndWithoutFetchMetadata(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/memo", `{"content":"ok"}`, 204, "Origin", "http://example.com")
	h.do("PUT", "/api/memo", `{"content":"ok"}`, 204, "Origin", "http://example.com", "Sec-Fetch-Site", "same-origin")
	for _, headers := range [][]string{{"Origin", "https://other.example"}, {"Sec-Fetch-Site", "cross-site"}} {
		w := h.do("PUT", "/api/memo", `{"content":"rejected"}`, 403, headers...)
		if !json.Valid(w.Body.Bytes()) || !strings.Contains(w.Body.String(), "请求来源") {
			t.Errorf("expected JSON reason, got %q", w.Body)
		}
	}
	if st := read[db.State](h, "/api/state"); st.Memo != "ok" {
		t.Error("cross-site request changed personal data")
	}
}

func TestOfflineConfigAndMapImages(t *testing.T) {
	h := start(t, "")
	cfg := read[struct {
		Maps      []domain.MapSpec             `json:"maps"`
		Landmarks map[string][]domain.Landmark `json:"landmarks"`
	}](h, "/api/config")
	if len(cfg.Maps) != 13 {
		t.Fatalf("maps: %d", len(cfg.Maps))
	}
	files := map[string]bool{}
	overlays, references := 0, 0
	for _, m := range cfg.Maps {
		ref, ok := m.Styles["3d"]
		if !ok || ref.SupportsLandmarks || ref.SupportsMarkers || !ref.SupportsPins || ref.DefaultLayerID == "" || ref.DefaultLayerID == "surface" ||
			!slices.ContainsFunc(ref.Layers, func(l domain.MapLayer) bool { return l.ID == ref.DefaultLayerID && l.Image == ref.Image }) {
			t.Fatalf("invalid reference map %s: %+v", m.ID, ref)
		}
		if m.ID == "customs" && (ref.DefaultLayerID != "3d-en" || ref.Attribution == nil || ref.Attribution.Translator != "KevinDev" ||
			!slices.ContainsFunc(ref.Layers, func(l domain.MapLayer) bool {
				return l.ID == "3d-zh" && l.Language == "zh" && l.Version == "1.0C" && l.Note != "" && l.SourceURL != ""
			})) {
			t.Fatalf("missing reference details: %+v", ref)
		}
		for key, s := range m.Styles {
			files[s.Image] = true
			for _, l := range s.Layers {
				files[l.Image] = true
				if key == "3d" {
					references++
					if l.Overlay != "" || !strings.HasPrefix(l.Image, "3d/") {
						t.Fatalf("invalid view: %+v", l)
					}
				} else {
					overlays++
					if l.Image != l.Overlay || l.FocusBounds == nil || l.Coverage <= 0 {
						t.Fatalf("missing overlay metadata: %+v", l)
					}
				}
			}
		}
	}
	if len(files) != 113 || overlays != 68 || references != 24 {
		t.Fatalf("%d images, %d overlays, %d references", len(files), overlays, references)
	}
	for file := range files {
		route := "/maps/" + file
		w := h.do("GET", route, "", 206, "Range", "bytes=0-15")
		data := w.Body.Bytes()
		if len(data) != 16 || w.Header().Get("Cache-Control") != "public, max-age=86400" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("bad ranged response for %s: %v", file, w.Header())
		}
		switch w.Header().Get("Content-Type") {
		case "image/jpeg":
			if !strings.HasSuffix(file, ".jpg") || string(data[:3]) != "\xff\xd8\xff" {
				t.Fatalf("invalid JPEG %s", file)
			}
		case "image/webp":
			if !strings.HasSuffix(file, ".webp") || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
				t.Fatalf("invalid WebP %s", file)
			}
		default:
			t.Fatalf("unexpected content type for %s: %v", file, w.Header())
		}
	}
	seen := map[string]map[string]bool{"2d": {}, "satellite": {}}
	for key, points := range cfg.Landmarks {
		parts := strings.Split(key, "/")
		if len(parts) != 3 || seen[parts[1]] == nil {
			t.Fatalf("invalid landmark group %q", key)
		}
		for _, p := range points {
			if !strings.HasPrefix(p.ID, parts[0]+"--") || p.Name == "" || p.EnName == "" || len(p.Aliases) == 0 || p.Tier < 1 || p.Tier > 3 ||
				p.U < 0 || p.U > 1 || p.V < 0 || p.V > 1 {
				t.Fatalf("%s: %+v", key, p)
			}
			seen[parts[1]][p.ID] = true
		}
	}
	if len(seen["2d"]) != 360 || len(seen["satellite"]) != 157 || h.calls.Load() != 0 {
		t.Fatalf("offline config: 2d=%d satellite=%d upstream calls=%d", len(seen["2d"]), len(seen["satellite"]), h.calls.Load())
	}
}

func TestMapPathAndLegacyPNG(t *testing.T) {
	h := start(t, "")
	for _, route := range []string{"/maps/", "/maps//2d/customs.webp", "/maps/../api/config", "/maps/%2e%2e/data/map-3d.json",
		"/maps/3d/%2e%2e%2f2d/customs.webp", "/maps/2d%5ccustoms.webp", "/maps/not-a-map.html", "/maps/3d/unknown.webp", "/maps/2d/unknown.png", "/maps/3d/customs--3d-en.png"} {
		if w := h.do("GET", route, "", 404); w.Header().Get("Cache-Control") != "" {
			t.Errorf("cached error for %s", route)
		}
	}
	for _, stem := range []string{"/maps/2d/customs", "/maps/2d-layers/customs--underground"} {
		old := h.do("GET", stem+".png", "", 200)
		current := h.do("GET", stem+".webp", "", 200)
		if old.Header().Get("Content-Type") != "image/webp" || old.Header().Get("Content-Location") != stem+".webp" ||
			!bytes.Equal(old.Body.Bytes(), current.Body.Bytes()) {
			t.Fatalf("legacy path served the wrong resource: %s", stem)
		}
	}
	h.do("POST", "/maps/2d/customs.webp", "", 405)
	if w := h.do("HEAD", "/maps/2d/customs.webp", "", 200); w.Body.Len() != 0 || w.Header().Get("Content-Length") == "" {
		t.Fatalf("invalid HEAD: %v", w.Header())
	}
	// No PNGs remain in this bundle, but the handler must support other
	// bundles with legacy PNG assets.
	data := []byte("\x89PNG\r\n\x1a\n")
	w := httptest.NewRecorder()
	files := fstest.MapFS{"2d/old.png": {Data: data}, "2d/old.webp": {Data: []byte("other")}}
	serveMap(w, httptest.NewRequest("GET", "/maps/2d/old.png", nil), files, "2d/old.png")
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(data, w.Body.Bytes()) {
		t.Fatalf("legacy PNG: %d %v", w.Code, w.Header())
	}
}

func TestProfileAndMutex(t *testing.T) {
	h := start(t, "")
	const profile = `{"level":31,"faction":"BEAR","edition":"unheard","prestige":2,"repOverrides":{"tr":0.5}}`
	h.do("PUT", "/api/profile?mode=pve", profile, 403, "Origin", "https://elsewhere.example")
	h.do("PUT", "/api/profile?mode=pve", `{"level":31}`, 400)
	h.do("PUT", "/api/profile?mode=pve", strings.Replace(profile, "0.5", "null", 1), 400)
	h.do("PUT", "/api/profile?mode=pve", profile, 204)
	h.do("PUT", "/api/tasks/before?mode=pve", `{"value":3}`, 204)
	h.do("PUT", "/api/tasks/start?mode=pve", `{"value":1,"auto":true}`, 204)
	if st := read[db.State](h, "/api/state?mode=pve"); st.Tasks["before"] != 3 || st.Profile.RepOverrides["tr"] != .5 {
		t.Fatal(st)
	}
	h.do("PUT", "/api/tasks/before?mode=pve", `{"value":0}`, 204)
	h.do("PUT", "/api/tasks/start?mode=pve", `{"value":2,"failMutex":true}`, 204)
	if st := read[db.State](h, "/api/state?mode=pve"); st.Tasks["before"] != 3 || st.Tasks["start"] != 2 {
		t.Fatal(st)
	}
	backup := h.do("GET", "/api/backup/export", "", 200).Body.String()
	legacy := strings.Replace(backup, `"profile":`+profile+",", "", 1)
	h.do("POST", "/api/backup/import", legacy, 204)
	if st := read[db.State](h, "/api/state?mode=pve"); st.Profile.Level != 1 {
		t.Fatal(st)
	}
	h.do("POST", "/api/backup/import", backup, 204)
	if st := read[db.State](h, "/api/state?mode=pve"); st.Profile.Level != 31 || st.Tasks["before"] != 3 {
		t.Fatal(st)
	}
}
