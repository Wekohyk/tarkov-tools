package app

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"sync"
	"time"
)

const sessionCookie = "toolbox_session"
const sessionLifetime = 24 * time.Hour

type auth struct {
	enabled  bool
	digest   [32]byte
	mu       sync.Mutex
	sessions map[string]time.Time
}

func newAuth(token string) *auth {
	return &auth{enabled: token != "", digest: sha256.Sum256([]byte(token)), sessions: map[string]time.Time{}}
}

func (a *auth) matches(value string) bool {
	candidate := sha256.Sum256([]byte(value))
	return subtle.ConstantTimeCompare(candidate[:], a.digest[:]) == 1
}

func (a *auth) validSession(r *http.Request) bool {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return time.Now().Before(a.sessions[cookie.Value])
}

func (a *auth) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if a.enabled && !(r.Method == http.MethodPost && r.URL.Path == "/api/auth/login") && !a.matches(r.Header.Get("X-Access-Token")) && !a.validSession(r) {
			w.Header().Set("X-Toolbox-Gate", "required")
			problem(w, 401, "请先输入访问令牌")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *auth) login(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Token string `json:"token"`
	}
	if !decode(w, r, &p, 8192) {
		return
	}
	if !a.enabled || !a.matches(p.Token) {
		problem(w, 401, "访问令牌不正确")
		return
	}
	session := rand.Text()
	now := time.Now()
	a.mu.Lock()
	for k, expiry := range a.sessions {
		if !expiry.After(now) {
			delete(a.sessions, k)
		}
	}
	if old, err := r.Cookie(sessionCookie); err == nil {
		delete(a.sessions, old.Value)
	}
	a.sessions[session] = now.Add(sessionLifetime)
	a.mu.Unlock()
	setSession(w, r, session, int(sessionLifetime.Seconds()))
	w.WriteHeader(http.StatusNoContent)
}

func (a *auth) logout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		a.mu.Lock()
		delete(a.sessions, cookie.Value)
		a.mu.Unlock()
	}
	setSession(w, r, "", -1)
	w.WriteHeader(http.StatusNoContent)
}

func setSession(w http.ResponseWriter, r *http.Request, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: value, Path: "/api/", MaxAge: age, HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: r.TLS != nil})
}
