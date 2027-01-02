package db

import (
	"errors"
	"math"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
)

func mapSettings() Settings {
	hidden, selected := true, "task-42"
	return Settings{
		Mode: "pve", MapID: "reserve", PanelHidden: &hidden,
		Maps: map[string]MapView{
			"reserve": {
				Style: "satellite", LayerID: "4th-floor", TaskID: &selected,
				ShowLandmarks: new(false), EnhanceMap: new(true),
				Visible:  map[string]bool{"extract": false, "transit": true, "lock": true, "switch": false, "task": true, "pin": true},
				Viewport: &Viewport{Scale: 3.25, OffsetX: .2, OffsetY: -.15},
			},
			"woods": {Style: "2d", LayerID: "surface", Viewport: &Viewport{Scale: .65}, ShowLandmarks: new(true), EnhanceMap: new(false)},
		},
	}
}

func TestSettingsReopenAndModeIsolation(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "preferences.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	seed(t, s)
	want := mapSettings()
	if err := s.UpdateSettings(ctx, want); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, mode := range []string{"", "regular", "pve", "pvp-season"} {
		state, err := s.State(ctx, mode)
		if err != nil || !reflect.DeepEqual(state.Settings, &want) || len(state.Pins) != 1 || state.Pins[0] != goodPin() {
			t.Fatalf("%s: %+v, %v", mode, state, err)
		}
		if (state.Tasks["a"] == 2) != (mode == "" || mode == "pve") {
			t.Fatalf("wrong progress for mode %q: %v", mode, state.Tasks)
		}
	}
}

func TestConcurrentMapUpdatesMergeOnlyChangedFields(t *testing.T) {
	s := testStore(t)
	ctx := t.Context()
	if err := s.UpdateSettings(ctx, mapSettings()); err != nil {
		t.Fatal(err)
	}
	patches := []Settings{
		{Mode: "pvp-season"}, {MapID: "woods"},
		{Maps: map[string]MapView{"reserve": {Visible: map[string]bool{"pin": false}}}},
		{Maps: map[string]MapView{"reserve": {Visible: map[string]bool{"switch": true}}}},
		{Maps: map[string]MapView{"reserve": {Viewport: &Viewport{Scale: 1}}}},
		{Maps: map[string]MapView{"woods": {Style: "satellite", LayerID: "surface"}}},
	}
	var group sync.WaitGroup
	for _, patch := range patches {
		group.Go(func() {
			if err := s.UpdateSettings(ctx, patch); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()
	st, err := s.State(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	p := st.Settings
	view := p.Maps["reserve"]
	if p.Mode != "pvp-season" || p.MapID != "woods" || view.LayerID != "4th-floor" || view.Style != "satellite" ||
		!view.Visible["switch"] || view.Visible["pin"] || !view.Visible["lock"] || *view.Viewport != (Viewport{Scale: 1}) ||
		p.Maps["woods"].Viewport.Scale != .65 || p.Maps["woods"].Style != "satellite" {
		t.Fatalf("lost settings: %+v", p)
	}
}

func TestInvalidSettingsAndAtomicBackup(t *testing.T) {
	ctx := t.Context()
	s := testStore(t)
	seed(t, s)
	want := mapSettings()
	if err := s.UpdateSettings(ctx, want); err != nil {
		t.Fatal(err)
	}
	for _, patch := range []Settings{
		{}, {Mode: "other"}, {MapID: "bad id"},
		{Maps: map[string]MapView{"bad/key": {Style: "2d", LayerID: "surface"}}},
		{Maps: map[string]MapView{"woods": {}}},
		{Maps: map[string]MapView{"woods": {LayerID: "surface"}}},
		{Maps: map[string]MapView{"woods": {Style: "bad", LayerID: "surface"}}},
		{Maps: map[string]MapView{"unknown": {EnhanceMap: new(true)}}},
		{Maps: map[string]MapView{"woods": {Style: "3d", LayerID: "surface"}}},
		{Maps: map[string]MapView{"the-lab": {Style: "3d", LayerID: "3d-en"}}},
		{Maps: map[string]MapView{"the-lab": {Style: "satellite", LayerID: "surface"}}},
		{Maps: map[string]MapView{"reserve": {Style: "2d", LayerID: "4th-floor"}}},
		{Maps: map[string]MapView{"customs": {Style: "3d", ShowLandmarks: new(false)}}},
		{Maps: map[string]MapView{"woods": {Visible: map[string]bool{"unknown": true}}}},
		{Maps: map[string]MapView{"woods": {Viewport: &Viewport{Scale: math.NaN()}}}},
		{Maps: map[string]MapView{"woods": {Viewport: &Viewport{Scale: 12, OffsetY: math.Inf(1)}}}},
	} {
		if err := s.UpdateSettings(ctx, patch); !errors.Is(err, ErrInvalid) {
			t.Errorf("invalid patch accepted: %+v: %v", patch, err)
		}
	}
	backup, err := s.Export(ctx)
	if err != nil || !reflect.DeepEqual(backup.Settings, &want) {
		t.Fatalf("settings changed on failed writes: %+v %v", backup.Settings, err)
	}
	target := testStore(t)
	if _, err := target.conn.Exec("INSERT INTO settings(key,value) VALUES('unrelated','keep')"); err != nil {
		t.Fatal(err)
	}
	if err := target.Import(ctx, backup); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		got, err := target.Export(ctx)
		if err != nil || !reflect.DeepEqual(got, backup) {
			t.Fatalf("round trip mismatch: %+v %v", got, err)
		}
	}
	check()
	legacy := backup
	legacy.Settings = nil
	if err := target.Import(ctx, legacy); err != nil {
		t.Fatal(err)
	}
	check()
	invalid := backup
	invalid.Settings = &Settings{Mode: "unknown"}
	if err := target.Import(ctx, invalid); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad settings imported: %v", err)
	}
	check()
	if _, err := target.conn.Exec("CREATE TRIGGER reject_pin BEFORE INSERT ON custom_map_pins BEGIN SELECT RAISE(ABORT,'busy'); END"); err != nil {
		t.Fatal(err)
	}
	replacement := backup
	replacement.Settings = &Settings{Mode: "regular"}
	if err := target.Import(ctx, replacement); err == nil {
		t.Fatal("injected failure not observed")
	}
	check()
	var value string
	if err := target.conn.QueryRow("SELECT value FROM settings WHERE key='unrelated'").Scan(&value); err != nil || value != "keep" {
		t.Fatalf("unrelated setting changed: %q %v", value, err)
	}
}

func TestMapPreferenceDefaultsAndSparseEdits(t *testing.T) {
	ctx := t.Context()
	s := testStore(t)
	// These are the fields actually present in a pre-upgrade database.
	const old = `{"mode":"pve","mapId":"customs","maps":{"customs":{"style":"2d","layerId":"underground","visible":{"lock":true}}}}`
	if _, err := s.conn.Exec("INSERT INTO settings(key,value) VALUES('map_preferences',?)", old); err != nil {
		t.Fatal(err)
	}
	check := func(style, layer string, labels, enhance bool) {
		t.Helper()
		st, err := s.State(ctx, "")
		if err != nil {
			t.Fatal(err)
		}
		v := st.Settings.Maps["customs"]
		if st.Settings.Mode != "pve" || st.Settings.MapID != "customs" || v.Style != style || v.LayerID != layer || !v.Visible["lock"] ||
			v.ShowLandmarks == nil || *v.ShowLandmarks != labels || v.EnhanceMap == nil || *v.EnhanceMap != enhance {
			t.Fatalf("unexpected map preferences: %+v", v)
		}
	}
	patch := func(v MapPref) {
		t.Helper()
		if err := s.UpdateSettings(ctx, Settings{Maps: map[string]MapPref{"customs": v}}); err != nil {
			t.Fatal(err)
		}
	}
	check("2d", "underground", true, false)
	patch(MapPref{ShowLandmarks: new(false)})
	check("2d", "underground", false, false)
	patch(MapPref{EnhanceMap: new(true)})
	patch(MapPref{Style: "3d", LayerID: "dorms"})
	patch(MapPref{Viewport: &Viewport{Scale: 1.75}})
	check("3d", "dorms", false, true)
	backup, err := s.Export(ctx)
	if err != nil || backup.Version != 1 {
		t.Fatalf("export: %+v %v", backup, err)
	}
	patch(MapPref{ShowLandmarks: new(true), EnhanceMap: new(false)})
	check("3d", "dorms", true, false)
	if err = s.Import(ctx, backup); err != nil {
		t.Fatal(err)
	}
	check("3d", "dorms", false, true)
	// A v1 backup with settings but without the two new fields replaces the
	// saved views, whereas one without settings preserves the target views.
	backup.Settings = nil
	if err = s.Import(ctx, backup); err != nil {
		t.Fatal(err)
	}
	check("3d", "dorms", false, true)
	backup.Settings = &Settings{Mode: "pve", MapID: "customs", Maps: map[string]MapView{
		"customs": {Style: "2d", LayerID: "underground", Visible: map[string]bool{"lock": true}},
	}}
	if err = s.Import(ctx, backup); err != nil {
		t.Fatal(err)
	}
	check("2d", "underground", true, false)
}

func TestActivityMergeAndValidation(t *testing.T) {
	s := testStore(t)
	ctx := t.Context()
	p := Settings{Mode: "regular", LastPage: "tasks", LastHash: "#tasks", CompletePrerequisites: new(true), LastActivity: &LastActivity{At: 1, MapID: "reserve", TaskID: "x"}, RecentRecords: []RecentRecord{{At: 1, Kind: "task", ID: "x", Label: "任务", Hash: "#x"}}}
	if err := s.UpdateSettings(ctx, p); err != nil {
		t.Fatal(err)
	}
	got, err := s.Export(ctx)
	if err != nil || !reflect.DeepEqual(*got.Settings, p) {
		t.Fatal(got.Settings, err)
	}
	if err := s.UpdateSettings(ctx, Settings{CompletePrerequisites: new(false), LastActivity: &LastActivity{At: 2}, RecentRecords: []RecentRecord{}}); err != nil {
		t.Fatal(err)
	}
	st, err := s.State(ctx, "")
	if err != nil || st.Settings.LastPage != "tasks" || st.Settings.LastActivity.TaskID != "" || *st.Settings.CompletePrerequisites || st.Settings.RecentRecords == nil || len(st.Settings.RecentRecords) > 0 {
		t.Fatal(st.Settings, err)
	}
	for _, bad := range []Settings{{LastHash: "bad"}, {LastPage: "unknown"}, {LastActivity: &LastActivity{At: 1 << 53}}, {LastActivity: &LastActivity{At: 1, MapID: "invalid"}}, {RecentRecords: make([]RecentRecord, 21)}} {
		if err := s.UpdateSettings(ctx, bad); err != ErrInvalid {
			t.Fatal(bad, err)
		}
	}
}
