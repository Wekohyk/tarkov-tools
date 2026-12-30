package domain

import (
	"fmt"
	"net/url"
	"slices"
	"strings"

	td "tarkov-toolbox/internal/tarkovdev"
)

type Dependency struct {
	ID         string   `json:"id"`
	Conditions []string `json:"conditions"`
}

type Objective struct {
	ID          string   `json:"id"`
	Description string   `json:"description"`
	English     string   `json:"english"`
	Optional    bool     `json:"optional"`
	FIR         bool     `json:"fir"`
	Count       int      `json:"count"`
	Items       []string `json:"items"`
}

type Task struct {
	Identity
	Trader        Identity     `json:"trader"`
	Maps          []Identity   `json:"maps"`
	Level         int          `json:"level"`
	Wiki          string       `json:"wiki"`
	Objectives    []Objective  `json:"objectives"`
	Prerequisites []Dependency `json:"prerequisites"`
	Keys          []string     `json:"keys"`
	Rewards       []string     `json:"rewards"`
}

func (c *Catalog) makeTask(key string, raw td.Task, d *td.Data, traders, maps map[string]Identity) Task {
	t := Task{Identity: named(key, raw.Named, d.TaskText), Trader: traders[string(raw.Trader)], Level: raw.MinPlayerLevel,
		Maps: []Identity{}, Objectives: []Objective{}, Prerequisites: []Dependency{}, Keys: []string{}, Rewards: []string{}}
	if t.Trader.ID == "" {
		id := string(raw.Trader)
		t.Trader = Identity{id, id, id}
	}
	if u, err := url.Parse(raw.WikiLink); err == nil && u.Scheme == "https" && u.User == nil &&
		(strings.HasSuffix(u.Hostname(), ".fandom.com") || strings.HasSuffix(u.Hostname(), ".wiki.gg")) {
		t.Wiki = u.String()
	}
	seen := map[string]bool{}
	addMap := func(id td.Ref) {
		if id == "" {
			return
		}
		m, ok := maps[string(id)]
		if !ok {
			m = Identity{string(id), string(id), string(id)}
		}
		if !seen[m.ID] {
			seen[m.ID] = true
			t.Maps = append(t.Maps, m)
		}
	}
	addMap(raw.Map)
	for _, r := range raw.TaskRequirements {
		if r.Task != "" {
			t.Prerequisites = append(t.Prerequisites, Dependency{string(r.Task), r.Status})
		}
	}
	for index, o := range raw.Objectives {
		for _, m := range o.Maps {
			addMap(m)
		}
		for _, z := range o.Zones {
			addMap(z.Map)
		}
		desc, en := d.TaskText.Names(o.Description, first(o.Description, o.Type))
		obj := Objective{ID: first(o.ID, fmt.Sprint(index)), Description: desc, English: en, Optional: o.Optional, FIR: o.FoundInRaid, Count: o.Count, Items: []string{}}
		for _, id := range o.Items {
			if id != "" && !slices.Contains(obj.Items, string(id)) {
				obj.Items = append(obj.Items, string(id))
			}
		}
		t.Objectives = append(t.Objectives, obj)
	}
	itemName := func(id td.Ref) string {
		if v, ok := c.Items[string(id)]; ok {
			return v.Name
		}
		if q, ok := d.QuestItems[string(id)]; ok {
			return d.TaskText.Text(q.Name, q.NormalizedName)
		}
		return string(id)
	}
	for _, set := range raw.NeededKeys {
		addMap(set.Map)
		names := []string{}
		for _, k := range set.Keys {
			names = append(names, itemName(k))
		}
		if len(names) > 0 {
			t.Keys = append(t.Keys, strings.TrimSpace(maps[string(set.Map)].Name+"  "+strings.Join(names, " / ")))
		}
	}
	reward := func(format string, values ...any) { t.Rewards = append(t.Rewards, fmt.Sprintf(format, values...)) }
	if raw.Experience > 0 {
		reward("经验 +%d", raw.Experience)
	}
	r := raw.FinishRewards
	for _, v := range r.Items {
		reward("%s × %d", itemName(v.Item), v.Count)
	}
	for _, v := range r.TraderStanding {
		reward("%s 声望 %+.2f", traders[string(v.Trader)].Name, v.Standing)
	}
	for _, v := range r.OfferUnlock {
		reward("%s %d 级可购买 %s", traders[string(v.Trader)].Name, v.Level, itemName(v.Item))
	}
	for _, v := range r.CraftUnlock {
		reward("%s %d 级可制作 %s", c.Stations[string(v.Station)].Name, v.Level, itemName(v.Item))
	}
	for _, v := range r.SkillLevelReward {
		reward("%s +%d 级", v.Skill, v.Level)
	}
	for _, v := range r.TraderUnlock {
		reward("解锁商人 %s", traders[string(v)].Name)
	}
	for _, v := range r.Customization {
		label := d.TaskText.Text(v.Name, v.NormalizedName)
		if label == "" || label == v.ID+" Name" {
			label = d.TaskText.Text(v.CustomizationTypeName, "未命名外观")
		}
		reward("外观 · %s", label)
	}
	for _, v := range r.Achievement {
		a := d.Achievements[string(v)]
		reward("成就 · %s", d.TaskText.Text(a.Name, first(a.NormalizedName, string(v))))
	}
	return t
}

// StatusChanges only completes prerequisites that accept completion.
// Alternative branches requiring an active or failed task stay untouched.
func (c *Catalog) StatusChanges(id string, status int, auto bool) map[string]int {
	changes := map[string]int{id: status}
	if !auto || status == 0 {
		return changes
	}
	visited := map[string]bool{}
	var visit func(string)
	visit = func(current string) {
		if visited[current] {
			return
		}
		visited[current] = true
		for _, edge := range c.Tasks[current].Prerequisites {
			if visited[edge.ID] || len(edge.Conditions) > 0 && !slices.Contains(edge.Conditions, "complete") {
				continue
			}
			if _, ok := c.Tasks[edge.ID]; !ok {
				continue
			}
			changes[edge.ID] = 2
			visit(edge.ID)
		}
	}
	visit(id)
	return changes
}
