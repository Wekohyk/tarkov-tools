package domain

import (
	"crypto/sha256"
	"fmt"
	"slices"
	"strings"

	"tarkov-toolbox/internal/db"
	td "tarkov-toolbox/internal/tarkovdev"
)

type Source struct {
	Stage   string   `json:"stage,omitempty"`
	Key     string   `json:"key"`
	ID      string   `json:"id"`
	Kind    string   `json:"kind"`
	Title   string   `json:"title"`
	Detail  string   `json:"detail"`
	Item    string   `json:"item"`
	Choices []string `json:"choices,omitempty"`
	Count   int      `json:"count"`
	Level   int      `json:"level,omitempty"`
	FIR     bool     `json:"fir"`
	Done    bool     `json:"done"`
}

type ChecklistItem struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Choices  []string `json:"choices,omitempty"`
	Required int      `json:"required"`
	Owned    int      `json:"owned"`
	Shortage int      `json:"shortage"`
	Estimate *int     `json:"estimate"`
	FIR      bool     `json:"fir"`
	Sources  []Source `json:"sources"`
}

func (c *Catalog) addTask(t Task) {
	perTask := map[string]Source{}
	for _, o := range t.Objectives {
		if o.Optional || o.Count <= 0 || len(o.Items) == 0 {
			continue
		}
		item := o.Items[0]
		var choices []string
		if len(o.Items) > 1 {
			// A find objective and its hand-in can list the same alternatives
			// in different orders. Keep their shared inventory key short and stable.
			choices = slices.Clone(o.Items)
			slices.Sort(choices)
			key := sha256.Sum256([]byte(strings.Join(choices, "\x00")))
			item = fmt.Sprintf("choice:%s:%x", t.ID, key[:12])
		}
		src := Source{Key: "task|" + t.ID + "|" + item, ID: t.ID, Kind: "task", Stage: t.Stage, Title: t.Name, Detail: o.Description, Item: item, Choices: choices, Count: o.Count, FIR: o.FIR}
		if prev, ok := perTask[item]; ok {
			if prev.Count >= src.Count {
				src.Count = prev.Count
				src.Detail = prev.Detail
			}
			src.FIR = prev.FIR || o.FIR
		}
		perTask[item] = src
	}
	for _, s := range perTask {
		c.Requirements = append(c.Requirements, s)
	}
}

func (c *Catalog) addLevel(station Station, l td.Level) {
	perLevel := map[string]Source{}
	for _, v := range l.ItemRequirements {
		if v.Item == "" || v.Count <= 0 {
			continue
		}
		id := string(v.Item)
		prev := perLevel[id]
		perLevel[id] = Source{Key: fmt.Sprintf("hideout|%s|%d|%s", station.ID, l.Level, id), ID: station.ID, Kind: "hideout", Title: station.Name,
			Level: l.Level, Detail: fmt.Sprintf("升级至 %d 级", l.Level), Item: id, Count: prev.Count + int(v.Count), FIR: prev.FIR || v.Attributes.FoundInRaid}
	}
	for _, s := range perLevel {
		c.Requirements = append(c.Requirements, s)
	}
}

func (c *Catalog) Checklist(p db.Progress, filter string) []ChecklistItem {
	byItem := map[string]*ChecklistItem{}
	for _, s := range c.Requirements {
		if filter != "" && filter != s.Kind {
			continue
		}
		if s.Kind == "task" {
			faction := c.Tasks[s.ID].Faction
			if p.Tasks[s.ID] == 2 || p.Tasks[s.ID] == 3 || faction != "" && faction != "Any" && p.Profile.Faction != "" && faction != p.Profile.Faction {
				continue
			}
		}
		if s.Kind == "hideout" && s.Level <= p.Levels[s.ID] {
			continue
		}
		item := byItem[s.Item]
		if item == nil {
			name := first(c.Items[s.Item].Name, s.Item)
			if len(s.Choices) > 0 {
				name = first(s.Detail, "任选物品")
			}
			item = &ChecklistItem{ID: s.Item, Name: name, Choices: s.Choices, Owned: p.Inventory[s.Item]}
			byItem[s.Item] = item
		}
		s.Done = p.Done[s.Key] == 1
		if !s.Done {
			item.Required += s.Count
			item.FIR = item.FIR || s.FIR
		}
		item.Sources = append(item.Sources, s)
	}
	result := make([]ChecklistItem, 0, len(byItem))
	for _, item := range byItem {
		item.Shortage = max(0, item.Required-item.Owned)
		if price := c.Items[item.ID].Flea; price != nil {
			cost := item.Shortage * (*price)
			item.Estimate = &cost
		}
		result = append(result, *item)
	}
	slices.SortFunc(result, func(a, b ChecklistItem) int { return strings.Compare(a.ID, b.ID) })
	return result
}
