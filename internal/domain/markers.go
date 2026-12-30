package domain

import (
	"fmt"
	"maps"
	"slices"
	"strings"

	td "tarkov-toolbox/internal/tarkovdev"
)

type Marker struct {
	Type    string  `json:"type"`
	Label   string  `json:"label"`
	English string  `json:"english,omitempty"`
	Detail  string  `json:"detail"`
	Faction string  `json:"faction,omitempty"`
	TaskID  string  `json:"taskId,omitempty"`
	U       float64 `json:"u"`
	V       float64 `json:"v"`
}

func (c *Catalog) buildMarkers(d *td.Data, atlas *Atlas, names map[string]Identity) {
	seen := map[string]bool{}
	appendPoint := func(id string, pos td.Position, m Marker) {
		spec := atlas.Map(id)
		if spec == nil || pos.X == nil || pos.Z == nil || m.Label == "" {
			return
		}
		x, z := *pos.X, *pos.Z
		height := ""
		if pos.Y != nil {
			height = fmt.Sprintf("%.4f", *pos.Y)
		}
		key := fmt.Sprintf("%s|%s|%s|%s|%s|%s|%.4f|%.4f|%s", id, m.Type, m.Label, m.Detail, m.Faction, m.TaskID, x, z, height)
		if seen[key] {
			return
		}
		seen[key] = true
		surface := id == "customs" && m.Type == "extract" && (m.Label == "ZB-013" || m.Label == "ZB-1013" || m.Label == "ZB-1011" || strings.Contains(m.Label, "ZB-1012"))
		for style, base := range spec.Styles {
			if !base.SupportsMarkers {
				continue
			}
			var ok bool
			m.U, m.V, ok = base.Project(spec.Calibration, x, z)
			if !ok {
				continue
			}
			for _, floor := range visibleLayers(base.Layers, x, z, pos.Y, surface) {
				group := mapGroup(id, style, floor)
				c.Markers[group] = append(c.Markers[group], m)
			}
		}
	}
	for _, key := range slices.Sorted(maps.Keys(d.Maps.Maps)) {
		raw := d.Maps.Maps[key]
		id := names[key].ID
		for _, set := range []struct {
			kind   string
			points []td.Point
		}{
			{"extract", raw.Extracts}, {"transit", raw.Transits}, {"lock", raw.Locks}, {"switch", raw.Switches},
		} {
			for _, point := range set.points {
				// Optional variants with no faction often repeat the base map's points.
				if raw.NormalizedName != "" && raw.NormalizedName != id && point.Faction == "" && set.kind != "lock" {
					continue
				}
				m := Marker{Type: set.kind, Faction: point.Faction}
				m.Label, m.English = d.MapText.Names(first(point.Name, point.Description), "")
				switch set.kind {
				case "extract", "switch":
					label := first(exitLabels[id+"|"+point.Name], m.Label)
					rule := atlas.rule(id, label, m.Faction)
					if rule.Conditions != "" {
						m.Detail = strings.Join([]string{rule.Availability, rule.UseLimit, rule.Conditions}, " · ")
						m.Faction = first(rule.FactionOverride, m.Faction)
					} else if set.kind == "extract" {
						m.Detail = "暂无独立条件资料，请以本局撤离列表为准。"
					} else {
						m.Detail = "开关 · " + point.SwitchType
					}
				case "transit":
					to := names[string(point.Map)]
					if m.Label == "" || m.Label == point.Description && strings.Contains(m.Label, "_DESC") {
						if to.Name != "" {
							m.Label = "前往" + to.Name
						}
					}
					m.Label = strings.TrimRight(m.Label, "?？")
					m.Detail = "地图间转移，请核对目的地和通行条件。"
				case "lock":
					if point.Key == "" {
						continue
					}
					item := c.Items[string(point.Key)]
					m.Label, m.English = first(item.Name, string(point.Key)), item.English
					m.Detail = first(map[string]string{"door": "房门", "container": "上锁容器", "trunk": "后备箱", "switch": "控制装置"}[point.LockType], "上锁点") + " · 需要对应钥匙"
					if point.NeedsPower {
						m.Detail += " · 需要供电"
					}
				}
				appendPoint(id, point.Position, m)
			}
		}
	}
	for _, key := range slices.Sorted(maps.Keys(d.Tasks.Tasks)) {
		raw := d.Tasks.Tasks[key]
		t := c.Tasks[first(raw.ID, key)]
		for i, o := range raw.Objectives {
			for _, zone := range o.Zones {
				id := names[string(zone.Map)].ID
				if id == "" {
					id = names[string(raw.Map)].ID
				}
				if id == "" && len(o.Maps) == 1 {
					id = names[string(o.Maps[0])].ID
				}
				appendPoint(id, zone.Position, Marker{Type: "task", Label: t.Name, English: t.English, Detail: t.Objectives[i].Description, TaskID: t.ID})
			}
		}
	}
}
