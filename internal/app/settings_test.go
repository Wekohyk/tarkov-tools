package app

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"tarkov-toolbox/internal/db"
)

const preferences = `{"mode":"pve","mapId":"reserve","panelHidden":false,"maps":{
	"reserve":{"style":"satellite","layerId":"3rd-floor","visible":{"extract":false,"transit":true,"lock":true,"switch":false,"task":true,"pin":true},"taskId":"zone-1","viewport":{"scale":2.4,"offsetX":0,"offsetY":-0.2}},
	"customs":{"style":"2d","layerId":"underground","viewport":{"scale":12,"offsetX":0.5,"offsetY":-0.5}}
}}`

func TestSettingsAreProtectedAndValidated(t *testing.T) {
	protected := start(t, "only-for-this-test")
	protected.do("PUT", "/api/settings", preferences, 401)
	protected.do("PUT", "/api/settings", preferences, 403, "X-Access-Token", protected.token, "Origin", "https://elsewhere.example")
	protected.do("PUT", "/api/settings", preferences, 403, "X-Access-Token", protected.token, "Sec-Fetch-Site", "cross-site")
	protected.do("PUT", "/api/settings", preferences, 204, "X-Access-Token", protected.token, "Origin", "http://example.com")

	h := start(t, "")
	h.do("PUT", "/api/settings", preferences, 204)
	h.do("PUT", "/api/settings", preferences, 415, "Content-Type", "text/plain")
	before := h.do("GET", "/api/backup/export", "", 200).Body.Bytes()
	for _, invalid := range []string{
		`{}`, `null`, `{"mode":""}`, `{"mode":"bad"}`, `{"mapId":"absent"}`, `{"mode":"pve","other":true}`,
		`{"maps":{"__proto__":{"visible":{"pin":true}}}}`,
		`{"maps":{"lighthouse":{"style":"satellite","layerId":"surface"}}}`,
		`{"maps":{"reserve":{"style":"2d","layerId":"3rd-floor"}}}`,
		`{"maps":{"reserve":{"style":"satellite"}}}`,
		`{"maps":{"reserve":{"visible":{"pin":null}}}}`,
		`{"maps":{"reserve":{"visible":{"pin":0}}}}`,
		`{"maps":{"reserve":{"visible":{"unknown":false}}}}`,
		`{"maps":{"reserve":{"taskId":"malformed task"}}}`,
		`{"maps":{"reserve":{"viewport":{"offsetX":0,"offsetY":0}}}}`,
		`{"maps":{"reserve":{"viewport":{"scale":1,"offsetY":0}}}}`,
		`{"maps":{"reserve":{"viewport":{"scale":1,"offsetX":0,"offsetY":null}}}}`,
		strings.Replace(preferences, `"scale":12`, `"scale":12.01`, 1),
		strings.Replace(preferences, `"scale":12`, `"scale":0.64`, 1),
		strings.Replace(preferences, `"offsetY":-0.5`, `"offsetY":-0.51`, 1),
		preferences + "{}",
		strings.Repeat(" ", 32<<10) + preferences,
	} {
		h.do("PUT", "/api/settings", invalid, 400)
	}
	if after := h.do("GET", "/api/backup/export", "", 200).Body.Bytes(); !bytes.Equal(before, after) {
		t.Fatal("invalid update mutated saved preferences")
	}
	if h.calls.Load() != 0 {
		t.Fatal("settings should work without a network connection")
	}
}

func TestStateRestoresModeAndRoundTripsDesign(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/tasks/start?mode=pve", `{"value":2}`, 204)
	h.do("PUT", "/api/settings", preferences, 204)
	h.do("PUT", "/api/settings", `{"maps":{"reserve":{"visible":{"transit":false}}}}`, 204)
	st := read[db.State](h, "/api/state")
	if st.Tasks["start"] != 2 || st.Settings.Mode != "pve" || st.Settings.MapID != "reserve" ||
		st.Settings.Maps["reserve"].Visible["transit"] || !st.Settings.Maps["reserve"].Visible["pin"] {
		t.Fatalf("wrong mode or settings: %+v", st)
	}
	regular := read[db.State](h, "/api/state?mode=regular")
	if len(regular.Tasks) != 0 || !reflect.DeepEqual(regular.Settings, st.Settings) {
		t.Fatalf("explicit read changed preferences: %+v", regular)
	}
	h.do("POST", "/api/pins", `{"mapId":"reserve","mapStyle":"satellite","layerId":"3rd-floor","u":0.35,"v":0.64,"label":"入口","note":"","color":"#efca83"}`, 200)
	pin := read[db.State](h, "/api/state").Pins[0]
	route := "/api/pins/" + pin.ID
	h.do("PUT", route, `{"label":"集合点","note":"东北侧","color":"#7dbcea"}`, 204)
	pin.Label, pin.Note, pin.Color = "集合点", "东北侧", "#7dbcea"
	backup := h.do("GET", "/api/backup/export", "", 200).Body.String()
	h.do("DELETE", route, "", 204)
	h.do("PUT", "/api/settings", `{"mode":"regular","mapId":"woods","maps":{"woods":{"visible":{"lock":true}}}}`, 204)
	h.do("POST", "/api/backup/import", backup, 204)
	restored := read[db.State](h, "/api/state")
	if !reflect.DeepEqual(restored.Settings, st.Settings) || restored.Tasks["start"] != 2 || len(restored.Pins) != 1 || restored.Pins[0] != pin {
		t.Fatalf("design changed during import: %+v", restored)
	}
	if got := h.do("GET", "/api/backup/export", "", 200).Body.String(); got != backup {
		t.Fatal("backup did not replace all settings")
	}
	for _, invalid := range []string{
		strings.Replace(backup, `"scale":2.4`, `"scale":0`, 1),
		strings.Replace(backup, `"mapId":"reserve","panelHidden"`, `"mapId":"bad","panelHidden"`, 1),
		strings.Replace(backup, `"style":"satellite"`, `"style":"2d"`, 1),
		strings.Replace(backup, `"transit":false`, `"unknown":false`, 1),
	} {
		h.do("POST", "/api/backup/import", invalid, 400)
	}
	var legacy map[string]json.RawMessage
	if err := json.Unmarshal([]byte(backup), &legacy); err != nil {
		t.Fatal(err)
	}
	delete(legacy, "settings")
	data, err := json.Marshal(legacy)
	if err != nil {
		t.Fatal(err)
	}
	h.do("DELETE", route, "", 204)
	h.do("POST", "/api/backup/import", string(data), 204)
	if got := h.do("GET", "/api/backup/export", "", 200).Body.String(); got != backup {
		t.Fatal("legacy restore lost settings or failed to restore pins")
	}
}

func TestLegacyBrowserPreferencesCannotReplaceServerSettings(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/settings?initial=1", `{"mode":"pve","mapId":"reserve"}`, 204)
	h.do("PUT", "/api/settings?initial=1", `{"mode":"regular","mapId":"woods"}`, 204)
	h.do("PUT", "/api/settings?initial=1", preferences, 400)
	got := read[db.State](h, "/api/state")
	if got.Settings.Mode != "pve" || got.Settings.MapID != "reserve" {
		t.Fatalf("second device overwrote initial preferences: %+v", got.Settings)
	}
	h.do("PUT", "/api/settings", `{"mode":"pvp-season","mapId":"customs"}`, 204)
	h.do("PUT", "/api/settings?initial=1", `{"mode":"regular","mapId":"woods"}`, 204)
	got = read[db.State](h, "/api/state")
	if got.Settings.Mode != "pvp-season" || got.Settings.MapID != "customs" {
		t.Fatalf("legacy browser overwrote existing preferences: %+v", got.Settings)
	}
}

func TestMapOnlyChangesPreserveRegularProgress(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/tasks/start?mode=regular", `{"value":1}`, 204)
	h.do("PUT", "/api/settings", `{"mapId":"woods"}`, 204)
	got := read[db.State](h, "/api/state")
	if got.Settings.Mode != "regular" || got.Settings.MapID != "woods" || got.Tasks["start"] != 1 {
		t.Fatalf("default mode lost when changing map: %+v", got)
	}
}

func TestSettingsNavigationIgnoresLateAndDuplicateWrites(t *testing.T) {
	h := start(t, "")
	const header = "X-Settings-Revision"
	const page = "0123456789abcdef01234567:"
	const other = "abcdef0123456789abcdef01:"
	put := func(revision, body string, status int) {
		t.Helper()
		h.do("PUT", "/api/settings", body, status, header, revision)
	}
	// The pagehide batch includes both maps and reaches SQLite first.
	put(page+"2", preferences, 204)
	put(page+"1", `{"mapId":"customs","maps":{"reserve":{"visible":{"extract":true}}}}`, 204)
	put(page+"2", `{"mapId":"woods"}`, 204)
	st := read[db.State](h, "/api/state")
	if st.Settings.MapID != "reserve" || st.Settings.Maps["reserve"].Visible["extract"] {
		t.Fatalf("late request replaced newer settings: %+v", st.Settings)
	}
	put(other+"1", `{"mapId":"woods"}`, 204)
	put(page+"3", `{"maps":{"woods":{"viewport":{"scale":0,"offsetX":0,"offsetY":0}}}}`, 400)
	put(page+"3", `{"maps":{"woods":{"visible":{"pin":false}}}}`, 204)
	for _, bad := range []string{"bad", page + "0", page + "-2", page + "a", page + "18446744073709551616"} {
		put(bad, `{"mapId":"customs"}`, 400)
	}
	st = read[db.State](h, "/api/state")
	if visible, ok := st.Settings.Maps["woods"].Visible["pin"]; st.Settings.MapID != "woods" || !ok || visible {
		t.Fatal("another page or retry was incorrectly suppressed")
	}
}

func TestReferenceViewPinsAndPreferences(t *testing.T) {
	h := start(t, "")
	h.do("PUT", "/api/settings", `{"mapId":"customs","maps":{"customs":{"style":"3d","layerId":"3d-en","showLandmarks":false}}}`, 204)
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"enhanceMap":true}}}`, 204)
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"style":"3d","layerId":"dorms","visible":{"pin":true}}}}`, 204)
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"viewport":{"scale":2,"offsetX":0,"offsetY":0}}}}`, 204)
	pin := `{"mapId":"customs","mapStyle":"3d","layerId":"dorms","u":0,"v":1,"label":"宿舍","note":"后门","color":"#abcdef"}`
	h.do("POST", "/api/pins", pin, 200)
	st := read[db.State](h, "/api/state")
	view := st.Settings.Maps["customs"]
	if view.Style != "3d" || view.LayerID != "dorms" || view.ShowLandmarks == nil || *view.ShowLandmarks || view.EnhanceMap == nil || !*view.EnhanceMap ||
		!view.Visible["pin"] || view.Viewport == nil || view.Viewport.Scale != 2 || len(st.Pins) != 1 {
		t.Fatalf("incomplete view: %+v %+v", view, st.Pins)
	}
	want := st.Pins[0]
	route := "/api/pins/" + want.ID
	h.do("PUT", route, `{"label":"新宿舍","note":"正门","color":"#ffccaa"}`, 204)
	want.Label, want.Note, want.Color = "新宿舍", "正门", "#ffccaa"
	before := h.do("GET", "/api/backup/export", "", 200).Body.String()
	for _, layer := range []string{"surface", "underground", "annotated-en", ""} {
		h.do("POST", "/api/pins", strings.Replace(pin, "dorms", layer, 1), 400)
		h.do("PUT", "/api/settings", `{"maps":{"customs":{"style":"3d","layerId":"`+layer+`"}}}`, 400)
		// Replace the pin and the settings independently.
		h.do("POST", "/api/backup/import", strings.Replace(before, `"layerId":"dorms","mapStyle"`, `"layerId":"`+layer+`","mapStyle"`, 1), 400)
		h.do("POST", "/api/backup/import", strings.Replace(before, `"style":"3d","layerId":"dorms"`, `"style":"3d","layerId":"`+layer+`"`, 1), 400)
	}
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"showLandmarks":"false"}}}`, 400)
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"enhanceMap":1}}}`, 400)
	if after := h.do("GET", "/api/backup/export", "", 200).Body.String(); after != before {
		t.Fatal("rejected update mutated backup")
	}
	h.do("DELETE", route, "", 204)
	h.do("PUT", "/api/settings", `{"maps":{"customs":{"showLandmarks":true,"enhanceMap":false}}}`, 204)
	h.do("POST", "/api/backup/import", before, 204)
	got := read[db.State](h, "/api/state")
	if !reflect.DeepEqual(got.Settings, st.Settings) || len(got.Pins) != 1 || got.Pins[0] != want || got.Pins[0].MapStyle != "3d" || got.Pins[0].LayerID != "dorms" {
		t.Fatalf("reference backup round trip: %+v %+v", got.Settings, got.Pins)
	}
	if h.calls.Load() != 0 {
		t.Fatal("3D edits must work offline")
	}
}

func TestLegacyV1MapPreferenceDefaults(t *testing.T) {
	h := start(t, "")
	backup := read[db.Backup](h, "/api/backup/export")
	var legacy db.Settings
	if err := json.Unmarshal([]byte(preferences), &legacy); err != nil {
		t.Fatal(err)
	}
	backup.Settings = &legacy
	body, err := json.Marshal(backup)
	if err != nil || bytes.Contains(body, []byte("showLandmarks")) || bytes.Contains(body, []byte("enhanceMap")) {
		t.Fatalf("invalid legacy fixture: %s %v", body, err)
	}
	h.do("PUT", "/api/settings", `{"maps":{"reserve":{"style":"3d","layerId":"3d-zh","showLandmarks":false,"enhanceMap":true}}}`, 204)
	h.do("POST", "/api/backup/import", string(body), 204)
	got := read[db.Backup](h, "/api/backup/export")
	if got.Version != 1 || got.Settings.Maps["reserve"].LayerID != "3rd-floor" || got.Settings.Maps["customs"].LayerID != "underground" {
		t.Fatalf("old selections lost: %+v", got.Settings)
	}
	for id, view := range got.Settings.Maps {
		if view.ShowLandmarks == nil || !*view.ShowLandmarks || view.EnhanceMap == nil || *view.EnhanceMap {
			t.Errorf("%s: old settings missing defaults: %+v", id, view)
		}
	}
}
