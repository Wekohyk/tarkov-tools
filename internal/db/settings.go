package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"strings"
)

// Settings is shared across modes. Each write contains only the changed
// fields, so a pan on one device cannot overwrite another device's filters.
type Settings struct {
	LastPage              string         `json:"lastPage,omitempty"`
	LastHash              string         `json:"lastHash,omitempty"`
	CompletePrerequisites *bool          `json:"completePrerequisites,omitempty"`
	LastActivity          *LastActivity  `json:"lastActivity,omitempty"`
	RecentRecords         []RecentRecord `json:"recentRecords,omitzero"`

	Mode        string             `json:"mode,omitempty"`
	MapID       string             `json:"mapId,omitempty"`
	PanelHidden *bool              `json:"panelHidden,omitempty"`
	Maps        map[string]MapView `json:"maps,omitempty"`
}

type LastActivity struct {
	Page     string `json:"page,omitempty"`
	Hash     string `json:"hash,omitempty"`
	MapID    string `json:"mapId,omitempty"`
	TaskID   string `json:"taskId,omitempty"`
	TaskName string `json:"taskName,omitempty"`
	Mode     string `json:"mode,omitempty"`
	At       int64  `json:"at"`
	Device   string `json:"device,omitempty"`
}
type RecentRecord struct {
	Kind     string `json:"kind"`
	ID       string `json:"id"`
	Label    string `json:"label"`
	Sublabel string `json:"sublabel,omitempty"`
	Hash     string `json:"hash"`
	Mode     string `json:"mode,omitempty"`
	At       int64  `json:"at"`
	Device   string `json:"device,omitempty"`
}

func validPage(page string) bool {
	switch page {
	case "maps", "market", "tasks", "checklist", "hideout", "cultist", "memo", "settings":
		return true
	}
	return false
}

func validHash(h string) bool { return strings.HasPrefix(h, "#") && validText(h, 300) }

func validActivity(at int64, mode, device string) bool {
	return at > 0 && at <= 9007199254740991 && (mode == "" || ValidMode(mode)) && validText(device, 80)
}

func (p Settings) hasActivity() bool {
	return p.LastPage != "" || p.LastHash != "" || p.CompletePrerequisites != nil || p.LastActivity != nil || p.RecentRecords != nil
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
	if p.LastPage != "" && !validPage(p.LastPage) || p.LastHash != "" && !validHash(p.LastHash) || len(p.RecentRecords) > 20 {
		return false
	}
	if v := p.LastActivity; v != nil {
		if !validActivity(v.At, v.Mode, v.Device) || v.Page != "" && !validPage(v.Page) || v.Hash != "" && !validHash(v.Hash) || v.MapID != "" && atlas.Map(v.MapID) == nil || v.TaskID != "" && !validID.MatchString(v.TaskID) || !validText(v.TaskName, 120) {
			return false
		}
	}
	for _, r := range p.RecentRecords {
		switch r.Kind {
		case "page", "map", "task", "item":
		default:
			return false
		}
		if !validActivity(r.At, r.Mode, r.Device) || !validHash(r.Hash) || !validText(r.ID, 300) || strings.TrimSpace(r.ID) == "" || !validText(r.Label, 120) || strings.TrimSpace(r.Label) == "" || !validText(r.Sublabel, 120) {
			return false
		}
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
	if changes.LastPage != "" {
		p.LastPage = changes.LastPage
	}
	if changes.LastHash != "" {
		p.LastHash = changes.LastHash
	}
	if changes.CompletePrerequisites != nil {
		p.CompletePrerequisites = changes.CompletePrerequisites
	}
	if changes.LastActivity != nil {
		p.LastActivity = changes.LastActivity
	}
	if changes.RecentRecords != nil {
		p.RecentRecords = changes.RecentRecords
	}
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

func readSettings(tx *sql.Tx, uid string) (Settings, error) {
	var p Settings
	var raw string
	err := tx.QueryRow("SELECT value FROM settings WHERE user_id=? AND key='map_preferences'", uid).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	err = json.Unmarshal([]byte(raw), &p)
	return p, err
}

func writeSettings(tx *sql.Tx, uid string, p Settings) error {
	if !p.valid() {
		return ErrInvalid
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO settings(user_id,key,value) VALUES(?,'map_preferences',?)
		ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value`, uid, string(raw))
	return err
}

// InitializeSettings migrates the pre-SQLite browser preferences exactly once.
func (s *Store) InitializeSettings(ctx context.Context, p Settings) error {
	uid := UserID(ctx)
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
	_, err = s.conn.ExecContext(ctx, `INSERT INTO settings(user_id,key,value) VALUES(?,'map_preferences',?)
		ON CONFLICT(user_id,key) DO NOTHING`, uid, string(raw))
	return err
}

func (s *Store) UpdateSettings(ctx context.Context, changes Settings) error {
	uid := UserID(ctx)
	if !changes.valid() || (changes.Mode == "" && changes.MapID == "" && changes.PanelHidden == nil && !changes.hasActivity() && len(changes.Maps) == 0) {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		current, err := readSettings(tx, uid)
		if err != nil {
			return err
		}
		current.merge(changes)
		if current.Mode == "" {
			current.Mode = "regular"
		}
		return writeSettings(tx, uid, current)
	})
}
