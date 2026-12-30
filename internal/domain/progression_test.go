package domain

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	td "tarkov-toolbox/internal/tarkovdev"
)

func checkOrder(t *testing.T, c *Catalog) {
	t.Helper()
	seen := map[int]bool{}
	counts := map[string]int{}
	for id, v := range c.Tasks {
		if v.Stage == "" || v.StageOrder < 1 || v.StageOrder > len(c.Tasks) || seen[v.StageOrder] {
			t.Fatalf("invalid order %s %d", id, v.StageOrder)
		}
		seen[v.StageOrder] = true
		counts[v.Stage]++
		for _, p := range v.Prerequisites {
			if prev, ok := c.Tasks[p.ID]; ok && prev.StageOrder >= v.StageOrder {
				t.Errorf("%s after %s", p.ID, id)
			}
		}
	}
	t.Log(c.Mode, len(seen), counts)
}

func TestLocalProgression(t *testing.T) {
	dir := os.Getenv("TARKOV_SNAPSHOT_DIR")
	if dir == "" {
		t.Skip("optional local upstream snapshots")
	}
	load := func(file string, out any) {
		b, err := os.ReadFile(filepath.Join(dir, file+".json"))
		if err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(b, &struct {
			Data any `json:"data"`
		}{out}); err != nil {
			t.Fatal(err)
		}
	}
	atlas, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	var d td.Data
	load("regular_traders", &d.Traders)
	load("regular_maps", &d.Maps)
	for _, mode := range []string{"regular", "pve"} {
		d.Tasks = td.Tasks{}
		load(mode+"_tasks", &d.Tasks)
		load(mode+"_tasks_zh", &d.TaskText.ZH)
		c := Build(mode, &d, atlas)
		checkOrder(t, c)
		again := Build(mode, &d, atlas)
		for id, v := range c.Tasks {
			if other := again.Tasks[id]; other.Stage != v.Stage || other.StageOrder != v.StageOrder {
				t.Fatalf("unstable order for %s", id)
			}
			if d.Tasks.Tasks[id].RequiredPrestige != "" && v.RequiredPrestige == 0 {
				t.Fatalf("unresolved prestige for %s", id)
			}
		}
	}
}

func TestStages(t *testing.T) {
	var d td.Data
	d.Traders = map[string]td.Trader{"r": {Named: td.Named{NormalizedName: "ref"}, Levels: []td.TraderLevel{{Level: 2}, {Level: 1}}}}
	d.Prestige = []td.Prestige{{ID: "p", PrestigeLevel: 3}}
	pool := []td.OtherRequirement{{Type: "globalVariable", VariableID: "dynamic", Value: 5}}
	d.Tasks.Tasks = map[string]td.Task{
		"a":         {Experience: 3000, OtherRequirements: pool},
		"b":         {Experience: 28000, OtherRequirements: pool},
		"c":         {Experience: 28000, OtherRequirements: pool},
		"child":     {TaskRequirements: []td.Requirement{{Task: "a"}}},
		"high":      {MinPlayerLevel: 46, Experience: 65000, OtherRequirements: pool, RequiredPrestige: "p"},
		"collector": {Named: td.Named{NormalizedName: "collector"}},
		"late":      {MinPlayerLevel: 42},
		"ref":       {Trader: "r", TaskRequirements: []td.Requirement{{Task: "unlock"}}},
		"unlock":    {},
		"lk":        {Named: td.Named{NormalizedName: "information-source"}},
		"lk-child":  {TaskRequirements: []td.Requirement{{Task: "lk"}}},
		"light":     {Named: td.Named{NormalizedName: "to-the-light-test"}},
	}
	atlas, err := LoadAtlas()
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"regular", "pve", "pvp-season"} {
		c := Build(mode, &d, atlas)
		checkOrder(t, c)
		if c.Traders["r"].Levels[0].Level != 1 || c.Tasks["high"].RequiredPrestige != 3 || c.Tasks["collector"].StageOrder <= c.Tasks["late"].StageOrder {
			t.Fatal(c.Tasks)
		}
		for id, want := range map[string]string{"a": "s2", "child": "s2", "high": "s4", "unlock": "track-ref", "lk-child": "track-lk", "collector": "s3"} {
			if c.Tasks[id].Stage != want {
				t.Fatal(id, c.Tasks[id].Stage)
			}
		}
		if (c.Tasks["light"].Stage == "track-pve-light") != (mode == "pve") {
			t.Fatal(mode)
		}
	}
}
