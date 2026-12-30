package domain

import (
	"cmp"
	"slices"
	"strings"

	td "tarkov-toolbox/internal/tarkovdev"
)

var stages = []string{"s0a", "s0b", "s0c", "s1", "s2", "s3", "s4", "track-btr", "track-lk", "track-ref", "track-fence", "track-fence-repair", "track-icebreaker", "track-pve-light"}
var traderOrder = []string{"prapor", "therapist", "skier", "peacekeeper", "mechanic", "ragman", "jaeger", "fence", "btr-driver", "lightkeeper", "ref"}

func xpStage(xp int) string {
	switch {
	case xp >= 45000:
		return "s3"
	case xp >= 19000:
		return "s2"
	case xp >= 6500:
		return "s1"
	default:
		return "s0c"
	}
}

func mainStage(t Task, variable string) string {
	switch {
	case t.Level == 0 && variable != "":
		return variable
	case t.Level >= 45:
		return "s4"
	case t.Level >= 33:
		return "s3"
	case t.Level >= 17:
		return "s2"
	case t.Level >= 5:
		return "s1"
	case t.Level == 1 && len(t.Maps) == 1 && t.Maps[0].ID == "ground-zero":
		return "s0a"
	case t.Level == 0 && len(t.Prerequisites) == 0 && t.Experience >= 6500:
		return xpStage(t.Experience)
	default:
		return "s0b"
	}
}

func (c *Catalog) assignStages(d *td.Data) {
	names := map[string]string{}
	for k, t := range d.Tasks.Tasks {
		names[first(t.ID, k)] = t.NormalizedName
	}
	trader := func(n Identity) string {
		return first(d.Traders[n.ID].NormalizedName, strings.ToLower(n.English), n.ID)
	}
	children := map[string][]string{}
	pools := map[string][]int{}
	for id, t := range c.Tasks {
		for _, p := range t.Prerequisites {
			if _, ok := c.Tasks[p.ID]; ok {
				children[p.ID] = append(children[p.ID], id)
			}
		}
		for _, r := range t.OtherRequirements {
			if r.Type == "globalVariable" && r.VariableID != "" {
				pools[r.VariableID] = append(pools[r.VariableID], t.Experience)
			}
		}
	}
	tiers := map[string]string{}
	for id, xp := range pools {
		slices.Sort(xp)
		tiers[id] = xpStage((xp[(len(xp)-1)/2] + xp[len(xp)/2]) / 2)
	}
	thresholds := map[string]int{}
	tracks := map[string]string{}
	for id, t := range c.Tasks {
		name := names[id]
		variable := ""
		for _, r := range t.OtherRequirements {
			if r.Type == "globalVariable" && tiers[r.VariableID] != "" {
				variable = max(variable, tiers[r.VariableID])
				thresholds[id] = max(thresholds[id], r.Value)
			}
		}
		t.Stage = mainStage(t, variable)
		if name == "collector" {
			t.Stage = "s3"
		}
		c.Tasks[id] = t
		switch {
		case c.Mode == "pve" && strings.HasPrefix(name, "to-the-light-"):
			tracks[id] = "track-pve-light"
		case strings.HasPrefix(name, "make-amends"):
			tracks[id] = "track-fence-repair"
		case trader(t.Trader) == "ref" || slices.ContainsFunc(t.UnlocksTraders, func(n Identity) bool { return trader(n) == "ref" }):
			tracks[id] = "track-ref"
		case name == "information-source":
			tracks[id] = "track-lk"
		case name == "establish-contact":
			tracks[id] = "track-fence"
		case name != "sensory-analysis-part-2" && (trader(t.Trader) == "btr-driver" || btrLink(name)):
			tracks[id] = "track-btr"
		case t.Level == 0 && variable == "" && len(t.Prerequisites) == 0 && len(t.Maps) == 1 && t.Maps[0].ID == "icebreaker":
			tracks[id] = "track-icebreaker"
		}
		for _, r := range t.TraderRequirements {
			if trader(r.Trader) == "fence" && r.Type == "reputation" {
				if r.Value < 0 && (r.Compare == "<" || r.Compare == "<=") {
					tracks[id] = "track-fence-repair"
				}
				if r.Value >= 4 && (r.Compare == ">=" || r.Compare == ">") {
					tracks[id] = "track-fence"
				}
			}
		}
	}
	// Propagate from named roots without crossing other tracks or the Labyrinth gate.
	for _, track := range stages[7:] {
		var queue []string
		for id, v := range tracks {
			if v == track {
				queue = append(queue, id)
			}
		}
		for len(queue) > 0 {
			id := queue[0]
			queue = queue[1:]
			next := children[id]
			if track == "track-ref" {
				next = slices.Clone(next)
				for _, p := range c.Tasks[id].Prerequisites {
					next = append(next, p.ID)
				}
			}
			for _, child := range next {
				if _, ok := c.Tasks[child]; !ok || tracks[child] != "" || names[child] == "collector" || track == "track-btr" && names[child] == "sensory-analysis-part-2" {
					continue
				}
				tracks[child] = track
				queue = append(queue, child)
			}
		}
	}
	for id, stage := range tracks {
		t := c.Tasks[id]
		t.Stage = stage
		c.Tasks[id] = t
	}
	c.orderTasks(children, thresholds, names, trader)
}

func btrLink(name string) bool {
	switch name {
	case "a-helping-hand", "the-higher-they-fly", "forge-a-friendship", "another-shipping-delay", "simple-side-job", "order-from-outside":
		return true
	}
	return strings.HasPrefix(name, "shipping-delay")
}

func (c *Catalog) orderTasks(children map[string][]string, thresholds map[string]int, names map[string]string, trader func(Identity) string) {
	pending := map[string]int{}
	depth := map[string]int{}
	priority := map[string]int{}
	for id, t := range c.Tasks {
		pending[id] = 0
		priority[id] = slices.Index(traderOrder, trader(t.Trader))
		if priority[id] < 0 {
			priority[id] = len(traderOrder)
		}
	}
	for _, ids := range children {
		for _, id := range ids {
			pending[id]++
		}
	}
	rank := func(id string) int {
		if names[id] == "collector" {
			return 2*slices.Index(stages, "s3") + 1
		}
		return 2 * slices.Index(stages, c.Tasks[id].Stage)
	}
	weight := func(id string) int {
		if v, ok := thresholds[id]; ok {
			return v
		}
		return depth[id]
	}
	compare := func(a, b string) int {
		x, y := c.Tasks[a], c.Tasks[b]
		return cmp.Or(cmp.Compare(rank(a), rank(b)), cmp.Compare(x.Level, y.Level), cmp.Compare(weight(a), weight(b)), cmp.Compare(priority[a], priority[b]), strings.Compare(x.Name, y.Name), strings.Compare(a, b))
	}
	// Kahn's algorithm with stable tie breaking. A malformed cycle must not
	// prevent the remaining catalog from receiving a deterministic order.
	var ready []string
	for id, n := range pending {
		if n == 0 {
			ready = append(ready, id)
		}
	}
	for order := 1; len(pending) > 0; order++ {
		if len(ready) == 0 {
			best := ""
			for id := range pending {
				if best == "" || compare(id, best) < 0 {
					best = id
				}
			}
			ready = append(ready, best)
		}
		id := slices.MinFunc(ready, compare)
		i := slices.Index(ready, id)
		ready[i] = ready[len(ready)-1]
		ready = ready[:len(ready)-1]
		delete(pending, id)
		t := c.Tasks[id]
		t.StageOrder = order
		c.Tasks[id] = t
		for _, child := range children[id] {
			if _, ok := pending[child]; !ok {
				continue
			}
			depth[child] = max(depth[child], depth[id]+1)
			v := c.Tasks[child]
			if names[child] != "collector" && strings.HasPrefix(t.Stage, "s") && strings.HasPrefix(v.Stage, "s") && rank(child) < rank(id) {
				v.Stage = t.Stage
				c.Tasks[child] = v
			}
			pending[child]--
			if pending[child] == 0 {
				ready = append(ready, child)
			}
		}
	}
}
