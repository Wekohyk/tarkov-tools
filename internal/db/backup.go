package db

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"time"
)

func readProgress(tx *sql.Tx, uid string, mode string) (Progress, error) {
	var p Progress
	for _, f := range fields {
		values, err := f.read(tx, uid, mode)
		if err != nil {
			return p, err
		}
		*f.values(&p) = values
	}
	var err error
	p.Profile, err = readProfile(tx, uid, mode)
	return p, err
}

func readShared(tx *sql.Tx, uid string) (Shared, error) {
	s := Shared{Pins: []Pin{}}
	settings, err := readSettings(tx, uid)
	if err != nil {
		return s, err
	}
	settings.applyMapDefaults()
	s.Settings = &settings
	err = tx.QueryRow("SELECT content FROM memo_text WHERE user_id=?", uid).Scan(&s.Memo)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return s, err
	}
	rows, err := tx.Query("SELECT id,map_id,layer_id,map_style,u,v,label,note,color,created_at FROM custom_map_pins WHERE user_id=? ORDER BY created_at,id", uid)
	if err != nil {
		return s, err
	}
	defer rows.Close()
	for rows.Next() {
		var p Pin
		if err = rows.Scan(&p.ID, &p.MapID, &p.LayerID, &p.MapStyle, &p.U, &p.V, &p.Label, &p.Note, &p.Color, &p.CreatedAt); err != nil {
			return s, err
		}
		s.Pins = append(s.Pins, p)
	}
	return s, rows.Err()
}

func (s *Store) State(ctx context.Context, mode string) (State, error) {
	uid := UserID(ctx)
	var st State
	if mode != "" && !ValidMode(mode) {
		return st, ErrInvalid
	}
	err := s.transaction(ctx, func(tx *sql.Tx) error {
		var err error
		if st.Shared, err = readShared(tx, uid); err != nil {
			return err
		}
		if mode == "" {
			mode = st.Settings.Mode
			if mode == "" {
				mode = "regular"
			}
		}
		st.Progress, err = readProgress(tx, uid, mode)
		return err
	})
	return st, err
}

func (s *Store) Export(ctx context.Context) (Backup, error) {
	uid := UserID(ctx)
	var b Backup
	err := s.transaction(ctx, func(tx *sql.Tx) error { var err error; b, err = exportTx(tx, uid); return err })
	return b, err
}

func exportTx(tx *sql.Tx, uid string) (Backup, error) {
	b := Backup{Version: 1, Modes: map[string]Progress{}}
	var err error
	for _, m := range Modes {
		if b.Modes[m], err = readProgress(tx, uid, m); err != nil {
			return b, err
		}
	}
	b.Shared, err = readShared(tx, uid)
	return b, err
}

func (b Backup) validate() error {
	if b.Settings != nil && !b.Settings.valid() {
		return ErrInvalid
	}
	if b.Version != 1 || len(b.Modes) != len(Modes) || b.Pins == nil || !validText(b.Memo, 4000) {
		return ErrInvalid
	}
	for mode, p := range b.Modes {
		if !ValidMode(mode) || len(p.MemoItems) > 100 || !p.Profile.fromBackup().valid() {
			return ErrInvalid
		}
		for _, f := range fields {
			values := *f.values(&p)
			if values == nil {
				return ErrInvalid
			}
			for key, v := range values {
				if !f.valid(key, v) {
					return ErrInvalid
				}
			}
		}
	}
	seen := map[string]bool{}
	for _, p := range b.Pins {
		if !p.Valid() || seen[p.ID] {
			return ErrInvalid
		}
		seen[p.ID] = true
	}
	return nil
}

func (s *Store) Import(ctx context.Context, b Backup) error {
	uid := UserID(ctx)
	if err := b.validate(); err != nil {
		return err
	}
	return s.transaction(ctx, func(tx *sql.Tx) error { return importTx(tx, uid, b) })
}

func importTx(tx *sql.Tx, uid string, b Backup) error {
	// Older v1 backups lack settings. Keep existing preferences in that case.
	if b.Settings != nil {
		if err := writeSettings(tx, uid, *b.Settings); err != nil {
			return err
		}
	}
	for _, f := range fields {
		if _, err := tx.Exec("DELETE FROM "+f.table+" WHERE user_id=?", uid); err != nil {
			return err
		}
		for mode, p := range b.Modes {
			for key, v := range *f.values(&p) {
				if err := f.upsert(tx, uid, mode, key, v); err != nil {
					return err
				}
			}
		}
	}
	for mode, p := range b.Modes {
		if err := writeProfile(tx, uid, mode, p.Profile.fromBackup()); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(memoSQL, uid, b.Memo, time.Now().Unix()); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM custom_map_pins WHERE user_id=?", uid); err != nil {
		return err
	}
	for _, p := range b.Pins {
		// IDs are globally unique. A copied pin must never replace its source.
		var occupied bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM custom_map_pins WHERE id=?)", p.ID).Scan(&occupied); err != nil {
			return err
		}
		if occupied {
			p.ID = rand.Text()
		}
		if err := insertPin(tx, uid, p); err != nil {
			return err
		}
	}
	return nil
}

func (f field) read(tx *sql.Tx, uid string, mode string) (map[string]int, error) {
	rows, err := tx.Query("SELECT "+f.key+","+f.column+" FROM "+f.table+" WHERE user_id=? AND mode=?", uid, mode)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	values := map[string]int{}
	for rows.Next() {
		var k string
		var v int
		if err = rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		values[k] = v
	}
	return values, rows.Err()
}
