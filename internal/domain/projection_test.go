package domain

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"io/fs"
	"math"
	"path"
	"slices"
	"strings"
	"testing"

	"tarkov-toolbox/internal/assets"
)

func closeTo(a, b float64) bool { return math.Abs(a-b) < 1e-8 }

func TestProjection(t *testing.T) {
	c := Calibration{Bounds: Bounds{{100, -100}, {0, 100}}}
	for _, tc := range []struct {
		x, z, u, v float64
		ok         bool
	}{
		{25, -50, .75, .25, true}, {108, -116, 0, 0, true}, {-8, 116, 1, 1, true},
		{108.01, -116, 0, 0, false}, {-8, 116.1, 0, 0, false}, {math.NaN(), 0, 0, 0, false},
	} {
		u, v, ok := c.Project(tc.x, tc.z)
		if ok != tc.ok || !closeTo(u, tc.u) || !closeTo(v, tc.v) {
			t.Errorf("project %+v = %f %f %v", tc, u, v, ok)
		}
	}
	if _, _, ok := (Calibration{}).Project(1, 2); ok {
		t.Fatal("empty extent accepted")
	}
	atlas, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string][2]float64{"the-lab": {.2, .3}, "the-labyrinth": {.2, .3}, "factory": {.8, .3}, "customs": {.3, .2}} {
		c := atlas.Map(id).Calibration
		a, b := c.Bounds[0], c.Bounds[1]
		u, v, ok := c.Project(a[0]+.3*(b[0]-a[0]), a[1]+.2*(b[1]-a[1]))
		if !ok || !closeTo(u, want[0]) || !closeTo(v, want[1]) {
			t.Fatalf("%s = %f %f", id, u, v)
		}
	}
	s := Satellite{Zoom: 2, CoordinateRotation: 90, Transform: [4]float64{2, 40, 3, 70}}
	s.Crop.X, s.Crop.Y, s.Crop.Width, s.Crop.Height = 40, 20, 200, 400
	if u, v, ok := s.Project(5, 10); !ok || !closeTo(u, .2) || !closeTo(v, .5) {
		t.Fatalf("satellite: %f %f", u, v)
	}
	if _, _, ok := (Satellite{}).Project(0, 1); ok {
		t.Fatal("empty crop accepted")
	}
}

func TestLayerVisibility(t *testing.T) {
	layers := []Layer{{ID: "room", Extents: []Extent{{Height: [2]float64{20, 10}, Bounds: []Bounds{{{5, 3}, {1, -3}}}}}}, {ID: "loft", Extents: []Extent{{Height: [2]float64{20, 35}}}}}
	low, high := 10., 20.
	for _, tc := range []struct {
		x, z    float64
		y       *float64
		surface bool
		want    []string
	}{
		{5, 3, &low, false, []string{"room"}}, {5, 3, &high, false, []string{"room", "loft"}},
		{4, -3, &low, true, []string{"room", "surface"}}, {6, -3, &low, false, []string{"surface"}},
		{3, 0, nil, false, []string{"surface"}}, {200, 1, &high, false, []string{"loft"}},
	} {
		if got := visibleLayers(layers, tc.x, tc.z, tc.y, tc.surface); !slices.Equal(got, tc.want) {
			t.Errorf("layers %v, want %v", got, tc.want)
		}
	}
}

func TestEmbeddedAtlas(t *testing.T) {
	a, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	defaults := map[string]string{
		"customs": "3d-en", "streets-of-tarkov": "3d-en", "lighthouse": "3d-en", "interchange": "3d-en", "ground-zero": "3d-en",
		"shoreline": "3d-zh", "woods": "3d-zh", "reserve": "3d-zh", "the-lab": "3d-zh",
		"factory": "annotated-en", "terminal": "annotated-en", "the-labyrinth": "annotated-en", "icebreaker": "annotated-en",
	}
	var manifest struct {
		Layers map[string]struct {
			FocusBounds FocusBounds
			Coverage    float64
		}
	}
	readManifest(t, "map-layer-bounds", &manifest)
	images := map[string]bool{}
	var references, overlays, satellites int
	for _, m := range a.Maps {
		if !a.HasStyleLayer(m.ID, "2d", "surface") || a.HasStyleLayer(m.ID, "3d", "surface") || a.DefaultLayerID(m.ID, "3d") != defaults[m.ID] {
			t.Fatalf("%s: invalid style defaults", m.ID)
		}
		for key, s := range m.Styles {
			images[s.Image] = true
			if !s.SupportsPins || !a.CanPin(m.ID, key, s.DefaultLayerID) {
				t.Fatalf("cannot pin on %s/%s", m.ID, key)
			}
			if key == "3d" {
				wantKind := "3d"
				if m.ID == "the-lab" {
					wantKind = "isometric"
				} else if defaults[m.ID] == "annotated-en" {
					wantKind = "annotated"
				}
				if s.SupportsMarkers || s.SupportsLandmarks || s.Kind != wantKind || s.Subtitle == "" || s.StyleName == "" || s.Attribution == nil ||
					s.Attribution.Author == "" || s.Attribution.SourceURL == "" || s.Attribution.License == "" || s.Attribution.LicenseURL == "" ||
					!slices.ContainsFunc(s.Layers, func(l MapLayer) bool { return l.ID == s.DefaultLayerID && l.Image == s.Image }) {
					t.Fatalf("%s: bad reference metadata: %+v", m.ID, s)
				}
				if _, _, ok := s.Project(m.Calibration, 0, 0); ok {
					t.Fatalf("%s reference view projected a world point", m.ID)
				}
			} else {
				if key == "satellite" {
					satellites++
				}
				if !s.SupportsMarkers || !s.SupportsLandmarks || s.Kind != key || s.DefaultLayerID != "surface" || s.SurfaceName == "" {
					t.Fatalf("%s/%s: missing projection capabilities", m.ID, key)
				}
			}
			for _, l := range s.Layers {
				if !a.HasStyleLayer(m.ID, key, l.ID) || l.Image == "" {
					t.Fatalf("invalid view: %s/%s/%s", m.ID, key, l.ID)
				}
				images[l.Image] = true
				if key == "3d" {
					references++
					if !strings.HasPrefix(l.Image, "3d/") || l.Overlay != "" || l.FocusBounds != nil || l.Coverage != 0 || l.Kind == "" ||
						l.Name == "" || l.Version == "" || l.Language == "" || l.SourceURL == "" || l.Width <= 0 || l.Height <= 0 || len(l.Extents) != 0 {
						t.Errorf("invalid standalone view: %+v", l)
					}
					continue
				}
				overlays++
				want, ok := manifest.Layers[l.Image]
				b := l.FocusBounds
				if !ok || l.Image != l.Overlay || len(l.Extents) == 0 || b == nil || *b != want.FocusBounds || l.Coverage != want.Coverage ||
					b.MinU < 0 || b.MinV < 0 || b.MaxU > 1 || b.MaxV > 1 || b.MinU >= b.MaxU || b.MinV >= b.MaxV || l.Coverage <= 0 || l.Coverage > 1 {
					t.Fatalf("invalid overlay %s bounds=%+v coverage=%f", l.Image, b, l.Coverage)
				}
				delete(manifest.Layers, l.Image)
			}
		}
	}
	if len(a.Maps) != 13 || satellites != 8 || len(images) != 113 || overlays != 68 || references != 24 || len(manifest.Layers) != 0 {
		t.Fatalf("unexpected atlas: %d maps, %d satellites, %d images, %d overlays, %d references", len(a.Maps), satellites, len(images), overlays, references)
	}
	if a.HasStyleLayer("the-lab", "satellite", "surface") || a.HasStyleLayer("customs", "2d", "unknown") ||
		a.HasStyleLayer("factory", "3d", "3d-en") || a.HasStyleLayer("unknown", "3d", "3d-zh") || a.DefaultLayerID("customs", "missing") != "" {
		t.Fatal("unexpected fallback for unknown style, map or layer")
	}
	if err := fs.WalkDir(assets.FS, "maps", func(name string, e fs.DirEntry, err error) error {
		if err != nil || e.IsDir() {
			return err
		}
		image := strings.TrimPrefix(name, "maps/")
		if !images[image] {
			t.Errorf("unreferenced image %s", name)
		}
		delete(images, image)
		f, err := assets.FS.Open(name)
		if err != nil {
			return err
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil {
			return err
		}
		var h [16]byte
		if _, err = io.ReadFull(f, h[:]); err != nil {
			return err
		}
		switch path.Ext(name) {
		case ".webp":
			if string(h[:4]) != "RIFF" || string(h[8:12]) != "WEBP" || int64(binary.LittleEndian.Uint32(h[4:8]))+8 != info.Size() ||
				!slices.Contains([]string{"VP8 ", "VP8L", "VP8X"}, string(h[12:16])) {
				t.Errorf("invalid WebP: %s", name)
			}
		case ".jpg":
			if image != "2d/the-lab.jpg" || string(h[:3]) != "\xff\xd8\xff" {
				t.Errorf("invalid JPEG: %s", name)
			}
		default:
			t.Errorf("unexpected map format: %s", name)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(images) != 0 {
		t.Fatalf("missing assets: %v", images)
	}
	if r := a.rule("customs", "走私者地堡 （ZB-1012）", "pmc"); r.Conditions == "" {
		t.Fatal("extraction rule not found")
	}
	if r := a.rule("customs", "17号仓库", "scav"); r.Availability != "固定开放" {
		t.Fatal("standard exit missing")
	}
}

func readManifest(t *testing.T, name string, target any) {
	t.Helper()
	b, err := assets.FS.ReadFile("data/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(b, target); err != nil {
		t.Fatal(err)
	}
}
