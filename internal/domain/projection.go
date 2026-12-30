package domain

import (
	"fmt"

	"tarkov-toolbox/internal/assets"
	"tarkov-toolbox/internal/mapdata"
)

type (
	Bounds      = mapdata.Bounds
	Calibration = mapdata.Calibration
	Extent      = mapdata.Extent
	Satellite   = mapdata.Satellite
)

func visibleLayers(layers []Layer, x, z float64, y *float64, alwaysSurface bool) []string {
	ids := []string{}
	for _, l := range layers {
		if l.Matches(x, z, y) {
			ids = append(ids, l.ID)
		}
	}
	if len(ids) == 0 || alwaysSurface {
		ids = append(ids, "surface")
	}
	return ids
}

type Landmark struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	EnName  string   `json:"enName"`
	Aliases []string `json:"aliases"`
	Tier    int      `json:"tier"`
	U       float64  `json:"u"`
	V       float64  `json:"v"`
}

type landmarkSource struct {
	Landmark
	MapID       string
	X, Y, Z     *float64
	Bottom, Top *float64
}

func (p landmarkSource) layers(style MapStyle) []string {
	// The source's representative y locates a label even when its visible
	// range is unbounded. A bounded range may span more than one floor.
	var ids []string
	surface := p.Tier == 1 || p.MapID == "icebreaker"
	matchedHeight := false
	for _, l := range style.Layers {
		atHeight := l.Matches(*p.X, *p.Z, p.Y)
		matchedHeight = matchedHeight || atHeight
		if atHeight || p.Bottom != nil && p.Top != nil && l.Intersects(*p.X, *p.Z, *p.Bottom, *p.Top) {
			ids = append(ids, l.ID)
		}
	}
	if surface || !matchedHeight {
		ids = append(ids, style.DefaultLayerID)
	}
	return ids
}

func (a *Atlas) loadLandmarks() error {
	var source struct{ Landmarks []landmarkSource }
	if err := assets.ReadData("map-landmarks", &source); err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, p := range source.Landmarks {
		spec := a.Map(p.MapID)
		if spec == nil || p.ID == "" || seen[p.ID] || p.Name == "" || p.EnName == "" || p.Tier < 1 || p.Tier > 3 ||
			p.X == nil || p.Y == nil || p.Z == nil || p.Bottom != nil && *p.Bottom > *p.Y || p.Top != nil && *p.Top < *p.Y {
			return fmt.Errorf("map-landmarks: invalid or duplicate landmark %q on %q", p.ID, p.MapID)
		}
		seen[p.ID] = true
		for key, style := range spec.Styles {
			if !style.SupportsLandmarks {
				continue
			}
			point := p.Landmark
			var ok bool
			point.U, point.V, ok = style.Project(spec.Calibration, *p.X, *p.Z)
			if !ok {
				return fmt.Errorf("map-landmarks: %s is outside %s/%s", p.ID, p.MapID, key)
			}
			for _, layer := range p.layers(style) {
				group := mapGroup(p.MapID, key, layer)
				a.Landmarks[group] = append(a.Landmarks[group], point)
			}
		}
	}
	return nil
}

func (a *Atlas) HasLayer(id, style, layer string) bool {
	return a.HasStyleLayer(id, style, layer)
}
