package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"tarkov-toolbox/internal/db"
)

// On navigation a browser can reject a keepalive fetch while it is still
// delivering it. The replacement includes those edits and must win even when
// the first request arrives last. Only retain recent page IDs in memory.
type settingsOrder struct {
	mu     sync.Mutex
	recent [128]struct {
		page     string
		revision uint64
	}
	next int
}

var pageID = regexp.MustCompile(`^[a-f0-9]{24}$`)

func (o *settingsOrder) apply(uid, header string, save func() error) error {
	if header == "" {
		return save()
	}
	page, number, _ := strings.Cut(header, ":")
	revision, err := strconv.ParseUint(number, 10, 64)
	if err != nil || revision == 0 || !pageID.MatchString(page) {
		return db.ErrInvalid
	}
	page = uid + ":" + page
	o.mu.Lock()
	defer o.mu.Unlock()
	index := -1
	for i, item := range o.recent {
		if item.page == page {
			if revision <= item.revision {
				return nil
			}
			index = i
			break
		}
	}
	if err := save(); err != nil {
		return err
	}
	if index < 0 {
		index = o.next
		o.next = (o.next + 1) % len(o.recent)
	}
	o.recent[index].page = page
	o.recent[index].revision = revision
	return nil
}

// The same contract is used for partial settings updates and backup imports.
// Keep zero offsets and explicit false values distinct from missing data.
type settingsInput struct {
	LastPage              string            `json:"lastPage,omitempty"`
	LastHash              string            `json:"lastHash,omitempty"`
	CompletePrerequisites *bool             `json:"completePrerequisites,omitempty"`
	LastActivity          *db.LastActivity  `json:"lastActivity,omitempty"`
	RecentRecords         []db.RecentRecord `json:"recentRecords,omitzero"`

	Mode        *string `json:"mode"`
	MapID       *string `json:"mapId"`
	PanelHidden *bool   `json:"panelHidden"`
	Maps        map[string]struct {
		Style         string           `json:"style"`
		LayerID       string           `json:"layerId"`
		Visible       map[string]*bool `json:"visible"`
		TaskID        *string          `json:"taskId"`
		ShowLandmarks *bool            `json:"showLandmarks"`
		EnhanceMap    *bool            `json:"enhanceMap"`
		Viewport      *struct {
			Scale   *float64 `json:"scale"`
			OffsetX *float64 `json:"offsetX"`
			OffsetY *float64 `json:"offsetY"`
		} `json:"viewport"`
	} `json:"maps"`
}

// JSON null and empty identifiers must not be mistaken for omitted fields.
func (i *settingsInput) UnmarshalJSON(data []byte) error {
	type input settingsInput
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode((*input)(i)); err != nil {
		return err
	}
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	for k, v := range raw {
		switch k {
		case "lastPage", "lastHash":
			if v == nil || v == "" {
				return db.ErrInvalid
			}
		case "completePrerequisites", "lastActivity", "recentRecords":
			if v == nil {
				return db.ErrInvalid
			}
		case "mode", "mapId", "panelHidden", "maps":
		default:
			return db.ErrInvalid
		}
	}
	check := func(obj any, allowed ...string) error {
		m, ok := obj.(map[string]any)
		if !ok {
			return db.ErrInvalid
		}
		for k, v := range m {
			if v == nil || !slices.Contains(allowed, k) {
				return db.ErrInvalid
			}
			switch k {
			case "page", "hash", "mapId", "taskId", "mode":
				if v == "" {
					return db.ErrInvalid
				}
			}
		}
		return nil
	}
	if i.LastActivity != nil {
		if err := check(raw["lastActivity"], "page", "hash", "mapId", "taskId", "taskName", "mode", "at", "device"); err != nil {
			return err
		}
	}
	records, _ := raw["recentRecords"].([]any)
	for _, r := range records {
		if err := check(r, "kind", "id", "label", "sublabel", "hash", "mode", "at", "device"); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) settingsFrom(input settingsInput) (db.Settings, error) {
	p := db.Settings{PanelHidden: input.PanelHidden, LastPage: input.LastPage, LastHash: input.LastHash, CompletePrerequisites: input.CompletePrerequisites, LastActivity: input.LastActivity, RecentRecords: input.RecentRecords}
	if input.Mode != nil {
		if !db.ValidMode(*input.Mode) {
			return p, db.ErrInvalid
		}
		p.Mode = *input.Mode
	}
	if input.MapID != nil {
		if s.atlas.Map(*input.MapID) == nil {
			return p, db.ErrInvalid
		}
		p.MapID = *input.MapID
	}
	if len(input.Maps) > 0 {
		p.Maps = make(map[string]db.MapView, len(input.Maps))
	}
	for id, v := range input.Maps {
		if s.atlas.Map(id) == nil {
			return p, db.ErrInvalid
		}
		if (v.Style != "" || v.LayerID != "") && !s.atlas.HasStyleLayer(id, v.Style, v.LayerID) {
			return p, db.ErrInvalid
		}
		view := db.MapView{Style: v.Style, LayerID: v.LayerID, TaskID: v.TaskID,
			ShowLandmarks: v.ShowLandmarks, EnhanceMap: v.EnhanceMap}
		if vp := v.Viewport; vp != nil {
			if vp.Scale == nil || vp.OffsetX == nil || vp.OffsetY == nil {
				return p, db.ErrInvalid
			}
			view.Viewport = &db.Viewport{Scale: *vp.Scale, OffsetX: *vp.OffsetX, OffsetY: *vp.OffsetY}
		}
		if len(v.Visible) > 0 {
			view.Visible = make(map[string]bool, len(v.Visible))
			for key, visible := range v.Visible {
				if visible == nil {
					return p, db.ErrInvalid
				}
				view.Visible[key] = *visible
			}
		}
		p.Maps[id] = view
	}
	return p, nil
}

func (s *Server) updateSettings(w http.ResponseWriter, r *http.Request) {
	var input settingsInput
	if !decode(w, r, &input, 32<<10) {
		return
	}
	changes, err := s.settingsFrom(input)
	if !result(w, err) {
		return
	}
	if r.URL.Query().Get("initial") == "1" {
		saved(w, s.store.InitializeSettings(r.Context(), changes))
		return
	}
	saved(w, s.settingsOrder.apply(db.UserID(r.Context()), r.Header.Get("X-Settings-Revision"), func() error {
		return s.store.UpdateSettings(r.Context(), changes)
	}))
}
