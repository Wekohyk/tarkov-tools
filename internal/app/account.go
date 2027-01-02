package app

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"tarkov-toolbox/internal/db"
)

const accountCookie = "toolbox_user"
const accountTTL = 30 * 24 * time.Hour

type accountKey struct{}
type account struct {
	user    db.AccountUser
	session db.DeviceSession
}

func (s *Server) withAccount(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie(accountCookie); err == nil {
			u, d, ok, err := s.store.ResolveSession(r.Context(), c.Value)
			if !result(w, err) {
				return
			}
			if ok {
				r = r.WithContext(context.WithValue(db.WithUser(r.Context(), u.ID), accountKey{}, account{u, d}))
			}
		}
		next.ServeHTTP(w, r)
	})
}

func setAccount(w http.ResponseWriter, r *http.Request, raw string) {
	age := int(accountTTL.Seconds())
	if raw == "" {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{Name: accountCookie, Value: raw, Path: "/api/", HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: r.TLS != nil, MaxAge: age})
}

func (s *Server) authInfo(ctx context.Context, list bool) (map[string]any, error) {
	legacy, err := s.store.HasLegacyData(ctx)
	if err != nil {
		return nil, err
	}
	a, ok := ctx.Value(accountKey{}).(account)
	info := map[string]any{"accountEnabled": true, "authenticated": ok, "user": nil, "hasLegacyData": legacy}
	if ok {
		info["user"] = a.user
		info["currentSessionId"] = a.session.ID
		if list {
			info["sessions"], err = s.store.ListSessions(ctx, a.user.ID, a.session.ID)
		}
	}
	return info, err
}

// Optional fields can be absent, but explicit nulls and unknown keys are invalid.
func decodeAccount(w http.ResponseWriter, r *http.Request, fields map[string]any) bool {
	var raw map[string]json.RawMessage
	if !decode(w, r, &raw, 8192) {
		return false
	}
	for key, value := range raw {
		target, ok := fields[key]
		if !ok || string(value) == "null" || json.Unmarshal(value, target) != nil {
			problem(w, 400, db.ErrInvalid.Error())
			return false
		}
	}
	return true
}

func (s *Server) accountLogin(w http.ResponseWriter, r *http.Request) {
	var username, password, display *string
	var device string
	var claim bool
	register := r.URL.Path == "/api/auth/register"
	fields := map[string]any{"username": &username, "password": &password, "deviceName": &device}
	if register {
		fields["displayName"] = &display
		fields["claimLocalData"] = &claim
	}
	if !decodeAccount(w, r, fields) {
		return
	}
	device = strings.TrimSpace(device)
	if username == nil || password == nil || utf8.RuneCountInString(device) > 80 || strings.ContainsRune(device, 0) || display != nil && strings.TrimSpace(*display) == "" {
		problem(w, 400, db.ErrInvalid.Error())
		return
	}
	ctx := r.Context()
	var u db.AccountUser
	var err error
	if register {
		name := ""
		if display != nil {
			name = *display
		}
		u, err = s.store.CreateUser(ctx, *username, name, *password)
		if err == nil && claim {
			err = s.store.ClaimLegacyData(ctx, u.ID)
		}
	} else {
		u, err = s.store.AuthenticateUser(ctx, *username, *password)
	}
	if !result(w, err) {
		return
	}
	legacy, err := s.store.HasLegacyData(ctx)
	if !result(w, err) {
		return
	}
	d, raw, err := s.store.CreateSession(ctx, u.ID, device, accountTTL)
	if !result(w, err) {
		return
	}
	setAccount(w, r, raw)
	respond(w, map[string]any{"user": u, "session": d, "hasLegacyData": legacy})
}

func (s *Server) accountAction(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	switch r.URL.Path {
	case "/api/auth/me":
		info, err := s.authInfo(ctx, true)
		if result(w, err) {
			respond(w, info)
		}
		return
	case "/api/auth/account-logout":
		if c, err := r.Cookie(accountCookie); err == nil && !result(w, s.store.RevokeSessionByToken(ctx, c.Value)) {
			return
		}
		setAccount(w, r, "")
		w.WriteHeader(204)
		return
	}
	a, ok := ctx.Value(accountKey{}).(account)
	if !ok {
		problem(w, 401, "请先登录账号")
		return
	}
	switch r.URL.Path {
	case "/api/auth/password":
		var current, next *string
		if !decodeAccount(w, r, map[string]any{"currentPassword": &current, "newPassword": &next}) {
			return
		}
		if current == nil || next == nil {
			problem(w, 400, db.ErrInvalid.Error())
			return
		}
		saved(w, s.store.UpdatePassword(ctx, a.user.ID, *current, *next, a.session.ID))
	case "/api/auth/claim-legacy":
		saved(w, s.store.ClaimLegacyData(ctx, a.user.ID))
	default:
		id := r.PathValue("id")
		found, err := s.store.RevokeSession(ctx, a.user.ID, id)
		if !result(w, err) {
			return
		}
		if !found {
			problem(w, 404, "会话不存在")
			return
		}
		if id == a.session.ID {
			setAccount(w, r, "")
		}
		w.WriteHeader(204)
	}
}
