package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
)

// Settings is shared across modes. Each write contains only the changed
// fields, so a pan on one device cannot overwrite another device's filters.
type Settings struct {
	Mode        string             `json:"mode,omitempty"`
	MapID       string             `json:"mapId,omitempty"`
	PanelHidden *bool              `json:"panelHidden,omitempty"`
	Maps        map[string]MapView `json:"maps,omitempty"`
}

type MapView = MapPref

type MapPref struct {
	Style         string          `json:"style,omitempty"`
	LayerID       string          `json:"layerId,omitempty"`
	Visible       map[string]bool `json:"visible,omitempty"`
	Viewport      *Viewport       `json:"viewport,omitempty"`
	TaskID        *string         `json:"taskId,omitempty"`
	ShowLandmarks *bool           `json:"showLandmarks,omitempty"`
	EnhanceMap    *bool           `json:"enhanceMap,omitempty"`
}

// Offsets are fractions of the scaled image size, independent of screen size.
type Viewport struct {
	Scale   float64 `json:"scale"`
	OffsetX float64 `json:"offsetX"`
	OffsetY float64 `json:"offsetY"`
}

func (v MapPref) valid() bool {
	if p := v.Viewport; p != nil {
		if !(p.Scale >= .65 && p.Scale <= 12 && p.OffsetX >= -.5 && p.OffsetX <= .5 && p.OffsetY >= -.5 && p.OffsetY <= .5) {
			return false
		}
	}
	if v.TaskID != nil && *v.TaskID != "" && !validID.MatchString(*v.TaskID) {
		return false
	}
	for key := range v.Visible {
		switch key {
		case "extract", "transit", "lock", "switch", "task", "pin":
		default:
			return false
		}
	}
	return v.Style != "" || v.Viewport != nil || v.TaskID != nil || len(v.Visible) > 0 || v.ShowLandmarks != nil || v.EnhanceMap != nil
}

func (p Settings) valid() bool {
	atlas, err := mapAtlas()
	if err != nil || p.Mode != "" && !ValidMode(p.Mode) || p.MapID != "" && atlas.Map(p.MapID) == nil || len(p.Maps) > len(atlas.Maps) {
		return false
	}
	for id, view := range p.Maps {
		if atlas.Map(id) == nil || !view.valid() {
			return false
		}
		// A style and layer are one selection, including reference views.
		if (view.Style != "" || view.LayerID != "") && !atlas.HasStyleLayer(id, view.Style, view.LayerID) {
			return false
		}
	}
	return true
}

// Apply defaults only to complete views returned to callers. Applying them
// while decoding a sparse update would undo an explicit false or true.
func (p *Settings) applyMapDefaults() {
	for id, view := range p.Maps {
		if view.ShowLandmarks == nil {
			view.ShowLandmarks = new(true)
		}
		if view.EnhanceMap == nil {
			view.EnhanceMap = new(false)
		}
		p.Maps[id] = view
	}
}

func (p *Settings) merge(changes Settings) {
	if changes.Mode != "" {
		p.Mode = changes.Mode
	}
	if changes.MapID != "" {
		p.MapID = changes.MapID
	}
	if changes.PanelHidden != nil {
		p.PanelHidden = changes.PanelHidden
	}
	if len(changes.Maps) > 0 && p.Maps == nil {
		p.Maps = make(map[string]MapView)
	}
	for id, update := range changes.Maps {
		view := p.Maps[id]
		if update.Style != "" {
			view.Style, view.LayerID = update.Style, update.LayerID
		}
		if update.Viewport != nil {
			view.Viewport = update.Viewport
		}
		if update.TaskID != nil {
			view.TaskID = update.TaskID
		}
		if update.ShowLandmarks != nil {
			view.ShowLandmarks = update.ShowLandmarks
		}
		if update.EnhanceMap != nil {
			view.EnhanceMap = update.EnhanceMap
		}
		if len(update.Visible) > 0 {
			if view.Visible == nil {
				view.Visible = make(map[string]bool)
			}
			maps.Copy(view.Visible, update.Visible)
		}
		p.Maps[id] = view
	}
}

func readSettings(tx *sql.Tx) (Settings, error) {
	var p Settings
	var raw string
	err := tx.QueryRow("SELECT value FROM settings WHERE key='map_preferences'").Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	err = json.Unmarshal([]byte(raw), &p)
	return p, err
}

func writeSettings(tx *sql.Tx, p Settings) error {
	if !p.valid() {
		return ErrInvalid
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO settings(key,value) VALUES('map_preferences',?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(raw))
	return err
}

// InitializeSettings migrates the pre-SQLite browser preferences exactly once.
func (s *Store) InitializeSettings(ctx context.Context, p Settings) error {
	if !p.valid() || (p.Mode == "" && p.MapID == "") || p.PanelHidden != nil || len(p.Maps) != 0 {
		return ErrInvalid
	}
	if p.Mode == "" {
		p.Mode = "regular"
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = s.conn.ExecContext(ctx, `INSERT INTO settings(key,value) VALUES('map_preferences',?)
		ON CONFLICT(key) DO NOTHING`, string(raw))
	return err
}

func (s *Store) UpdateSettings(ctx context.Context, changes Settings) error {
	if !changes.valid() || (changes.Mode == "" && changes.MapID == "" && changes.PanelHidden == nil && len(changes.Maps) == 0) {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		current, err := readSettings(tx)
		if err != nil {
			return err
		}
		current.merge(changes)
		if current.Mode == "" {
			current.Mode = "regular"
		}
		return writeSettings(tx, current)
	})
}
