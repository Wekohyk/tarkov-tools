package domain

import (
	"maps"
	"testing"

	"tarkov-toolbox/internal/db"
	td "tarkov-toolbox/internal/tarkovdev"
)

func TestPrerequisites(t *testing.T) {
	c := Catalog{Tasks: map[string]Task{
		"start":  {Prerequisites: []Dependency{{"parent", nil}, {"other", []string{"active"}}, {"no", []string{"failed"}}, {"unknown", nil}}},
		"parent": {Prerequisites: []Dependency{{"start", nil}, {"end", []string{"complete"}}}},
		"other":  {}, "no": {}, "end": {},
	}}
	if changes := c.StatusChanges("start", 1, true); !maps.Equal(changes, map[string]int{"start": 1, "parent": 2, "end": 2}) {
		t.Fatal(changes)
	}
	if changes := c.StatusChanges("start", 2, false); !maps.Equal(changes, map[string]int{"start": 2}) {
		t.Fatal(changes)
	}
	if changes := c.StatusChanges("start", 0, true); !maps.Equal(changes, map[string]int{"start": 0}) {
		t.Fatal(changes)
	}
}

func TestChoiceGroups(t *testing.T) {
	c := Catalog{}
	c.addTask(Task{Identity: Identity{ID: "one"}, Objectives: []Objective{
		{ID: "find", Items: []string{"b", "a"}, Count: 3, FIR: true},
		{ID: "deliver", Items: []string{"a", "b"}, Count: 5},
		{ID: "third", Items: []string{"a", "c"}, Count: 2},
	}})
	c.addTask(Task{Identity: Identity{ID: "two"}, Objectives: []Objective{
		{ID: "more", Items: []string{"a", "b"}, Count: 2},
	}})
	if len(c.Requirements) != 3 {
		t.Fatalf("wrong number of choice groups: %+v", c.Requirements)
	}
	var key string
	for _, s := range c.Requirements {
		if s.Count == 5 && s.FIR && s.ID == "one" {
			key = s.Item
		}
	}
	if key == "" {
		t.Fatal("did not merge the counts and requirements")
	}
	rows := c.Checklist(db.Progress{Inventory: map[string]int{key: 3}}, "task")
	if len(rows) != 3 {
		t.Fatal("alternative groups on different tasks were combined")
	}
	for _, row := range rows {
		if row.Shortage != 2 || row.Estimate != nil || len(row.Sources) != 1 {
			t.Fatalf("unexpected choice group %+v", row)
		}
	}
}

func TestChecklist(t *testing.T) {
	c := Catalog{Items: map[string]Item{"a": {Flea: positive(20)}, "b": {}}}
	c.addTask(Task{Identity: Identity{ID: "t1"}, Objectives: []Objective{
		{ID: "find", Count: 1, FIR: true, Items: []string{"a"}}, {ID: "give", Count: 3, Items: []string{"a"}},
		{ID: "skip", Count: 20, Items: []string{"a"}, Optional: true}, {ID: "choice", Count: 4, Items: []string{"a", "b"}},
	}})
	c.addTask(Task{Identity: Identity{ID: "t2"}, Objectives: []Objective{{Count: 4, Items: []string{"a"}}, {Count: 5, Items: []string{"b"}}}})
	for _, n := range []int{1, 2} {
		c.addLevel(Station{Identity: Identity{ID: "s"}}, td.Level{Level: n, ItemRequirements: []td.Ingredient{{Item: "a", Count: 2}}})
	}
	p := db.Progress{Levels: map[string]int{"s": 1}, Inventory: map[string]int{"a": 2}, Done: map[string]int{}, Tasks: map[string]int{}}
	rows := c.Checklist(p, "")
	if len(rows) != 3 || !rows[0].FIR || rows[0].Required != 9 || rows[0].Shortage != 7 || *rows[0].Estimate != 140 || len(rows[0].Sources) != 3 {
		t.Fatalf("summary: %+v", rows)
	}
	if rows[1].Estimate != nil || rows[2].Estimate != nil || len(rows[2].Choices) != 2 || rows[2].Required != 4 {
		t.Fatalf("optional or choice handling: %+v", rows)
	}
	p.Done["task|t1|a"] = 1
	p.Tasks["t2"] = 2
	rows = c.Checklist(p, "")
	if len(rows) != 2 || rows[0].Required != 2 || rows[0].FIR || rows[0].Shortage != 0 || !rows[0].Sources[0].Done {
		t.Fatalf("completed sources: %+v", rows)
	}
	if r := c.Checklist(p, "hideout"); len(r) != 1 || r[0].Required != 2 {
		t.Fatal(r)
	}
	if r := c.Checklist(p, "task"); len(r) != 2 || r[0].Required != 0 {
		t.Fatal(r)
	}
	p.Levels["s"] = 2
	if r := c.Checklist(p, "hideout"); len(r) != 0 {
		t.Fatal(r)
	}
}
