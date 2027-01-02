package db

import (
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestPersistentAccounts(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "users.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.Close() }()
	for _, name := range []string{"aa", "-name", "bad name", strings.Repeat("a", 33)} {
		if _, err := s.CreateUser(ctx, name, "", "secret"); !errors.Is(err, ErrInvalid) {
			t.Fatal(name, err)
		}
	}
	u, err := s.CreateUser(ctx, " Alice ", "", "secret")
	if err != nil || u.Username != "alice" || u.DisplayName != "Alice" {
		t.Fatal(u, err)
	}
	if _, err := s.CreateUser(ctx, "ALICE", "", "secret"); err != ErrConflict {
		t.Fatal(err)
	}
	if _, err := s.AuthenticateUser(ctx, "alice", "failed"); err != ErrUnauthorized {
		t.Fatal(err)
	}
	d, raw, err := s.CreateSession(ctx, u.ID, "Mac", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	var hash, token string
	if err = s.conn.QueryRow("SELECT password_hash,token_hash FROM users JOIN user_sessions ON users.id=user_id").Scan(&hash, &token); err != nil || token != tokenHash(raw) || !strings.HasPrefix(hash, "pbkdf2_sha256$100000$") {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.conn.Exec("UPDATE user_sessions SET last_seen_at=1"); err != nil {
		t.Fatal(err)
	}
	if got, session, ok, err := s.ResolveSession(ctx, raw); err != nil || !ok || got != u || session.ID != d.ID || session.LastSeenAt <= 1 {
		t.Fatal(got, session, err)
	}
	_, expired, err := s.CreateSession(ctx, u.ID, "old", -time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok, err := s.ResolveSession(ctx, expired); ok || err != nil {
		t.Fatal(err)
	}
	other, token, err := s.CreateSession(ctx, u.ID, "phone", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := s.RevokeSession(ctx, "foreign", other.ID); err != nil || ok {
		t.Fatal(err)
	}
	if list, err := s.ListSessions(ctx, u.ID, d.ID); err != nil || len(list) != 2 || list[0].Current == list[1].Current {
		t.Fatal(list, err)
	}
	if err := s.UpdatePassword(ctx, u.ID, "secret", "changed", d.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, ok, err := s.ResolveSession(ctx, token); ok || err != nil {
		t.Fatal(err)
	}
	if _, _, ok, err := s.ResolveSession(ctx, raw); !ok || err != nil {
		t.Fatal(err)
	}
	if got, err := s.AuthenticateUser(ctx, "ALICE", "changed"); err != nil || got != u {
		t.Fatal(got, err)
	}
}

func TestAccountScopesAndLegacy(t *testing.T) {
	s := testStore(t)
	ctx := t.Context()
	if has, err := s.HasLegacyData(ctx); err != nil || has {
		t.Fatal(has, err)
	}
	seed(t, s)
	profile := DefaultProfile()
	profile.Level = 12
	if err := s.SaveProfile(ctx, "pve", profile); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateSettings(ctx, mapSettings()); err != nil {
		t.Fatal(err)
	}
	a, b := WithUser(ctx, "a"), WithUser(ctx, "b")
	old, err := s.Export(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ClaimLegacyData(a, "a"); err != nil {
		t.Fatal(err)
	}
	copyA, err := s.Export(a)
	if err != nil || len(copyA.Pins) != 1 || copyA.Pins[0].ID == old.Pins[0].ID {
		t.Fatal(copyA, err)
	}
	id := copyA.Pins[0].ID
	copyA.Pins[0].ID = old.Pins[0].ID
	if !reflect.DeepEqual(old, copyA) {
		t.Fatal(copyA)
	}
	empty, err := s.Export(b)
	if err != nil || empty.Memo != "" || len(empty.Pins) != 0 || len(empty.Modes["pve"].Tasks) != 0 {
		t.Fatal(empty, err)
	}
	if ok, err := s.EditPin(b, id, "foreign", "", "#abcdef"); ok || err != nil {
		t.Fatal(err)
	}
	if err := s.DeletePin(b, id); err != nil {
		t.Fatal(err)
	}
	if err := s.Import(b, old); err != nil {
		t.Fatal(err)
	}
	if err := s.Import(b, empty); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateTasks(b, "pve", func(m map[string]int) map[string]int {
		if len(m) != 0 {
			t.Fatal(m)
		}
		return map[string]int{"a": 3}
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveMemo(b, "B"); err != nil {
		t.Fatal(err)
	}
	if err := s.MemoItem(b, "pvp-season", "i", 1, true); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateSettings(b, Settings{Mode: "regular"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProfile(b, "pve", DefaultProfile()); err != nil {
		t.Fatal(err)
	}
	copyA.Pins[0].ID = id
	if got, err := s.Export(a); err != nil || !reflect.DeepEqual(got, copyA) {
		t.Fatal(got, err)
	}
	if got, err := s.Export(ctx); err != nil || !reflect.DeepEqual(got, old) {
		t.Fatal(got, err)
	}
	if _, err := s.conn.Exec("CREATE TRIGGER fail_claim BEFORE INSERT ON custom_map_pins BEGIN SELECT RAISE(ABORT,'fail'); END"); err != nil {
		t.Fatal(err)
	}
	if err := s.ClaimLegacyData(b, "b"); err == nil {
		t.Fatal("expected rollback")
	}
	if got, err := s.State(b, "pve"); err != nil || got.Memo != "B" || got.Tasks["a"] != 3 {
		t.Fatal(got, err)
	}
}

func TestLegacyUserMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v1.db")
	c, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.Exec(`CREATE TABLE memo_text(id INTEGER PRIMARY KEY CHECK(id=1), content TEXT,updated_at INTEGER);
 INSERT INTO memo_text VALUES(1,'old',12);
 CREATE TABLE item_inventory(mode TEXT,item_id TEXT,owned_count INTEGER,updated_at INTEGER,PRIMARY KEY(mode,item_id));
 INSERT INTO item_inventory VALUES('pve','key',5,12);
 CREATE TABLE player_profile(mode TEXT PRIMARY KEY,level INTEGER,faction TEXT,edition TEXT,prestige INTEGER,rep_overrides TEXT,updated_at INTEGER);
 INSERT INTO player_profile VALUES('pve',23,'BEAR','standard',0,'{}',12);`)
	c.Close()
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		s, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		got, err := s.State(t.Context(), "pve")
		s.Close()
		if err != nil || got.Memo != "old" || got.Inventory["key"] != 5 || got.Profile.Level != 23 {
			t.Fatal(got, err)
		}
	}
}
