package mapdata

import "testing"

func TestReferenceSelectionUsesManifestDefault(t *testing.T) {
	views := []MapLayer{
		{ID: "3d-en", Name: "英文主图", Image: "3d/customs--3d-en.webp"},
		{ID: "3d-zh", Name: "中文主图", Image: "3d/customs--3d-zh.webp"},
	}
	style := MapStyle{Kind: "3d", DefaultLayerID: "3d-zh", Layers: views}
	if err := style.prepare("3d", nil); err != nil {
		t.Fatal(err)
	}
	if style.Image != views[1].Image || style.SurfaceName != views[1].Name || style.hasLayer("surface") {
		t.Fatalf("reordered views changed the default: %+v", style)
	}
	for _, bad := range []MapStyle{
		{Kind: "3d", DefaultLayerID: "missing", Layers: views},
		{Kind: "3d", DefaultLayerID: "3d-en", Layers: []MapLayer{views[0], views[0]}},
		{Kind: "3d", DefaultLayerID: "3d-en", Layers: []MapLayer{views[0], {ID: "other", Image: "3d/missing.webp"}}},
		{Kind: "annotated", DefaultLayerID: "surface", Layers: []MapLayer{{ID: "surface", Image: views[0].Image}}},
		{Kind: "2d", DefaultLayerID: "3d-zh", Layers: views},
	} {
		if err := bad.prepare("3d", nil); err == nil {
			t.Errorf("bad reference metadata accepted: %+v", bad)
		}
	}
}

func TestOverlayAndPathValidation(t *testing.T) {
	for _, path := range []string{"", ".", "2d", "../data/map-catalog.json", "2d/../2d/customs.webp", "2d\\customs.webp", "/2d/customs.webp"} {
		if err := checkImage(path); err == nil {
			t.Errorf("invalid map path accepted: %q", path)
		}
	}
	full := &FocusBounds{MaxU: 1, MaxV: 1}
	for _, info := range []overlayInfo{
		{nil, .1}, {full, 0}, {full, 1.001}, {&FocusBounds{MinU: -.2, MaxU: 1, MaxV: 1}, .1},
		{&FocusBounds{MinV: .5, MaxU: 1, MaxV: .5}, .1}, {&FocusBounds{MaxU: 1.1, MaxV: 1}, .1},
	} {
		if info.valid() {
			t.Errorf("invalid focus bounds accepted: %+v coverage=%f", info.FocusBounds, info.Coverage)
		}
	}
	a, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	s, ok := a.Style("customs", "2d")
	if !ok || !a.CanPin("customs", "2d", "underground") {
		t.Fatal("missing map or layer")
	}
	s.SupportsPins = false
	a.Map("customs").Styles["2d"] = s
	if !a.HasStyleLayer("customs", "2d", "underground") || a.CanPin("customs", "2d", "underground") {
		t.Fatal("pin validation ignored the style capability")
	}
	if err = s.prepare("2d", nil); err == nil {
		t.Fatal("missing overlay bounds accepted")
	}
}
