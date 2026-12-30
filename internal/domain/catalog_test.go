package domain

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	td "tarkov-toolbox/internal/tarkovdev"
)

func TestCatalogPublicPoints(t *testing.T) {
	atlas, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	at := func(x, y, z float64) td.Position { return td.Position{X: &x, Y: &y, Z: &z} }
	lock := func(y float64) td.Point {
		return td.Point{Position: at(200, y, 162), Key: "key", LockType: "door", NeedsPower: true}
	}
	data := &td.Data{
		Updated: map[string]int64{"regular/items": 200, "regular/maps": 100},
		Maps: td.Maps{Maps: map[string]td.Map{
			"customs": {
				Extracts: []td.Point{
					{Position: at(100, 0, -50), Name: "ex_customs_scav_gasstation", Faction: "scav"},
					{Position: at(100, 0, -50), Name: "ZB-1013", Faction: "pmc"},
					{Position: at(100, 0, -50), Name: "New exit", Faction: "pmc"},
					{Position: at(1e6, 0, 0), Name: "Out of range"},
				},
				Locks:    []td.Point{lock(4), lock(8), lock(4), {Position: at(200, 4, 162)}},
				Transits: []td.Point{{Position: at(163, 0, -35), Map: "f"}},
				Switches: []td.Point{{Name: "Switch A", Position: at(163, 0, -35), SwitchType: "Open"}},
			},
			"f":       {Named: td.Named{Name: "factory", NormalizedName: "factory"}},
			"variant": {Named: td.Named{Name: "night", NormalizedName: "night-factory"}},
		}},
		MapText:  td.Translations{ZH: map[string]string{"factory": "工厂", "night": "夜间工厂", "ex_customs_scav_gasstation": "老加油站铁路门"}, EN: map[string]string{"ex_customs_scav_gasstation": "Old Gas Station"}},
		Items:    td.Items{Items: map[string]td.Item{"key": {Named: td.Named{Name: "Key"}}}},
		ItemText: td.Translations{ZH: map[string]string{"Key": "钥匙"}, EN: map[string]string{"Key": "Door key"}},
		Tasks: td.Tasks{Tasks: map[string]td.Task{
			"ref": {Named: td.Named{Name: "task"}, Map: "customs", Objectives: []td.Objective{{Description: "desc", Zones: []td.Point{{Position: at(163, 0, -35)}}}}},
		}},
		TaskText: td.Translations{ZH: map[string]string{"task": "参考任务", "desc": "前往指定区域"}, EN: map[string]string{"task": "Example"}},
	}
	c := Build("regular", data, atlas)
	for key := range c.Markers {
		if strings.Contains(key, "/3d/") {
			t.Fatalf("public points leaked into reference map %s", key)
		}
	}
	if c.UpdatedAt != 200 || !c.Expires.Equal(time.Unix(100, 0).Add(td.TTL)) {
		t.Fatal(c.Expires)
	}
	for _, style := range []string{"2d", "satellite"} {
		group := "customs/" + style + "/"
		for _, floor := range []string{"2nd-floor", "3rd-floor"} {
			marks := c.Markers[group+floor]
			if len(marks) != 1 || marks[0].Label != "钥匙" || marks[0].English != "Door key" || !strings.Contains(marks[0].Detail, "供电") {
				t.Errorf("%s%s: %+v", group, floor, marks)
			}
		}
		below := c.Markers[group+"underground"]
		if len(below) != 3 || below[0].English != "Old Gas Station" || !strings.Contains(below[0].Detail, "无额外") || !strings.Contains(below[1].Detail, "供电") || !strings.Contains(below[2].Detail, "暂无") {
			t.Errorf("underground: %+v", below)
		}
		surface := c.Markers[group+"surface"]
		if len(surface) != 4 || surface[0].Label != "ZB-1013" || surface[1].Label != "前往工厂" || surface[2].Type != "switch" || surface[3].English != "Example" || surface[3].TaskID != "ref" {
			t.Errorf("surface: %+v", surface)
		}
	}
}

func TestTaskRewardsAndLinks(t *testing.T) {
	var raw td.Task
	err := json.Unmarshal([]byte(`{
 "id":"id","name":"task","trader":"tr","wikiLink":"https://example.fandom.com/wiki/Task",
 "neededKeys":[{"keys":["item","quest"],"map":"m"}],"experience":400,
 "finishRewards":{
  "items":[{"item":"item","count":2}],
  "traderStanding":[{"trader":"tr","standing":0.02}],
  "offerUnlock":[{"trader":"tr","level":2,"item":"item"}],
  "craftUnlock":[{"station":"bench","level":3,"item":"item"}],
  "skillLevelReward":[{"skill":"Surgery","level":2}],
  "traderUnlock":["tr"],
  "customization":[{"id":"target","name":"target Name","customizationTypeName":"targetType"}],
  "achievement":["achieve"]
 }
 }`), &raw)
	if err != nil {
		t.Fatal(err)
	}
	c := Catalog{Items: map[string]Item{"item": {Identity: Identity{Name: "电线"}}}, Stations: map[string]Station{"bench": {Identity: Identity{Name: "工作台"}}}}
	d := &td.Data{
		Tasks:    td.Tasks{QuestItems: map[string]td.Named{"quest": {Name: "key"}}, Achievements: map[string]td.Named{"achieve": {Name: "badge"}}},
		TaskText: td.Translations{ZH: map[string]string{"key": "任务钥匙", "targetType": "标靶", "badge": "奖章"}, EN: map[string]string{"task": "Example"}},
	}
	traders := map[string]Identity{"tr": {ID: "tr", Name: "商人"}}
	maps := map[string]Identity{"m": {ID: "customs", Name: "海关"}}
	task := c.makeTask("raw", raw, d, traders, maps)
	if task.ID != "id" || task.Name != "Example" || task.Wiki != raw.WikiLink || len(task.Keys) != 1 || !strings.Contains(task.Keys[0], "电线 / 任务钥匙") {
		t.Fatal(task)
	}
	want := []string{"经验 +400", "电线 × 2", "商人 声望 +0.02", "商人 2 级可购买 电线", "工作台 3 级可制作 电线", "Surgery +2 级", "解锁商人 商人", "外观 · 标靶", "成就 · 奖章"}
	if !slices.Equal(task.Rewards, want) {
		t.Fatal(task.Rewards)
	}
	for _, u := range []string{"http://example.fandom.com/wiki/Task", "https://example.net", "https://example.fandom.com.other.invalid/", "https://user@example.fandom.com/"} {
		raw.WikiLink = u
		if c.makeTask("task", raw, d, traders, maps).Wiki != "" {
			t.Errorf("allowed %s", u)
		}
	}
}

func TestMarkersProjectEachStyleIndependently(t *testing.T) {
	a, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	spec := a.Map("customs")
	spec.Calibration = Calibration{}
	data := &td.Data{Maps: td.Maps{Maps: map[string]td.Map{
		"customs": {Extracts: []td.Point{{Name: "exit", Position: td.Position{X: new(163.), Z: new(-35.)}}}},
	}}}
	before := Build("regular", data, a)
	if len(before.Markers) != 1 || len(before.Markers["customs/satellite/surface"]) != 1 {
		t.Fatalf("satellite projection was gated on 2D: %+v", before.Markers)
	}
	s := spec.Styles["satellite"]
	s.SupportsMarkers = false
	spec.Styles["satellite"] = s
	if c := Build("regular", data, a); len(c.Markers) != 0 {
		t.Fatalf("marker capability ignored: %+v", c.Markers)
	}
}

func TestOfflineLandmarkProjections(t *testing.T) {
	a, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	type original struct {
		ID, MapID, Name, EnName string
		Tier                    int
		Aliases                 []string
		X, Y, Z                 float64
	}
	var source struct{ Landmarks []original }
	readManifest(t, "map-landmarks", &source)
	byID := map[string]original{}
	for _, p := range source.Landmarks {
		byID[p.ID] = p
	}
	var projections struct {
		Maps []struct {
			ID string
			Satellite
		}
	}
	readManifest(t, "web-map-projections", &projections)
	sat := map[string]Satellite{}
	for _, m := range projections.Maps {
		sat[m.ID] = m.Satellite
	}
	seen := map[string]map[string]bool{"2d": {}, "satellite": {}}
	floors := map[string][]string{}
	for key, points := range a.Landmarks {
		parts := strings.Split(key, "/")
		if len(parts) != 3 || !a.HasStyleLayer(parts[0], parts[1], parts[2]) || seen[parts[1]] == nil {
			t.Fatalf("invalid landmark group %q", key)
		}
		id, style, layer := parts[0], parts[1], parts[2]
		group := map[string]bool{}
		for _, p := range points {
			src, ok := byID[p.ID]
			if !ok || src.MapID != id || group[p.ID] || src.Name != p.Name || src.EnName != p.EnName || !slices.Equal(src.Aliases, p.Aliases) || src.Tier != p.Tier {
				t.Fatalf("%s: incorrect or duplicate landmark %+v", key, p)
			}
			group[p.ID] = true
			seen[style][p.ID] = true
			floors[style+"/"+p.ID] = append(floors[style+"/"+p.ID], layer)
			u, v, ok := a.Map(id).Calibration.Project(src.X, src.Z)
			if style == "satellite" {
				u, v, ok = sat[id].Project(src.X, src.Z)
			}
			if !ok || !closeTo(p.U, u) || !closeTo(p.V, v) || p.U < 0 || p.U > 1 || p.V < 0 || p.V > 1 {
				t.Fatalf("%s/%s: invalid coordinates (%f,%f), want (%f,%f)", key, p.ID, p.U, p.V, u, v)
			}
		}
	}
	if len(byID) != 360 || len(seen["2d"]) != 360 || len(seen["satellite"]) != 157 {
		t.Fatalf("unique landmark counts: source=%d 2d=%d satellite=%d", len(byID), len(seen["2d"]), len(seen["satellite"]))
	}
	for _, p := range source.Landmarks {
		for style, s := range a.Map(p.MapID).Styles {
			if s.SupportsLandmarks != seen[style][p.ID] {
				t.Fatalf("missing or unexpected projection: %s/%s", style, p.ID)
			}
			if s.SupportsLandmarks && (p.Tier == 1 || p.MapID == "icebreaker") && !slices.Contains(floors[style+"/"+p.ID], "surface") {
				t.Errorf("missing overview landmark: %s/%s", style, p.ID)
			}
		}
	}
	for id, want := range map[string][]string{
		"2d/interchange--garage-a":            {"surface"},
		"2d/interchange--idea":                {"2nd-floor", "surface"},
		"2d/interchange--mantis":              {"2nd-floor"},
		"2d/interchange--techlight":           {"3rd-floor"},
		"2d/ground-zero--science-office":      {"2nd-floor"},
		"satellite/factory--locker-rooms":     {"2nd-floor"},
		"satellite/factory--main-office":      {"3rd-floor"},
		"2d/factory--pit":                     {"tunnels"},
		"2d/factory--north-stairs":            {"2nd-floor", "3rd-floor", "surface"},
		"satellite/shoreline--admin":          {"surface"},
		"satellite/icebreaker--officers-deck": {"officers-deck", "surface"},
		"2d/icebreaker--helipad-deck-walkway": {"helipad", "surface"},
		"satellite/reserve--dome":             {"surface"},
	} {
		got := floors[id]
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Errorf("%s assigned to %v, want %v", id, got, want)
		}
	}
}
