// Package mapdata loads the offline map definitions shared by the domain and
// persistence layers. It has no dependency on the public catalog or SQLite.
package mapdata

import (
	"fmt"
	"io/fs"
	"slices"
	"strings"

	"tarkov-toolbox/internal/assets"
)

type MapAttribution struct {
	Author      string `json:"author"`
	Translator  string `json:"translator,omitempty"`
	SourceURL   string `json:"sourceUrl"`
	License     string `json:"license"`
	LicenseURL  string `json:"licenseUrl"`
	Uploader    string `json:"uploader,omitempty"`
	LicenseNote string `json:"licenseNote,omitempty"`
}

type FocusBounds struct {
	MinU float64 `json:"minU"`
	MinV float64 `json:"minV"`
	MaxU float64 `json:"maxU"`
	MaxV float64 `json:"maxV"`
}

type MapLayer struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	Image       string       `json:"image,omitempty"`
	Overlay     string       `json:"overlay,omitempty"`
	Extents     []Extent     `json:"extents,omitempty"`
	Kind        string       `json:"kind,omitempty"`
	Language    string       `json:"language,omitempty"`
	Version     string       `json:"version,omitempty"`
	Note        string       `json:"note,omitempty"`
	SourceURL   string       `json:"sourceUrl,omitempty"`
	Width       int          `json:"width,omitempty"`
	Height      int          `json:"height,omitempty"`
	FocusBounds *FocusBounds `json:"focusBounds,omitempty"`
	Coverage    float64      `json:"coverage,omitempty"`
}

type MapStyle struct {
	Kind              string          `json:"kind"`
	StyleName         string          `json:"styleName,omitempty"`
	Subtitle          string          `json:"subtitle,omitempty"`
	Image             string          `json:"image"`
	SurfaceName       string          `json:"surfaceName"`
	DefaultLayerID    string          `json:"defaultLayerId"`
	SupportsMarkers   bool            `json:"supportsMarkers"`
	SupportsLandmarks bool            `json:"supportsLandmarks"`
	SupportsPins      bool            `json:"supportsPins"`
	Attribution       *MapAttribution `json:"attribution,omitempty"`
	Layers            []MapLayer      `json:"layers"`
	satellite         *Satellite
}

type MapSpec struct {
	ID          string              `json:"id"`
	Name        string              `json:"name"`
	Subtitle    string              `json:"subtitle"`
	Duration    string              `json:"duration"`
	Players     string              `json:"players"`
	Note        string              `json:"note,omitempty"`
	Styles      map[string]MapStyle `json:"styles"`
	Calibration Calibration         `json:"-"`
}

type Index struct {
	Maps []*MapSpec
	byID map[string]*MapSpec
}

func (a *Index) Map(id string) *MapSpec { return a.byID[id] }

func (a *Index) Style(mapID, style string) (MapStyle, bool) {
	m := a.Map(mapID)
	if m == nil {
		return MapStyle{}, false
	}
	s, ok := m.Styles[style]
	return s, ok
}

func (a *Index) DefaultLayerID(mapID, style string) string {
	s, _ := a.Style(mapID, style)
	return s.DefaultLayerID
}

func (s MapStyle) hasLayer(id string) bool {
	return id != "" && (id == s.DefaultLayerID || slices.ContainsFunc(s.Layers, func(l MapLayer) bool { return l.ID == id }))
}

func (a *Index) HasStyleLayer(mapID, style, layerID string) bool {
	s, ok := a.Style(mapID, style)
	return ok && s.hasLayer(layerID)
}

func (a *Index) CanPin(mapID, style, layerID string) bool {
	s, ok := a.Style(mapID, style)
	return ok && s.SupportsPins && s.hasLayer(layerID)
}

type overlayInfo struct {
	FocusBounds *FocusBounds
	Coverage    float64
}

func (o overlayInfo) valid() bool {
	b := o.FocusBounds
	return b != nil && 0 <= b.MinU && b.MinU < b.MaxU && b.MaxU <= 1 &&
		0 <= b.MinV && b.MinV < b.MaxV && b.MaxV <= 1 && o.Coverage > 0 && o.Coverage <= 1
}

func Load() (*Index, error) {
	var catalog struct {
		Maps []struct {
			MapSpec
			Calibration
			Image string
		}
	}
	var floors struct {
		Maps []struct {
			ID string
			MapStyle
		}
	}
	var satellite struct {
		Maps []struct {
			ID string
			MapStyle
			Satellite
		}
	}
	var references struct {
		Maps []struct {
			MapID string
			MapStyle
		}
	}
	var bounds struct{ Layers map[string]overlayInfo }
	for name, doc := range map[string]any{
		"map-catalog": &catalog, "map-layers": &floors, "web-map-projections": &satellite,
		"map-3d": &references, "map-layer-bounds": &bounds,
	} {
		if err := assets.ReadData(name, doc); err != nil {
			return nil, err
		}
	}
	a := &Index{byID: make(map[string]*MapSpec)}
	for _, row := range catalog.Maps {
		m := &row.MapSpec
		if m.ID == "" || a.Map(m.ID) != nil {
			return nil, fmt.Errorf("invalid or duplicate map %q", m.ID)
		}
		m.Calibration = row.Calibration
		m.Styles = map[string]MapStyle{"2d": {Image: row.Image}}
		a.Maps = append(a.Maps, m)
		a.byID[m.ID] = m
	}
	for _, row := range floors.Maps {
		m := a.Map(row.ID)
		if m == nil {
			return nil, fmt.Errorf("unknown map %q in map-layers", row.ID)
		}
		row.Image = m.Styles["2d"].Image
		m.Styles["2d"] = row.MapStyle
	}
	for _, row := range satellite.Maps {
		row.satellite = &row.Satellite
		if err := a.addStyle(row.ID, "satellite", row.MapStyle); err != nil {
			return nil, err
		}
	}
	for _, row := range references.Maps {
		if err := a.addStyle(row.MapID, "3d", row.MapStyle); err != nil {
			return nil, err
		}
	}
	for _, m := range a.Maps {
		if _, ok := m.Styles["3d"]; !ok {
			return nil, fmt.Errorf("%s: missing reference map", m.ID)
		}
		for key, s := range m.Styles {
			if err := s.prepare(key, bounds.Layers); err != nil {
				return nil, fmt.Errorf("%s/%s: %w", m.ID, key, err)
			}
			m.Styles[key] = s
		}
	}
	if len(bounds.Layers) != 0 {
		return nil, fmt.Errorf("map-layer-bounds: %d unused overlays", len(bounds.Layers))
	}
	return a, nil
}

func (a *Index) addStyle(id, key string, s MapStyle) error {
	m := a.Map(id)
	if m == nil {
		return fmt.Errorf("unknown map %q for %s", id, key)
	}
	if _, ok := m.Styles[key]; ok {
		return fmt.Errorf("duplicate style %s/%s", id, key)
	}
	m.Styles[key] = s
	return nil
}

func (s *MapStyle) prepare(key string, overlays map[string]overlayInfo) error {
	s.SupportsPins = true
	s.SupportsMarkers = key != "3d"
	s.SupportsLandmarks = key != "3d"
	if key == "3d" {
		if s.Kind != "3d" && s.Kind != "annotated" && s.Kind != "isometric" {
			return fmt.Errorf("unexpected reference kind %q", s.Kind)
		}
		i := slices.IndexFunc(s.Layers, func(l MapLayer) bool { return l.ID == s.DefaultLayerID })
		if i < 0 {
			return fmt.Errorf("invalid reference default %q", s.DefaultLayerID)
		}
		s.Image, s.SurfaceName = s.Layers[i].Image, s.Layers[i].Name
	} else {
		s.Kind, s.DefaultLayerID = key, "surface"
		if s.SurfaceName == "" {
			s.SurfaceName = "地面"
		}
		if s.Layers == nil {
			s.Layers = []MapLayer{}
		}
		if err := checkImage(s.Image); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	for i := range s.Layers {
		l := &s.Layers[i]
		if l.ID == "" || l.ID == "surface" || seen[l.ID] {
			return fmt.Errorf("invalid or duplicate layer %q", l.ID)
		}
		seen[l.ID] = true
		if err := checkImage(l.Image); err != nil {
			return err
		}
		if key == "3d" {
			continue
		}
		info := overlays[l.Image]
		if !info.valid() || len(l.Extents) == 0 {
			return fmt.Errorf("missing or invalid layer geometry for %s", l.Image)
		}
		// Legacy clients use image for overlays. New clients can identify
		// transparent floors by overlay and standalone views by image alone.
		l.Overlay = l.Image
		l.FocusBounds, l.Coverage = info.FocusBounds, info.Coverage
		delete(overlays, l.Image)
	}
	return nil
}

func checkImage(name string) error {
	if !fs.ValidPath(name) || strings.Contains(name, "\\") {
		return fmt.Errorf("invalid map path %q", name)
	}
	info, err := fs.Stat(assets.FS, "maps/"+name)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() == 0 {
		return fmt.Errorf("invalid map image %q", name)
	}
	return nil
}
