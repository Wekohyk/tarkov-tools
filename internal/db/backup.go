package db

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

func readProgress(tx *sql.Tx, mode string) (Progress, error) {
	var p Progress
	for _, f := range fields {
		values, err := f.read(tx, mode)
		if err != nil {
			return p, err
		}
		*f.values(&p) = values
	}
	var err error
	p.Profile, err = readProfile(tx, mode)
	return p, err
}

func readShared(tx *sql.Tx) (Shared, error) {
	s := Shared{Pins: []Pin{}}
	settings, err := readSettings(tx)
	if err != nil {
		return s, err
	}
	settings.applyMapDefaults()
	s.Settings = &settings
	err = tx.QueryRow("SELECT content FROM memo_text WHERE id=1").Scan(&s.Memo)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return s, err
	}
	rows, err := tx.Query("SELECT id,map_id,layer_id,map_style,u,v,label,note,color,created_at FROM custom_map_pins ORDER BY created_at,id")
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
	var st State
	if mode != "" && !ValidMode(mode) {
		return st, ErrInvalid
	}
	err := s.transaction(ctx, func(tx *sql.Tx) error {
		var err error
		if st.Shared, err = readShared(tx); err != nil {
			return err
		}
		if mode == "" {
			mode = st.Settings.Mode
			if mode == "" {
				mode = "regular"
			}
		}
		st.Progress, err = readProgress(tx, mode)
		return err
	})
	return st, err
}

func (s *Store) Export(ctx context.Context) (Backup, error) {
	b := Backup{Version: 1, Modes: map[string]Progress{}}
	err := s.transaction(ctx, func(tx *sql.Tx) error {
		var err error
		for _, m := range Modes {
			if b.Modes[m], err = readProgress(tx, m); err != nil {
				return err
			}
		}
		b.Shared, err = readShared(tx)
		return err
	})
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
	if err := b.validate(); err != nil {
		return err
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		// Older v1 backups lack settings. Keep existing preferences in that case.
		if b.Settings != nil {
			if err := writeSettings(tx, *b.Settings); err != nil {
				return err
			}
		}
		for _, f := range fields {
			if _, err := tx.Exec("DELETE FROM " + f.table); err != nil {
				return err
			}
			for mode, p := range b.Modes {
				for key, v := range *f.values(&p) {
					if err := f.upsert(tx, mode, key, v); err != nil {
						return err
					}
				}
			}
		}
		for mode, p := range b.Modes {
			if err := writeProfile(tx, mode, p.Profile.fromBackup()); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(memoSQL, b.Memo, time.Now().Unix()); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM custom_map_pins"); err != nil {
			return err
		}
		for _, p := range b.Pins {
			if err := insertPin(tx, p); err != nil {
				return err
			}
		}
		return nil
	})
}

func (f field) read(tx *sql.Tx, mode string) (map[string]int, error) {
	rows, err := tx.Query("SELECT "+f.key+","+f.column+" FROM "+f.table+" WHERE mode=?", mode)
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
