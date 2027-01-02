// Package domain converts public resource snapshots to read-only, localized
// reference data. All user progress is supplied explicitly by the caller.
package domain

import (
	"cmp"
	"slices"
	"strings"
	"time"

	td "tarkov-toolbox/internal/tarkovdev"
)

type Station struct {
	Identity
	MaxLevel int `json:"maxLevel"`
}

type TraderLevel = td.TraderLevel

type Trader struct {
	Identity
	Levels []TraderLevel `json:"levels"`
}

type Catalog struct {
	Traders      map[string]Trader   `json:"traders"`
	Mode         string              `json:"mode"`
	UpdatedAt    int64               `json:"updatedAt"`
	Expires      time.Time           `json:"-"`
	Missing      []string            `json:"missing"`
	Stale        []string            `json:"stale"`
	Issues       map[string]string   `json:"issues,omitempty"`
	Items        map[string]Item     `json:"items"`
	Prestiges    []PrestigeTier      `json:"prestiges,omitempty"`
	Tasks        map[string]Task     `json:"tasks"`
	Stations     map[string]Station  `json:"stations"`
	Crafts       []Profit            `json:"crafts"`
	Markers      map[string][]Marker `json:"markers"`
	Requirements []Source            `json:"-"`
}

func Build(mode string, d *td.Data, atlas *Atlas) *Catalog {
	c := &Catalog{Mode: mode, UpdatedAt: d.Updated[mode+"/items"], Missing: d.Missing, Stale: d.Stale, Issues: d.Issues,
		Traders: map[string]Trader{}, Items: map[string]Item{}, Tasks: map[string]Task{}, Stations: map[string]Station{}, Crafts: []Profit{}, Markers: map[string][]Marker{}}
	for _, stamp := range d.Updated {
		expiry := time.Unix(stamp, 0).Add(td.TTL)
		if c.Expires.IsZero() || expiry.Before(c.Expires) {
			c.Expires = expiry
		}
	}
	if len(d.Missing)+len(d.Stale) > 0 {
		c.Expires = time.Now().Add(time.Minute)
	}
	traders := map[string]Identity{}
	for k, t := range d.Traders {
		n := named(k, t.Named, d.TraderText)
		traders[n.ID] = n
		levels := append([]TraderLevel{}, t.Levels...)
		slices.SortFunc(levels, func(a, b TraderLevel) int { return cmp.Compare(a.Level, b.Level) })
		c.Traders[n.ID] = Trader{n, levels}
	}
	for k, i := range d.Items.Items {
		item := MarketItem(k, i, d.ItemText, traders)
		c.Items[item.ID] = item
	}
	for k, s := range d.Hideout {
		station := Station{Identity: named(k, s.Named, d.StationText)}
		for _, l := range s.Levels {
			station.MaxLevel = max(station.MaxLevel, l.Level)
			c.addLevel(station, l)
		}
		c.Stations[station.ID] = station
	}
	for _, craft := range d.Crafts {
		if craft.ID == "" || craft.Station == "" || craft.ProductItem.Item == "" || craft.ProductItem.Count <= 0 {
			continue
		}
		c.Crafts = append(c.Crafts, CalculateCraft(craft, c.Items))
	}
	maps := map[string]Identity{}
	for k, m := range d.Maps.Maps {
		n := named(k, m.Named, d.MapText)
		n.ID = canonical(first(m.NormalizedName, n.ID))
		maps[k] = n
		maps[first(m.ID, k)] = n
		if _, exists := maps[n.ID]; !exists || m.NormalizedName == n.ID {
			maps[n.ID] = n
		}
	}
	for k, t := range d.Tasks.Tasks {
		task := c.makeTask(k, t, d, traders, maps)
		c.Tasks[task.ID] = task
	}
	for _, p := range d.Prestige {
		c.Prestiges = append(c.Prestiges, c.makePrestige(p, d, traders))
	}
	slices.SortFunc(c.Prestiges, func(a, b PrestigeTier) int { return cmp.Compare(a.Level, b.Level) })
	c.assignStages(d)
	for _, task := range c.Tasks {
		c.addTask(task)
	}
	slices.SortFunc(c.Requirements, func(a, b Source) int { return strings.Compare(a.Key, b.Key) })
	c.buildMarkers(d, atlas, maps)
	return c
}

// The offline configuration and the live catalog use the same layer keys.
func mapGroup(mapID, style, layerID string) string {
	return mapID + "/" + style + "/" + layerID
}
