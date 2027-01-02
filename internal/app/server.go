// Package app serves the embedded site and the same-origin JSON API.
package app

import (
	"compress/gzip"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"tarkov-toolbox/internal/assets"
	"tarkov-toolbox/internal/db"
	"tarkov-toolbox/internal/domain"
	td "tarkov-toolbox/internal/tarkovdev"
	"tarkov-toolbox/internal/wiki"
)

//go:embed all:webdist
var frontend embed.FS

type Config struct {
	Token    string
	URLs     []string
	Lifetime context.Context
}

type Server struct {
	store         *db.Store
	client        *td.Client
	wiki          *wiki.Client
	lifetime      context.Context
	atlas         *domain.Atlas
	settingsOrder settingsOrder
	auth          *auth
	urls          []string
	modes         map[string]*snapshot
}

type snapshot struct {
	mu      sync.Mutex
	catalog *domain.Catalog
	loading *flight
}

type flight struct {
	done    chan struct{}
	catalog *domain.Catalog
	err     error
}

func New(store *db.Store, client *td.Client, cfg Config) (http.Handler, error) {
	atlas, err := domain.LoadAtlas()
	if err != nil {
		return nil, err
	}
	if cfg.Lifetime == nil {
		cfg.Lifetime = context.Background()
	}
	s := &Server{store: store, client: client, lifetime: cfg.Lifetime, atlas: atlas, auth: newAuth(cfg.Token), urls: cfg.URLs, modes: map[string]*snapshot{}}
	s.wiki = wiki.New(store, cfg.Lifetime, s.guideTask)
	for _, mode := range db.Modes {
		s.modes[mode] = new(snapshot)
	}
	api := http.NewServeMux()
	api.HandleFunc("POST /api/auth/login", s.auth.login)
	api.HandleFunc("POST /api/auth/logout", s.auth.logout)
	api.HandleFunc("POST /api/auth/register", s.accountLogin)
	api.HandleFunc("POST /api/auth/account-login", s.accountLogin)
	for _, route := range []string{"POST /api/auth/account-logout", "GET /api/auth/me", "PUT /api/auth/password", "DELETE /api/auth/sessions/{id}", "POST /api/auth/claim-legacy"} {
		api.HandleFunc(route, s.accountAction)
	}
	api.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		info, err := s.authInfo(r.Context(), false)
		if !result(w, err) {
			return
		}
		respondLarge(w, r, map[string]any{"auth": info, "protected": s.auth.enabled, "urls": s.urls, "maps": atlas.Maps, "landmarks": atlas.Landmarks})
	})
	api.HandleFunc("GET /api/recipes", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, assets.FS, "data/cultist-circle-recipes.json")
	})
	api.HandleFunc("GET /api/state", s.state)
	api.HandleFunc("PUT /api/profile", s.profile)
	api.HandleFunc("PUT /api/settings", s.updateSettings)
	api.HandleFunc("GET /api/catalog", s.catalog)
	api.HandleFunc("GET /api/tasks/{taskId}/guide", s.guide)
	api.HandleFunc("GET /api/wiki/image", s.wikiImage)
	api.HandleFunc("POST /api/refresh", s.catalog)
	api.HandleFunc("GET /api/checklist", s.checklist)
	api.HandleFunc("PUT /api/{kind}/{id}", s.set)
	api.HandleFunc("PUT /api/memo", s.memo)
	api.HandleFunc("POST /api/memo/items/{id}", s.memoItem)
	api.HandleFunc("PUT /api/memo/items/{id}", s.memoItem)
	api.HandleFunc("POST /api/pins", s.pin)
	api.HandleFunc("PUT /api/pins/{id}", s.editPin)
	api.HandleFunc("DELETE /api/pins/{id}", s.deletePin)
	api.HandleFunc("GET /api/backup/export", s.export)
	api.HandleFunc("POST /api/backup/import", s.restore)
	root := http.NewServeMux()
	origins := http.NewCrossOriginProtection()
	origins.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		problem(w, http.StatusForbidden, "请求来源与工具箱地址不符，请从服务地址重新打开页面")
	}))
	root.Handle("/api/", s.auth.protect(origins.Handler(s.withAccount(api))))
	images, err := fs.Sub(assets.FS, "maps")
	if err != nil {
		return nil, err
	}
	dist, err := fs.Sub(frontend, "webdist")
	if err != nil {
		return nil, err
	}
	root.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method Not Allowed", 405)
			return
		}
		file := strings.TrimPrefix(r.URL.Path, "/")
		if strings.HasPrefix(file, "assets/") {
			if path.Ext(file) == "" {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			http.ServeFileFS(w, r, dist, file)
			return
		}
		if path.Ext(file) != "" && file != "index.html" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, dist, "index.html")
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
		// Check the original decoded path before ServeMux can redirect a
		// traversal or repeated slash to a different endpoint.
		if file, ok := strings.CutPrefix(r.URL.Path, "/maps/"); ok {
			serveMap(w, r, images, file)
			return
		}
		root.ServeHTTP(w, r)
	}), nil
}

func serveMap(w http.ResponseWriter, r *http.Request, images fs.FS, file string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	if !fs.ValidPath(file) || strings.Contains(file, "\\") {
		http.NotFound(w, r)
		return
	}
	var mediaType string
	switch path.Ext(file) {
	case ".webp":
		mediaType = "image/webp"
	case ".jpg":
		mediaType = "image/jpeg"
	case ".png":
		mediaType = "image/png"
	default:
		http.NotFound(w, r)
		return
	}
	info, err := fs.Stat(images, file)
	// Existing clients may still have the old 2D URLs in memory. Prefer
	// actual PNGs and identify a WebP replacement by its real media type.
	if errors.Is(err, fs.ErrNotExist) && mediaType == "image/png" &&
		(strings.HasPrefix(file, "2d/") || strings.HasPrefix(file, "2d-layers/")) {
		file = strings.TrimSuffix(file, ".png") + ".webp"
		info, err = fs.Stat(images, file)
		if err == nil && info.Mode().IsRegular() {
			w.Header().Set("Content-Location", "/maps/"+file)
			mediaType = "image/webp"
		}
	}
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	http.ServeFileFS(w, r, images, file)
}

func respond(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func problem(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func decode(w http.ResponseWriter, r *http.Request, out any, limit int64) bool {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		problem(w, 415, "需要 JSON 请求")
		return false
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	d.DisallowUnknownFields()
	if err := d.Decode(out); err != nil || d.Decode(new(any)) != io.EOF {
		problem(w, 400, "数据格式有误或超过大小限制")
		return false
	}
	return true
}

func result(w http.ResponseWriter, err error) bool {
	if err == nil {
		return true
	}
	if errors.Is(err, db.ErrConflict) {
		problem(w, 409, err.Error())
	} else if errors.Is(err, db.ErrUnauthorized) {
		problem(w, 401, err.Error())
	} else if errors.Is(err, db.ErrInvalid) || errors.Is(err, db.ErrLimit) {
		problem(w, 400, err.Error())
	} else {
		problem(w, 500, "读写本机数据失败")
	}
	return false
}

func saved(w http.ResponseWriter, err error) {
	if result(w, err) {
		w.WriteHeader(http.StatusNoContent)
	}
}

func modeOf(w http.ResponseWriter, r *http.Request) string {
	mode := r.URL.Query().Get("mode")
	if mode == "" {
		return "regular"
	}
	if !db.ValidMode(mode) {
		problem(w, 400, "未知模式")
		return ""
	}
	return mode
}

// Coalesce simultaneous requests for one mode. Reading the previous valid
// snapshot remains possible while another browser is explicitly refreshing it.
func (s *Server) load(ctx context.Context, mode string, force bool) (*domain.Catalog, error) {
	slot := s.modes[mode]
	for {
		slot.mu.Lock()
		if !force && slot.catalog != nil && time.Now().Before(slot.catalog.Expires) {
			c := slot.catalog
			slot.mu.Unlock()
			return c, nil
		}
		if pending := slot.loading; pending != nil {
			slot.mu.Unlock()
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-pending.done:
			}
			// Closing one tab must not fail another tab waiting for its data.
			if ctx.Err() == nil && (errors.Is(pending.err, context.Canceled) || errors.Is(pending.err, context.DeadlineExceeded)) {
				continue
			}
			return pending.catalog, pending.err
		}
		current := &flight{done: make(chan struct{})}
		slot.loading = current
		slot.mu.Unlock()

		// Initial loads populate a shared cache. A reload or mode change must
		// not abort the batch for other tabs. Server shutdown still cancels it.
		data, err := s.client.Load(s.lifetime, mode, force)
		current.err = err
		if err == nil {
			current.catalog = domain.Build(mode, data, s.atlas)
		}
		slot.mu.Lock()
		if current.catalog != nil {
			slot.catalog = current.catalog
		}
		slot.loading = nil
		close(current.done)
		slot.mu.Unlock()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return current.catalog, current.err
	}
}

func (s *Server) get(w http.ResponseWriter, r *http.Request, mode string, force bool) *domain.Catalog {
	c, err := s.load(r.Context(), mode, force)
	if err != nil {
		var unavailable *td.UnavailableError
		if errors.As(err, &unavailable) {
			problem(w, http.StatusServiceUnavailable, unavailable.Error())
		} else if r.Context().Err() == nil {
			problem(w, http.StatusServiceUnavailable, "公开资料加载中断，请重试")
		}
		return nil
	}
	return c
}

func (s *Server) catalog(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	if mode == "" {
		return
	}
	c := s.get(w, r, mode, r.Method == "POST")
	if c == nil {
		return
	}
	respondLarge(w, r, c)
}

func acceptsGzip(r *http.Request) bool {
	for _, entry := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(entry, ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		if params == "" {
			return true
		}
		key, value, _ := strings.Cut(params, "=")
		q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return strings.EqualFold(strings.TrimSpace(key), "q") && err == nil && q > 0 && q <= 1
	}
	return false
}

func respondLarge(w http.ResponseWriter, r *http.Request, data any) {
	w.Header().Set("Vary", "Accept-Encoding")
	if acceptsGzip(r) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		gz, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
		defer gz.Close()
		_ = json.NewEncoder(gz).Encode(data)
		return
	}
	respond(w, data)
}

func (s *Server) state(w http.ResponseWriter, r *http.Request) {
	// An explicit mode reads its progress without changing the last active mode.
	mode := r.URL.Query().Get("mode")
	if mode != "" && !db.ValidMode(mode) {
		problem(w, 400, "未知模式")
		return
	}
	st, err := s.store.State(r.Context(), mode)
	if result(w, err) {
		respond(w, st)
	}
}

// A missing data source must not look like an empty list or an unknown task.
func hasSource(w http.ResponseWriter, c *domain.Catalog, resource string) bool {
	key := c.Mode + "/" + resource
	if !slices.Contains(c.Missing, key) {
		return true
	}
	err := td.UnavailableError{Resource: key, Reason: c.Issues[key]}
	problem(w, http.StatusServiceUnavailable, err.Error())
	return false
}

func (s *Server) checklist(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	if mode == "" {
		return
	}
	filter := r.URL.Query().Get("source")
	if filter != "" && filter != "task" && filter != "hideout" {
		problem(w, 400, "未知来源")
		return
	}
	c := s.get(w, r, mode, false)
	if c == nil {
		return
	}
	if (filter == "task" || filter == "" && len(c.Stations) == 0) && !hasSource(w, c, "tasks") {
		return
	}
	if filter == "hideout" && !hasSource(w, c, "hideout") {
		return
	}
	st, err := s.store.State(r.Context(), mode)
	if result(w, err) {
		respondLarge(w, r, c.Checklist(st.Progress, filter))
	}
}
