package app

import (
	"crypto/rand"
	"net/http"
	"strings"
	"time"

	"tarkov-toolbox/internal/db"
)

func (s *Server) profile(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	var p db.PlayerProfile
	if mode != "" && decode(w, r, &p, 32<<10) {
		saved(w, s.store.SaveProfile(r.Context(), mode, p))
	}
}

func (s *Server) set(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	if mode == "" {
		return
	}
	var input struct {
		Value     *int `json:"value"`
		Auto      bool `json:"auto"`
		FailMutex bool `json:"failMutex"`
	}
	if !decode(w, r, &input, 4096) {
		return
	}
	if input.Value == nil {
		problem(w, 400, "缺少数值")
		return
	}
	kind, id := r.PathValue("kind"), r.PathValue("id")
	changes := map[string]int{id: *input.Value}
	switch kind {
	case "tasks":
		if input.Auto || input.FailMutex {
			c := s.get(w, r, mode, false)
			if c == nil || !hasSource(w, c, "tasks") {
				return
			}
			if _, ok := c.Tasks[id]; !ok {
				problem(w, 400, "未找到任务")
				return
			}
			saved(w, s.store.UpdateTasks(r.Context(), mode, func(current map[string]int) map[string]int {
				return c.StatusChanges(id, *input.Value, input.Auto, input.FailMutex, current)
			}))
			return
		}
	case "inventory", "levels", "done":
	default:
		problem(w, 404, "未找到资源")
		return
	}
	saved(w, s.store.Set(r.Context(), mode, kind, changes))
}

func (s *Server) memo(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Content *string `json:"content"`
	}
	if !decode(w, r, &p, 32<<10) {
		return
	}
	if p.Content == nil {
		problem(w, 400, "缺少备忘内容")
		return
	}
	saved(w, s.store.SaveMemo(r.Context(), *p.Content))
}

func (s *Server) memoItem(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	if mode == "" {
		return
	}
	var p struct {
		Count *int `json:"count"`
	}
	if !decode(w, r, &p, 1024) {
		return
	}
	if p.Count == nil {
		problem(w, 400, "缺少数量")
		return
	}
	saved(w, s.store.MemoItem(r.Context(), mode, r.PathValue("id"), *p.Count, r.Method == http.MethodPost))
}

func (s *Server) pin(w http.ResponseWriter, r *http.Request) {
	var p db.Pin
	p.U, p.V = -1, -1
	if !decode(w, r, &p, 16<<10) {
		return
	}
	if !s.atlas.CanPin(p.MapID, p.MapStyle, p.LayerID) {
		problem(w, 400, "所选地图或楼层不可用")
		return
	}
	p.ID = rand.Text()
	p.CreatedAt = time.Now().UnixMilli()
	p.Label = strings.TrimSpace(p.Label)
	if result(w, s.store.AddPin(r.Context(), p)) {
		respond(w, p)
	}
}

func (s *Server) editPin(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Label string  `json:"label"`
		Note  *string `json:"note"`
		Color string  `json:"color"`
	}
	if !decode(w, r, &input, 16<<10) {
		return
	}
	if input.Note == nil {
		problem(w, 400, "缺少标记备注")
		return
	}
	found, err := s.store.EditPin(r.Context(), r.PathValue("id"), strings.TrimSpace(input.Label), *input.Note, input.Color)
	if !result(w, err) {
		return
	}
	if !found {
		problem(w, 404, "地图标记已不存在")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deletePin(w http.ResponseWriter, r *http.Request) {
	saved(w, s.store.DeletePin(r.Context(), r.PathValue("id")))
}

func (s *Server) export(w http.ResponseWriter, r *http.Request) {
	b, err := s.store.Export(r.Context())
	if !result(w, err) {
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="tarkov-toolbox.json"`)
	respond(w, b)
}

func (s *Server) restore(w http.ResponseWriter, r *http.Request) {
	// An empty note and coordinates exactly on an edge are legitimate.
	// Refuse absent or null fields before opening a replacement transaction.
	var input struct {
		Version  int                    `json:"version"`
		Modes    map[string]db.Progress `json:"modes"`
		Memo     *string                `json:"memo"`
		Settings *settingsInput         `json:"settings"`
		Pins     []struct {
			db.Pin
			U *float64 `json:"u"`
			V *float64 `json:"v"`
		} `json:"pins"`
	}
	if !decode(w, r, &input, 16<<20) {
		return
	}
	if input.Memo == nil || input.Pins == nil {
		problem(w, 400, "备份缺少备忘或标记数据")
		return
	}
	b := db.Backup{Version: input.Version, Modes: input.Modes, Shared: db.Shared{Memo: *input.Memo, Pins: []db.Pin{}}}
	if input.Settings != nil {
		settings, err := s.settingsFrom(*input.Settings)
		if !result(w, err) {
			return
		}
		b.Settings = &settings
	}
	for _, p := range input.Pins {
		if p.U == nil || p.V == nil || !s.atlas.CanPin(p.MapID, p.MapStyle, p.LayerID) {
			problem(w, 400, "备份包含无效的地图标记")
			return
		}
		p.Pin.U, p.Pin.V = *p.U, *p.V
		b.Pins = append(b.Pins, p.Pin)
	}
	saved(w, s.store.Import(r.Context(), b))
}
