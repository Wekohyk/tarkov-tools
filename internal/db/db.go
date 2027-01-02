// Package db owns the local store. Public resources and user records have
// independent lifetimes: a restore must never replace the resource cache.
package db

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	_ "modernc.org/sqlite"

	"tarkov-toolbox/internal/mapdata"
)

//go:embed schema.sql
var schema string

// All stores validate against the same read-only embedded definitions, even
// when used directly without an HTTP server.
var mapAtlas = sync.OnceValues(mapdata.Load)

type Store struct{ conn *sql.DB }

var ErrInvalid = errors.New("数据不符合要求")
var ErrLimit = errors.New("备忘物品最多 100 种，每种 1–9999 件")

func Open(path string) (*Store, error) {
	if path == "" {
		return nil, ErrInvalid
	}
	if _, err := mapAtlas(); err != nil {
		return nil, err
	}
	dsn := "file::memory:"
	if path != ":memory:" {
		absolute, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}
		if err = os.MkdirAll(filepath.Dir(absolute), 0700); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(absolute, os.O_CREATE|os.O_RDWR, 0600)
		if err != nil {
			return nil, err
		}
		if err = f.Close(); err != nil {
			return nil, err
		}
		p := filepath.ToSlash(absolute)
		if !strings.HasPrefix(p, "/") {
			p = "/" + p
		}
		dsn = (&url.URL{Scheme: "file", Path: p}).String()
	}
	conn, err := sql.Open("sqlite", dsn+"?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, err
	}
	// One writer also serializes read-modify-write operations from multiple browsers.
	conn.SetMaxOpenConns(1)
	if err = initialize(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("initialize database: %w", err)
	}
	return &Store{conn}, nil
}

func initialize(db *sql.DB) error {
	// SQLite implements DROP TABLE as a delete when foreign keys are active.
	// Pin the connection so the temporary PRAGMA cannot affect other writes.
	ctx := context.Background()
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err = conn.ExecContext(ctx, "PRAGMA foreign_keys=OFF"); err != nil {
		return err
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(schema); err != nil {
		return err
	}
	if err = migratePinStyles(tx); err != nil {
		return err
	}
	if err = migrateTaskProgressStatus(tx); err != nil {
		return err
	}
	if err = migrateUserScoping(tx); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	_, err = conn.ExecContext(ctx, "PRAGMA foreign_keys=ON")
	return err
}

func migrateUserScoping(tx *sql.Tx) error {
	for _, table := range []struct{ name, columns string }{
		{"task_progress", "mode,task_id,status,updated_at"},
		{"player_profile", "mode,level,faction,edition,prestige,rep_overrides,updated_at"},
		{"hideout_levels", "mode,station_id,level,updated_at"},
		{"item_inventory", "mode,item_id,owned_count,updated_at"},
		{"checklist_done", "mode,source_key,completed,updated_at"},
		{"memo_text", "content,updated_at"},
		{"memo_items", "mode,item_id,count,updated_at"},
		{"settings", "key,value"},
		{"custom_map_pins", ""},
	} {
		name := table.name
		var exists bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name='user_id')", name).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		if name == "custom_map_pins" {
			if _, err := tx.Exec("ALTER TABLE custom_map_pins ADD COLUMN user_id TEXT NOT NULL DEFAULT ''"); err != nil {
				return err
			}
			continue
		}
		// Reuse the canonical DDL and preserve custom indexes and triggers.
		start := strings.Index(schema, "CREATE TABLE IF NOT EXISTS "+name+" (")
		if start < 0 {
			return fmt.Errorf("missing schema for %s", name)
		}
		ddl, _, _ := strings.Cut(schema[start:], ";")
		create := strings.Replace(ddl, name+" (", name+"_next (", 1)
		if err := rebuildTable(tx, name, name, create, "SELECT '',"+table.columns+" FROM "+name); err != nil {
			return err
		}
	}
	_, err := tx.Exec("CREATE INDEX IF NOT EXISTS custom_map_pins_user ON custom_map_pins(user_id)")
	return err
}

var legacyPinCheck = regexp.MustCompile(`(?i)\bCHECK\s*\(\s*["\x60\[]?map_style["\x60\]]?\s+IN\s*\(\s*` +
	`(?:'2d'\s*,\s*'satellite'|'satellite'\s*,\s*'2d')\s*\)\s*\)`)

func migratePinStyles(tx *sql.Tx) error {
	return rebuildCheck(tx, "custom_map_pins", "map pins", legacyPinCheck, "CHECK(map_style IN ('2d','satellite','3d'))")
}

var legacyTaskCheck = regexp.MustCompile(`(?i)\bCHECK\s*\(\s*["\x60\[]?status["\x60\]]?\s+BETWEEN\s+0\s+AND\s+2\s*\)`)

func migrateTaskProgressStatus(tx *sql.Tx) error {
	return rebuildCheck(tx, "task_progress", "task progress", legacyTaskCheck, "CHECK(status BETWEEN 0 AND 3)")
}

func rebuildCheck(tx *sql.Tx, name, label string, legacy *regexp.Regexp, replacement string) error {
	var ddl string
	if err := tx.QueryRow("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?", name).Scan(&ddl); err != nil {
		return err
	}
	if !legacy.MatchString(ddl) {
		return nil
	}
	columns := ddl[strings.IndexByte(ddl, '('):]
	create := "CREATE TABLE " + name + "_next " + legacy.ReplaceAllString(columns, replacement)
	return rebuildTable(tx, name, label, create, "SELECT * FROM "+name)
}

func rebuildTable(tx *sql.Tx, name, label, create, source string) error {
	// Rebuild from the original column definitions so additional columns and
	// implicit constraints survive. Explicit indexes and triggers are separate
	// schema entries and must be recreated after the old table is dropped.
	rows, err := tx.Query(`SELECT sql FROM sqlite_schema WHERE tbl_name=?
		AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY rowid`, name)
	if err != nil {
		return err
	}
	defer rows.Close()
	var objects []string
	for rows.Next() {
		var stmt string
		if err := rows.Scan(&stmt); err != nil {
			return err
		}
		objects = append(objects, stmt)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	steps := []string{
		create,
		"INSERT INTO " + name + "_next " + source,
		"DROP TABLE " + name,
		"ALTER TABLE " + name + "_next RENAME TO " + name,
	}
	for _, stmt := range append(steps, objects...) {
		if _, err := tx.Exec(stmt); err != nil {
			return fmt.Errorf("migrate %s: %w", label, err)
		}
	}
	var table string
	err = tx.QueryRow(`SELECT "table" FROM pragma_foreign_key_check LIMIT 1`).Scan(&table)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return fmt.Errorf("foreign key violation in %s after migrating %s", table, label)
}

func (s *Store) Close() error { return s.conn.Close() }

type CacheEntry struct {
	ETag      string
	Payload   []byte
	UpdatedAt int64
}

func (s *Store) Cache(ctx context.Context, key string) (CacheEntry, error) {
	var e CacheEntry
	err := s.conn.QueryRowContext(ctx, "SELECT etag,payload,updated_at FROM api_cache WHERE cache_key=?", key).Scan(&e.ETag, &e.Payload, &e.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return e, nil
	}
	return e, err
}

func (s *Store) SaveCache(ctx context.Context, key string, e CacheEntry) error {
	_, err := s.conn.ExecContext(ctx, `INSERT INTO api_cache(cache_key,etag,payload,updated_at) VALUES(?,?,?,?)
 ON CONFLICT(cache_key) DO UPDATE SET etag=excluded.etag,payload=excluded.payload,updated_at=excluded.updated_at`, key, e.ETag, e.Payload, e.UpdatedAt)
	return err
}

var Modes = []string{"regular", "pve", "pvp-season"}

func ValidMode(m string) bool { return m == "regular" || m == "pve" || m == "pvp-season" }

type Progress struct {
	Profile   PlayerProfile  `json:"profile"`
	Tasks     map[string]int `json:"tasks"`
	Levels    map[string]int `json:"levels"`
	Inventory map[string]int `json:"inventory"`
	Done      map[string]int `json:"done"`
	MemoItems map[string]int `json:"memoItems"`
}

type Shared struct {
	Memo     string    `json:"memo"`
	Pins     []Pin     `json:"pins"`
	Settings *Settings `json:"settings,omitempty"`
}

type State struct {
	Progress
	Shared
}

type Backup struct {
	Version int                 `json:"version"`
	Modes   map[string]Progress `json:"modes"`
	Shared
}

type Pin struct {
	ID        string  `json:"id"`
	MapID     string  `json:"mapId"`
	LayerID   string  `json:"layerId"`
	MapStyle  string  `json:"mapStyle"`
	U         float64 `json:"u"`
	V         float64 `json:"v"`
	Label     string  `json:"label"`
	Note      string  `json:"note"`
	Color     string  `json:"color"`
	CreatedAt int64   `json:"createdAt"`
}

type field struct {
	table, key, column string
	min, max           int
	values             func(*Progress) *map[string]int
}

// Only these fixed identifiers are used in SQL. All user values are bound.
var fields = map[string]field{
	"tasks":     {"task_progress", "task_id", "status", 0, 3, func(p *Progress) *map[string]int { return &p.Tasks }},
	"levels":    {"hideout_levels", "station_id", "level", 0, 100, func(p *Progress) *map[string]int { return &p.Levels }},
	"inventory": {"item_inventory", "item_id", "owned_count", 0, 2147483647, func(p *Progress) *map[string]int { return &p.Inventory }},
	"done":      {"checklist_done", "source_key", "completed", 0, 1, func(p *Progress) *map[string]int { return &p.Done }},
	"memoItems": {"memo_items", "item_id", "count", 1, 9999, func(p *Progress) *map[string]int { return &p.MemoItems }},
}

var validID = regexp.MustCompile(`^[a-zA-Z0-9_:.|/-]{1,300}$`)
var pinColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (f field) valid(key string, v int) bool {
	return validID.MatchString(key) && v >= f.min && v <= f.max
}

func validText(s string, n int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= n && !strings.ContainsRune(s, 0)
}

func validPinDetails(label, note, color string) bool {
	return strings.TrimSpace(label) != "" && validText(label, 80) && validText(note, 1000) && pinColor.MatchString(color)
}

func (p Pin) Valid() bool {
	atlas, err := mapAtlas()
	return err == nil && atlas.CanPin(p.MapID, p.MapStyle, p.LayerID) && validID.MatchString(p.ID) &&
		p.U >= 0 && p.U <= 1 && p.V >= 0 && p.V <= 1 &&
		validPinDetails(p.Label, p.Note, p.Color) && p.CreatedAt > 0
}

func (s *Store) transaction(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (f field) upsert(tx *sql.Tx, uid string, mode, key string, v int) error {
	if !f.valid(key, v) {
		return ErrInvalid
	}
	query := fmt.Sprintf("INSERT INTO %s(user_id,mode,%s,%s,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,mode,%s) DO UPDATE SET %s=excluded.%s,updated_at=excluded.updated_at", f.table, f.key, f.column, f.key, f.column, f.column)
	_, err := tx.Exec(query, uid, mode, key, v, time.Now().Unix())
	return err
}

// Set applies a group of related changes atomically, e.g. all prerequisites.
func (s *Store) Set(ctx context.Context, mode, kind string, changes map[string]int) error {
	uid := UserID(ctx)
	f, ok := fields[kind]
	if !ok || kind == "memoItems" || !ValidMode(mode) || len(changes) == 0 {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		return f.apply(tx, uid, mode, changes)
	})
}

// UpdateTasks keeps the status snapshot and all derived changes in one transaction.
func (s *Store) UpdateTasks(ctx context.Context, mode string, derive func(map[string]int) map[string]int) error {
	uid := UserID(ctx)
	if !ValidMode(mode) {
		return ErrInvalid
	}
	f := fields["tasks"]
	return s.transaction(ctx, func(tx *sql.Tx) error {
		current, err := f.read(tx, uid, mode)
		if err != nil {
			return err
		}
		return f.apply(tx, uid, mode, derive(current))
	})
}

func (f field) apply(tx *sql.Tx, uid string, mode string, changes map[string]int) error {
	for k, v := range changes {
		if err := f.upsert(tx, uid, mode, k, v); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) MemoItem(ctx context.Context, mode, id string, count int, add bool) error {
	uid := UserID(ctx)
	if !ValidMode(mode) || !validID.MatchString(id) || count < 0 || count > 9999 || add && count == 0 {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		if count == 0 {
			_, err := tx.Exec("DELETE FROM memo_items WHERE user_id=? AND mode=? AND item_id=?", uid, mode, id)
			return err
		}
		var current, distinct int
		if err := tx.QueryRow("SELECT COALESCE(MAX(CASE WHEN item_id=? THEN count END),0),count(*) FROM memo_items WHERE user_id=? AND mode=?", id, uid, mode).Scan(&current, &distinct); err != nil {
			return err
		}
		if add {
			count += current
		}
		if count > 9999 || current == 0 && distinct >= 100 {
			return ErrLimit
		}
		return fields["memoItems"].upsert(tx, uid, mode, id, count)
	})
}

const memoSQL = "INSERT INTO memo_text(user_id,content,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at"

func (s *Store) SaveMemo(ctx context.Context, content string) error {
	uid := UserID(ctx)
	if !validText(content, 4000) {
		return ErrInvalid
	}
	_, err := s.conn.ExecContext(ctx, memoSQL, uid, content, time.Now().Unix())
	return err
}

func insertPin(tx *sql.Tx, uid string, p Pin) error {
	if !p.Valid() {
		return ErrInvalid
	}
	_, err := tx.Exec(`INSERT INTO custom_map_pins(user_id,id,map_id,layer_id,map_style,u,v,label,note,color,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, uid, p.ID, p.MapID, p.LayerID, p.MapStyle, p.U, p.V, p.Label, p.Note, p.Color, p.CreatedAt)
	return err
}

func (s *Store) AddPin(ctx context.Context, p Pin) error {
	uid := UserID(ctx)
	return s.transaction(ctx, func(tx *sql.Tx) error { return insertPin(tx, uid, p) })
}

func (s *Store) EditPin(ctx context.Context, id, label, note, color string) (bool, error) {
	if !validID.MatchString(id) || !validPinDetails(label, note, color) {
		return false, ErrInvalid
	}
	res, err := s.conn.ExecContext(ctx, "UPDATE custom_map_pins SET label=?,note=?,color=? WHERE id=? AND user_id=?", label, note, color, id, UserID(ctx))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n != 0, err
}

func (s *Store) DeletePin(ctx context.Context, id string) error {
	if !validID.MatchString(id) {
		return ErrInvalid
	}
	_, err := s.conn.ExecContext(ctx, "DELETE FROM custom_map_pins WHERE id=? AND user_id=?", id, UserID(ctx))
	return err
}
