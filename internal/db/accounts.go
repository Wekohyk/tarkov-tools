package db

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type userKey struct{}

func WithUser(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, userKey{}, id)
}

func UserID(ctx context.Context) string { id, _ := ctx.Value(userKey{}).(string); return id }

var ErrConflict = errors.New("用户名已被使用")
var ErrUnauthorized = errors.New("用户名或密码不正确")
var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{2,31}$`)

type AccountUser struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	CreatedAt   int64  `json:"createdAt"`
}
type DeviceSession struct {
	ID         string `json:"id"`
	DeviceName string `json:"deviceName"`
	CreatedAt  int64  `json:"createdAt"`
	LastSeenAt int64  `json:"lastSeenAt"`
	ExpiresAt  int64  `json:"expiresAt"`
	Current    bool   `json:"current"`
}

func validPassword(p string) bool { return validText(p, 128) && utf8.RuneCountInString(p) >= 6 }

func hashPassword(password string) (string, error) {
	if !validPassword(password) {
		return "", ErrInvalid
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	key, err := pbkdf2.Key(sha256.New, password, salt, 100000, 32)
	return "pbkdf2_sha256$100000$" + hex.EncodeToString(salt) + "$" + hex.EncodeToString(key), err
}

func verifyPassword(hash, password string) bool {
	parts := strings.Split(hash, "$")
	// Missing accounts still perform the same password derivation.
	salt, want := make([]byte, 16), make([]byte, 32)
	ok := len(parts) == 4 && parts[0] == "pbkdf2_sha256" && parts[1] == "100000" && len(parts[2]) == 32 && len(parts[3]) == 64
	if ok {
		_, e1 := hex.Decode(salt, []byte(parts[2]))
		_, e2 := hex.Decode(want, []byte(parts[3]))
		ok = e1 == nil && e2 == nil
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, 100000, 32)
	return subtle.ConstantTimeCompare(got, want) == 1 && err == nil && ok
}

func (s *Store) CreateUser(ctx context.Context, username, displayName, password string) (AccountUser, error) {
	username = strings.TrimSpace(username)
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		displayName = username
	}
	username = strings.ToLower(username)
	if !usernamePattern.MatchString(username) || !validText(displayName, 32) {
		return AccountUser{}, ErrInvalid
	}
	hash, err := hashPassword(password)
	if err != nil {
		return AccountUser{}, err
	}
	u := AccountUser{rand.Text(), username, displayName, time.Now().UnixMilli()}
	res, err := s.conn.ExecContext(ctx, "INSERT INTO users(id,username,display_name,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING", u.ID, username, displayName, hash, u.CreatedAt, u.CreatedAt)
	if err != nil {
		return AccountUser{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return AccountUser{}, ErrConflict
	}
	return u, nil
}

func (s *Store) AuthenticateUser(ctx context.Context, username, password string) (AccountUser, error) {
	var u AccountUser
	var hash string
	err := s.conn.QueryRowContext(ctx, "SELECT id,username,display_name,created_at,password_hash FROM users WHERE username=?", strings.ToLower(strings.TrimSpace(username))).Scan(&u.ID, &u.Username, &u.DisplayName, &u.CreatedAt, &hash)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return AccountUser{}, err
	}
	if !verifyPassword(hash, password) {
		return AccountUser{}, ErrUnauthorized
	}
	return u, nil
}

func (s *Store) UpdatePassword(ctx context.Context, uid, current, next, keep string) error {
	return s.transaction(ctx, func(tx *sql.Tx) error {
		var old string
		err := tx.QueryRow("SELECT password_hash FROM users WHERE id=?", uid).Scan(&old)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if !verifyPassword(old, current) {
			return ErrUnauthorized
		}
		hash, err := hashPassword(next)
		if err != nil {
			return err
		}
		if _, err = tx.Exec("UPDATE users SET password_hash=?,updated_at=? WHERE id=?", hash, time.Now().UnixMilli(), uid); err != nil {
			return err
		}
		_, err = tx.Exec("DELETE FROM user_sessions WHERE user_id=? AND id<>?", uid, keep)
		return err
	})
}

func tokenHash(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func (s *Store) CreateSession(ctx context.Context, uid, device string, ttl time.Duration) (DeviceSession, string, error) {
	device = strings.TrimSpace(device)
	if !validText(device, 80) {
		return DeviceSession{}, "", ErrInvalid
	}
	if device == "" {
		device = "浏览器"
	}
	now := time.Now().UnixMilli()
	d := DeviceSession{rand.Text(), device, now, now, now + ttl.Milliseconds(), true}
	raw := rand.Text() + rand.Text()
	err := s.transaction(ctx, func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM user_sessions WHERE user_id=? AND expires_at<=?", uid, now); err != nil {
			return err
		}
		_, err := tx.Exec("INSERT INTO user_sessions(id,user_id,token_hash,device_name,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?,?,?)", d.ID, uid, tokenHash(raw), device, now, now, d.ExpiresAt)
		return err
	})
	if err != nil {
		return DeviceSession{}, "", err
	}
	return d, raw, nil
}

func (s *Store) ResolveSession(ctx context.Context, raw string) (AccountUser, DeviceSession, bool, error) {
	var u AccountUser
	var d DeviceSession
	now := time.Now().UnixMilli()
	err := s.conn.QueryRowContext(ctx, `SELECT u.id,u.username,u.display_name,u.created_at,s.id,s.device_name,s.created_at,s.last_seen_at,s.expires_at
 FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=? AND expires_at>?`, tokenHash(raw), now).Scan(&u.ID, &u.Username, &u.DisplayName, &u.CreatedAt, &d.ID, &d.DeviceName, &d.CreatedAt, &d.LastSeenAt, &d.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return u, d, false, nil
	}
	if err != nil {
		return u, d, false, err
	}
	d.Current = true
	if now-d.LastSeenAt > 60000 {
		_, err = s.conn.ExecContext(ctx, "UPDATE user_sessions SET last_seen_at=? WHERE id=? AND last_seen_at<?", now, d.ID, now-60000)
		d.LastSeenAt = now
	}
	return u, d, err == nil, err
}

func (s *Store) ListSessions(ctx context.Context, uid, current string) ([]DeviceSession, error) {
	rows, err := s.conn.QueryContext(ctx, "SELECT id,device_name,created_at,last_seen_at,expires_at FROM user_sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC", uid, time.Now().UnixMilli())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DeviceSession{}
	for rows.Next() {
		var d DeviceSession
		if err := rows.Scan(&d.ID, &d.DeviceName, &d.CreatedAt, &d.LastSeenAt, &d.ExpiresAt); err != nil {
			return nil, err
		}
		d.Current = d.ID == current
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) RevokeSession(ctx context.Context, uid, id string) (bool, error) {
	res, err := s.conn.ExecContext(ctx, "DELETE FROM user_sessions WHERE user_id=? AND id=?", uid, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (s *Store) RevokeSessionByToken(ctx context.Context, raw string) error {
	_, err := s.conn.ExecContext(ctx, "DELETE FROM user_sessions WHERE token_hash=?", tokenHash(raw))
	return err
}

func (s *Store) HasLegacyData(ctx context.Context) (bool, error) {
	// Config and auth/me only need existence, even for very large guest backups.
	var present bool
	err := s.conn.QueryRowContext(ctx, `SELECT
 EXISTS(SELECT 1 FROM task_progress WHERE user_id='') OR
 EXISTS(SELECT 1 FROM hideout_levels WHERE user_id='') OR
 EXISTS(SELECT 1 FROM item_inventory WHERE user_id='') OR
 EXISTS(SELECT 1 FROM checklist_done WHERE user_id='') OR
 EXISTS(SELECT 1 FROM memo_items WHERE user_id='') OR
 EXISTS(SELECT 1 FROM memo_text WHERE user_id='' AND content<>'') OR
 EXISTS(SELECT 1 FROM custom_map_pins WHERE user_id='') OR
 EXISTS(SELECT 1 FROM player_profile WHERE user_id='' AND
 (level<>1 OR faction<>'USEC' OR edition<>'standard' OR prestige<>0 OR json(rep_overrides)<>'{}')) OR
 EXISTS(SELECT 1 FROM settings WHERE user_id='' AND key='map_preferences' AND
 (json_remove(value,'$.mode')<>'{}' OR json_extract(value,'$.mode')<>'regular'))`).Scan(&present)
	return present, err
}

func (s *Store) ClaimLegacyData(ctx context.Context, uid string) error {
	if uid == "" {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		b, err := exportTx(tx, "")
		if err != nil {
			return err
		}
		if err = b.validate(); err != nil {
			return err
		}
		return importTx(tx, uid, b)
	})
}
