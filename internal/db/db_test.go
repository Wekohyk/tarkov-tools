package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func goodPin() Pin {
	return Pin{ID: "map-note", MapID: "customs", LayerID: "surface", MapStyle: "2d", U: .21, V: .98, Label: "北侧入口", Note: "带钥匙", Color: "#efe0a3", CreatedAt: 100}
}

func seed(t *testing.T, s *Store) {
	t.Helper()
	ctx := t.Context()
	for k, v := range map[string]int{"tasks": 2, "inventory": 15, "levels": 1, "done": 1} {
		if err := s.Set(ctx, "pve", k, map[string]int{"a": v}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.MemoItem(ctx, "pvp-season", "i", 5, true); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveMemo(ctx, "笔记"); err != nil {
		t.Fatal(err)
	}
	if err := s.AddPin(ctx, goodPin()); err != nil {
		t.Fatal(err)
	}
}

func TestPersistenceAndPragmas(t *testing.T) {
	path := filepath.Join(t.TempDir(), "子目录", "tarkov & #1.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for k, want := range map[string]string{"foreign_keys": "1", "busy_timeout": "5000", "journal_mode": "wal"} {
		var got string
		if err = s.conn.QueryRow("PRAGMA " + k).Scan(&got); err != nil || got != want {
			t.Fatalf("pragma %s = %q, %v", k, got, err)
		}
	}
	seed(t, s)
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, m := range Modes {
		st, err := s.State(t.Context(), m)
		if err != nil || st.Memo != "笔记" || len(st.Pins) != 1 || st.Pins[0] != goodPin() {
			t.Fatalf("shared state: %+v, %v", st, err)
		}
		if m == "pve" {
			if st.Tasks["a"] != 2 || st.Inventory["a"] != 15 || st.Levels["a"] != 1 || st.Done["a"] != 1 {
				t.Fatal(st)
			}
		} else if len(st.Tasks)+len(st.Inventory)+len(st.Done)+len(st.Levels) != 0 {
			t.Fatal("state leaked between modes")
		}
		if (m == "pvp-season") != (st.MemoItems["i"] == 5) {
			t.Fatal(st)
		}
	}
}

func TestMemoBoundsAndConcurrentAdds(t *testing.T) {
	s := testStore(t)
	ctx := t.Context()
	if err := s.SaveMemo(ctx, strings.Repeat("汉", 4000)); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveMemo(ctx, strings.Repeat("汉", 4001)); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	var group sync.WaitGroup
	for range 30 {
		group.Go(func() {
			if err := s.MemoItem(ctx, "pve", "a", 2, true); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()
	for n := 1; n < 100; n++ {
		if err := s.MemoItem(ctx, "pve", fmt.Sprint(n), 1, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.MemoItem(ctx, "pve", "new", 1, true); !errors.Is(err, ErrLimit) {
		t.Fatal("101 items accepted", err)
	}
	if err := s.MemoItem(ctx, "pve", "a", 1, true); err != nil {
		t.Fatal(err)
	}
	st, err := s.State(ctx, "pve")
	if err != nil || st.MemoItems["a"] != 61 {
		t.Fatalf("lost update: %v %d", err, st.MemoItems["a"])
	}
	if err = s.MemoItem(ctx, "pve", "a", 9999, false); err != nil {
		t.Fatal(err)
	}
	if err = s.MemoItem(ctx, "pve", "a", 1, true); !errors.Is(err, ErrLimit) {
		t.Fatal("overflow accepted")
	}
	if err = s.MemoItem(ctx, "pve", "a", 0, false); err != nil {
		t.Fatal(err)
	}
	if err = s.MemoItem(ctx, "pve", "new", 1, true); err != nil {
		t.Fatal(err)
	}
	if err = s.MemoItem(ctx, "pve", "zero", 0, true); !errors.Is(err, ErrInvalid) {
		t.Fatal("zero accepted")
	}
}

func TestBackupRoundTripAndRollback(t *testing.T) {
	ctx := t.Context()
	original := testStore(t)
	seed(t, original)
	b, err := original.Export(ctx)
	if err != nil {
		t.Fatal(err)
	}
	target := testStore(t)
	entry := CacheEntry{"tag", []byte("example"), 42}
	if err = target.SaveCache(ctx, "a", entry); err != nil {
		t.Fatal(err)
	}
	if err = target.Set(ctx, "regular", "inventory", map[string]int{"x": 3}); err != nil {
		t.Fatal(err)
	}
	if err = target.Import(ctx, b); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		got, err := target.Export(ctx)
		if err != nil || !reflect.DeepEqual(got, b) {
			t.Fatalf("unexpected restore: %+v %v", got, err)
		}
		cache, err := target.Cache(ctx, "a")
		if err != nil || !reflect.DeepEqual(cache, entry) {
			t.Fatal("cache changed")
		}
	}
	check()
	for _, change := range []func(*Backup){
		func(v *Backup) { v.Version++ }, func(v *Backup) { delete(v.Modes, "pve") },
		func(v *Backup) { v.Modes["pve"].Tasks["a"] = 4 }, func(v *Backup) { v.Modes["pve"].MemoItems["bad"] = -1 },
		func(v *Backup) { v.Pins[0].V = 1.2 }, func(v *Backup) { v.Pins = append(v.Pins, v.Pins[0]) },
		func(v *Backup) { v.Memo = strings.Repeat("a", 4001) },
	} {
		invalid, _ := original.Export(ctx)
		change(&invalid)
		if err = target.Import(ctx, invalid); !errors.Is(err, ErrInvalid) {
			t.Fatalf("invalid import accepted: %v", err)
		}
		check()
	}
	if _, err = target.conn.Exec("CREATE TRIGGER fail_insert BEFORE INSERT ON custom_map_pins BEGIN SELECT RAISE(ABORT,'busy'); END"); err != nil {
		t.Fatal(err)
	}
	fail, _ := original.Export(ctx)
	fail.Memo = "replacement"
	fail.Modes["regular"].Tasks["b"] = 2
	if err = target.Import(ctx, fail); err == nil {
		t.Fatal("injected failure was ignored")
	}
	check()
}

func TestInvalidWrites(t *testing.T) {
	s := testStore(t)
	for _, tc := range []struct {
		mode, field, id string
		value           int
	}{
		{"other", "tasks", "t", 1}, {"regular", "tasks", "t", 4}, {"regular", "inventory", "a", -1}, {"pve", "levels", "s", 101}, {"regular", "done", "bad key", 1}, {"regular", "done", "k", 2}, {"regular", "memoItems", "k", 2}, {"pve", "bad", "x", 1},
	} {
		if err := s.Set(t.Context(), tc.mode, tc.field, map[string]int{tc.id: tc.value}); !errors.Is(err, ErrInvalid) {
			t.Errorf("invalid update: %+v", tc)
		}
	}
	p := goodPin()
	p.Color = "red"
	if err := s.AddPin(t.Context(), p); !errors.Is(err, ErrInvalid) {
		t.Fatal("invalid color accepted")
	}
	cancelled, cancel := context.WithCancel(t.Context())
	cancel()
	if err := s.SaveMemo(cancelled, "discard"); err == nil {
		t.Fatal("cancelled write succeeded")
	}
}

func legacyPinDatabase(t *testing.T, extra string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "legacy.db")
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	_, err = raw.Exec(`
		CREATE TABLE custom_map_pins (
			id TEXT PRIMARY KEY, map_id TEXT NOT NULL, layer_id TEXT NOT NULL,
			map_style TEXT NOT NULL CHECK(map_style IN ('2d','satellite')),
			u REAL NOT NULL CHECK(u BETWEEN 0 AND 1), v REAL NOT NULL CHECK(v BETWEEN 0 AND 1),
			label TEXT NOT NULL, note TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL,
			origin TEXT NOT NULL DEFAULT 'local'
		);
		INSERT INTO custom_map_pins VALUES
			('map-note','customs','surface','2d',0.21,0.98,'北侧入口','带钥匙','#efe0a3',100,'legacy'),
			('old-sat','reserve','4th-floor','satellite',0,1,'窗台','二号位','#123abc',200,'legacy');
		CREATE INDEX pin_location ON custom_map_pins(map_id,map_style,layer_id);
		CREATE TABLE pin_links (pin_id TEXT REFERENCES custom_map_pins(id) ON DELETE CASCADE);
		INSERT INTO pin_links VALUES('map-note');
		CREATE TABLE pin_log(id TEXT);
		CREATE TRIGGER log_pin AFTER INSERT ON custom_map_pins BEGIN INSERT INTO pin_log VALUES(NEW.id); END;
		CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
		INSERT INTO settings VALUES ('map_preferences','{"mode":"pve","mapId":"reserve","maps":{"reserve":{"style":"satellite","layerId":"4th-floor"}}}');
	` + extra)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestMigrateLegacyMapPins(t *testing.T) {
	ctx := t.Context()
	path := legacyPinDatabase(t, "")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	want := []Pin{goodPin(), {ID: "old-sat", MapID: "reserve", LayerID: "4th-floor", MapStyle: "satellite", U: 0, V: 1, Label: "窗台", Note: "二号位", Color: "#123abc", CreatedAt: 200}}
	st, err := s.State(ctx, "")
	if err != nil || !reflect.DeepEqual(st.Pins, want) || st.Settings.Maps["reserve"].LayerID != "4th-floor" {
		t.Fatalf("legacy data changed: %+v %v", st, err)
	}
	var count int
	if err = s.conn.QueryRow("SELECT count(*) FROM custom_map_pins INDEXED BY pin_location WHERE origin='legacy'").Scan(&count); err != nil || count != 2 {
		t.Fatalf("lost index or extra column: %d %v", count, err)
	}
	if err = s.conn.QueryRow("SELECT count(*) FROM pin_links WHERE pin_id='map-note'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("dependent row removed by migration: %d %v", count, err)
	}
	if _, err = s.conn.Exec("INSERT INTO pin_links VALUES('missing')"); err == nil {
		t.Fatal("foreign keys disabled after migration")
	}
	if _, err = s.conn.Exec("UPDATE custom_map_pins SET map_style='other'"); err == nil {
		t.Fatal("new CHECK constraint missing")
	}
	p := Pin{ID: "manual-3d", MapID: "customs", MapStyle: "3d", LayerID: "3d-zh", U: .04, V: .77, Label: "入口", Note: "左侧", Color: "#abcdef", CreatedAt: 300}
	if err = s.AddPin(ctx, p); err != nil {
		t.Fatal(err)
	}
	if err = s.conn.QueryRow("SELECT count(*) FROM pin_log WHERE id='manual-3d'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("trigger missing: %d %v", count, err)
	}
	p.Label, p.Note, p.Color = "出口", "门口", "#fedcba"
	if found, err := s.EditPin(ctx, p.ID, p.Label, p.Note, p.Color); err != nil || !found {
		t.Fatalf("edit: found=%v %v", found, err)
	}
	want = append(want, p)
	if err = s.UpdateSettings(ctx, Settings{MapID: p.MapID, Maps: map[string]MapView{
		p.MapID: {Style: "3d", LayerID: p.LayerID, ShowLandmarks: new(false), EnhanceMap: new(true)},
	}}); err != nil {
		t.Fatal(err)
	}
	backup, err := s.Export(ctx)
	if err != nil || backup.Version != 1 || !reflect.DeepEqual(backup.Pins, want) {
		t.Fatalf("export: %+v %v", backup, err)
	}
	v := backup.Settings.Maps[p.MapID]
	if v.Style != "3d" || v.LayerID != p.LayerID || v.ShowLandmarks == nil || *v.ShowLandmarks || v.EnhanceMap == nil || !*v.EnhanceMap {
		t.Fatalf("lost 3D preferences: %+v", v)
	}
	raw, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	var restored Backup
	if err = json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	target := testStore(t)
	if err = target.Import(ctx, restored); err != nil {
		t.Fatal(err)
	}
	if got, err := target.Export(ctx); err != nil || !reflect.DeepEqual(backup, got) {
		t.Fatalf("backup round trip: %+v %v", got, err)
	}

	var version int
	if err = s.conn.QueryRow("PRAGMA schema_version").Scan(&version); err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	var version2 int
	if err = again.conn.QueryRow("PRAGMA schema_version").Scan(&version2); err != nil || version != version2 {
		t.Fatalf("repeated migration: schema version %d -> %d, %v", version, version2, err)
	}
	if got, err := again.Export(ctx); err != nil || !reflect.DeepEqual(backup, got) {
		t.Fatalf("reopening changed data: %+v %v", got, err)
	}
	var check string
	if err = again.conn.QueryRow("PRAGMA integrity_check").Scan(&check); err != nil || check != "ok" {
		t.Fatalf("integrity_check = %q %v", check, err)
	}
}

func TestLegacyPinMigrationRollback(t *testing.T) {
	for _, test := range []struct{ name, corrupt, wantError string }{
		{"copy", `PRAGMA ignore_check_constraints=ON; UPDATE custom_map_pins SET u=2 WHERE id='old-sat';`, "migrate map pins"},
		{"foreign_key_check", `PRAGMA foreign_keys=OFF; INSERT INTO pin_links VALUES('missing');`, "foreign key violation"},
	} {
		t.Run(test.name, func(t *testing.T) {
			path := legacyPinDatabase(t, test.corrupt)
			if s, err := Open(path); err == nil {
				s.Close()
				t.Fatal("invalid database accepted")
			} else if !strings.Contains(err.Error(), test.wantError) {
				t.Fatalf("unexpected migration failure: %v", err)
			}
			checkLegacyPinSchema(t, path)
		})
	}
}

func checkLegacyPinSchema(t *testing.T, path string) {
	t.Helper()
	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var ddl string
	if err = raw.QueryRow("SELECT sql FROM sqlite_schema WHERE name='custom_map_pins'").Scan(&ddl); err != nil || !strings.Contains(ddl, "'2d','satellite'") || strings.Contains(ddl, "'3d'") {
		t.Fatalf("old table not restored: %s %v", ddl, err)
	}
	var n int
	if err = raw.QueryRow("SELECT count(*) FROM custom_map_pins INDEXED BY pin_location").Scan(&n); err != nil || n != 2 {
		t.Fatalf("lost old pins or index after rollback: %d %v", n, err)
	}
	if err = raw.QueryRow("SELECT count(*) FROM sqlite_schema WHERE name IN ('custom_map_pins_next','api_cache')").Scan(&n); err != nil || n != 0 {
		t.Fatalf("partial initialization escaped transaction: %d %v", n, err)
	}
}

func TestMapSelectionValidationWithoutHTTP(t *testing.T) {
	ctx := t.Context()
	s := testStore(t)
	seed(t, s)
	original, err := s.Export(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, sel := range [][3]string{
		{"customs", "3d", "surface"}, {"the-lab", "3d", "3d-en"}, {"icebreaker", "3d", "3d-zh"},
		{"reserve", "2d", "4th-floor"}, {"lighthouse", "satellite", "surface"}, {"absent", "2d", "surface"},
		{"customs", "3d", ""}, {"customs", "unknown", "dorms"},
	} {
		p := goodPin()
		p.ID, p.MapID, p.MapStyle, p.LayerID = "bad", sel[0], sel[1], sel[2]
		if p.Valid() || !errors.Is(s.AddPin(ctx, p), ErrInvalid) {
			t.Errorf("invalid pin accepted: %v", sel)
		}
		b := original
		b.Pins = []Pin{p}
		if err = s.Import(ctx, b); !errors.Is(err, ErrInvalid) {
			t.Errorf("invalid backup pin accepted: %v: %v", sel, err)
		}
		b = original
		b.Settings = &Settings{Maps: map[string]MapView{p.MapID: {Style: p.MapStyle, LayerID: p.LayerID}}}
		if err = s.Import(ctx, b); !errors.Is(err, ErrInvalid) {
			t.Errorf("invalid backup view accepted: %v: %v", sel, err)
		}
	}
	if after, err := s.Export(ctx); err != nil || !reflect.DeepEqual(after, original) {
		t.Fatalf("failed validation changed stored data: %+v %v", after, err)
	}
}

func TestLegacyTaskMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = conn.Exec(`CREATE TABLE task_progress(mode TEXT, task_id TEXT, status INTEGER CHECK ("status" between 0 and 2), updated_at INTEGER, PRIMARY KEY(mode,task_id));
 CREATE INDEX by_status ON task_progress(status);
 INSERT INTO task_progress VALUES('pve','q',2,123),('regular','q',1,456)`)
	if err != nil {
		t.Fatal(err)
	}
	if err = conn.Close(); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		s, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		var count int
		if err = s.conn.QueryRow(`SELECT count(*) FROM task_progress INDEXED BY by_status WHERE (status=2 AND updated_at=123) OR (status=1 AND updated_at=456)`).Scan(&count); err != nil || count != 2 {
			t.Fatal(count, err)
		}
		if err = s.Set(t.Context(), "regular", "tasks", map[string]int{"failed": 3}); err != nil {
			t.Fatal(err)
		}
		if err = s.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestProfileBackup(t *testing.T) {
	s := testStore(t)
	ctx := t.Context()
	p := PlayerProfile{79, "BEAR", "eod", 10, map[string]float64{"tr": -.25}}
	if err := s.SaveProfile(ctx, "pve", p); err != nil {
		t.Fatal(err)
	}
	b, err := s.Export(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range Modes {
		want := DefaultProfile()
		if m == "pve" {
			want = p
		}
		if !reflect.DeepEqual(b.Modes[m].Profile, want) {
			t.Fatal(m, b.Modes[m].Profile)
		}
	}
	target := testStore(t)
	if err = target.Import(ctx, b); err != nil {
		t.Fatal(err)
	}
	check := func(want PlayerProfile) {
		st, err := target.State(ctx, "pve")
		if err != nil || !reflect.DeepEqual(st.Profile, want) {
			t.Fatal(st.Profile, err)
		}
	}
	check(p)
	v := b.Modes["pve"]
	v.Profile.Level = 80
	b.Modes["pve"] = v
	if !errors.Is(target.Import(ctx, b), ErrInvalid) {
		t.Fatal("invalid profile accepted")
	}
	check(p)
	v.Profile = PlayerProfile{}
	b.Modes["pve"] = v
	if err = target.Import(ctx, b); err != nil {
		t.Fatal(err)
	}
	check(DefaultProfile())
	for _, change := range []func(*PlayerProfile){
		func(p *PlayerProfile) { p.Level = 0 }, func(p *PlayerProfile) { p.Faction = "any" }, func(p *PlayerProfile) { p.Edition = "bad" }, func(p *PlayerProfile) { p.Prestige = 11 },
		func(p *PlayerProfile) { p.RepOverrides["bad key"] = 0 }, func(p *PlayerProfile) { p.RepOverrides["id"] = 50.1 },
		func(p *PlayerProfile) { p.RepOverrides["id"] = math.NaN() },
		func(p *PlayerProfile) {
			for i := range 33 {
				p.RepOverrides[fmt.Sprint(i)] = 0
			}
		},
	} {
		invalid := DefaultProfile()
		change(&invalid)
		if !errors.Is(s.SaveProfile(ctx, "regular", invalid), ErrInvalid) {
			t.Fatal(invalid)
		}
	}
}
