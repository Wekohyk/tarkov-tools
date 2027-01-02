package domain

import (
	"fmt"
	"net/url"
	"slices"
	"strings"

	td "tarkov-toolbox/internal/tarkovdev"
)

type PrestigeCondition struct {
	ID           string   `json:"id"`
	Type         string   `json:"type"`
	Description  string   `json:"description"`
	English      string   `json:"english,omitempty"`
	PlayerLevel  int      `json:"playerLevel,omitempty"`
	TaskID       string   `json:"taskId,omitempty"`
	TaskStatus   []string `json:"taskStatus,omitempty"`
	Skill        string   `json:"skill,omitempty"`
	SkillLevel   int      `json:"skillLevel,omitempty"`
	StationID    string   `json:"stationId,omitempty"`
	StationName  string   `json:"stationName,omitempty"`
	StationLevel int      `json:"stationLevel,omitempty"`
	ItemIDs      []string `json:"itemIds,omitempty"`
	ItemName     string   `json:"itemName,omitempty"`
	Count        int      `json:"count,omitempty"`
	FIR          bool     `json:"fir,omitempty"`
}

type PrestigeTier struct {
	ID         string              `json:"id"`
	Level      int                 `json:"level"`
	Name       string              `json:"name"`
	Conditions []PrestigeCondition `json:"conditions"`
	Rewards    []string            `json:"rewards"`
}

func (c *Catalog) makePrestige(p td.Prestige, d *td.Data, traders map[string]Identity) PrestigeTier {
	name := d.TaskText.Text(p.Name, "")
	if name == "" || name == p.Name {
		name = fmt.Sprintf("转生 %d", p.PrestigeLevel)
	}
	tier := PrestigeTier{ID: p.ID, Level: p.PrestigeLevel, Name: name, Conditions: []PrestigeCondition{}, Rewards: []string{}}
	for _, r := range p.Conditions {
		x := PrestigeCondition{ID: r.ID, Type: r.Type}
		x.Description, x.English = d.TaskText.Names(r.Description, r.Description)
		switch r.Type {
		case "playerLevel":
			x.PlayerLevel = r.PlayerLevel
			if x.PlayerLevel == 0 && r.Count > 0 {
				x.PlayerLevel = int(r.Count)
			}
		case "taskStatus":
			x.TaskID, x.TaskStatus = string(r.Task), r.Status
		case "skill":
			x.Skill, x.SkillLevel = r.Skill, r.Level
		case "hideoutStation":
			x.StationID, x.StationLevel = string(r.Station), r.StationLevel
			x.StationName = c.Stations[x.StationID].Name
		case "haveItem":
			for _, id := range r.Items {
				if id != "" {
					x.ItemIDs = append(x.ItemIDs, string(id))
				}
			}
			if len(x.ItemIDs) > 0 {
				x.ItemName = c.Items[x.ItemIDs[0]].Name
			}
			x.Count, x.FIR = int(r.Count), r.FoundInRaid
		}
		tier.Conditions = append(tier.Conditions, x)
	}
	c.formatRewards(p.Rewards, d, traders, func(format string, values ...any) {
		tier.Rewards = append(tier.Rewards, fmt.Sprintf(format, values...))
	})
	return tier
}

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

type TraderRequirement struct {
	Trader  Identity `json:"trader"`
	Type    string   `json:"type"`
	Compare string   `json:"compare"`
	Value   float64  `json:"value"`
}

type OtherRequirement struct {
	Type       string     `json:"type"`
	VariableID string     `json:"variableId"`
	Compare    string     `json:"compare"`
	Value      int        `json:"value"`
	Traders    []Identity `json:"traders"`
}

type StandingReward struct {
	Trader   Identity `json:"trader"`
	Standing float64  `json:"standing"`
}

type Task struct {
	Identity
	Experience         int                 `json:"experience"`
	Faction            string              `json:"faction"`
	Kappa              bool                `json:"kappa"`
	Lightkeeper        bool                `json:"lightkeeper"`
	Restartable        bool                `json:"restartable"`
	DelayMin           int                 `json:"delayMin,omitempty"`
	DelayMax           int                 `json:"delayMax,omitempty"`
	RequiredPrestige   int                 `json:"requiredPrestige,omitempty"`
	TraderRequirements []TraderRequirement `json:"traderRequirements"`
	FailOnTasks        []Dependency        `json:"failOnTasks"`
	OtherRequirements  []OtherRequirement  `json:"otherRequirements"`
	StandingRewards    []StandingReward    `json:"standingRewards"`
	UnlocksTraders     []Identity          `json:"unlocksTraders,omitempty"`
	Stage              string              `json:"stage"`
	StageOrder         int                 `json:"stageOrder"`
	Trader             Identity            `json:"trader"`
	Maps               []Identity          `json:"maps"`
	Level              int                 `json:"level"`
	Wiki               string              `json:"wiki"`
	Objectives         []Objective         `json:"objectives"`
	Prerequisites      []Dependency        `json:"prerequisites"`
	Keys               []string            `json:"keys"`
	Rewards            []string            `json:"rewards"`
}

func (c *Catalog) makeTask(key string, raw td.Task, d *td.Data, traders, maps map[string]Identity) Task {
	t := Task{Identity: named(key, raw.Named, d.TaskText), Level: raw.MinPlayerLevel,
		Maps: []Identity{}, Objectives: []Objective{}, Prerequisites: []Dependency{}, Keys: []string{}, Rewards: []string{}}
	trader := func(ref td.Ref) Identity {
		id := string(ref)
		if n, ok := traders[id]; ok {
			return n
		}
		return Identity{id, id, id}
	}
	t.Trader = trader(raw.Trader)
	t.Experience = raw.Experience
	t.Faction = strings.ToUpper(raw.FactionName)
	if t.Faction != "USEC" && t.Faction != "BEAR" {
		t.Faction = "Any"
	}
	t.Kappa, t.Lightkeeper, t.Restartable = raw.KappaRequired, raw.LightkeeperRequired, raw.Restartable
	t.DelayMin, t.DelayMax = raw.AvailableDelaySecondsMin, raw.AvailableDelaySecondsMax
	for _, p := range d.Prestige {
		if raw.RequiredPrestige != "" && p.ID == string(raw.RequiredPrestige) {
			t.RequiredPrestige = p.PrestigeLevel
			break
		}
	}
	t.TraderRequirements = []TraderRequirement{}
	for _, r := range raw.TraderRequirements {
		t.TraderRequirements = append(t.TraderRequirements, TraderRequirement{trader(r.Trader), r.RequirementType, r.CompareMethod, r.Value})
	}
	t.FailOnTasks = []Dependency{}
	for _, r := range raw.FailConditions {
		if r.Type == "taskStatus" && r.Task != "" {
			t.FailOnTasks = append(t.FailOnTasks, Dependency{string(r.Task), r.Status})
		}
	}
	t.OtherRequirements = []OtherRequirement{}
	for _, r := range raw.OtherRequirements {
		req := OtherRequirement{r.Type, r.VariableID, r.CompareMethod, r.Value, []Identity{}}
		for _, ref := range r.Traders {
			req.Traders = append(req.Traders, trader(ref))
		}
		t.OtherRequirements = append(t.OtherRequirements, req)
	}
	t.StandingRewards = []StandingReward{}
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
	for _, set := range raw.NeededKeys {
		addMap(set.Map)
		names := []string{}
		for _, k := range set.Keys {
			names = append(names, c.rewardItem(k, d))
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
	for _, v := range r.TraderStanding {
		t.StandingRewards = append(t.StandingRewards, StandingReward{trader(v.Trader), v.Standing})
	}
	for _, v := range r.TraderUnlock {
		t.UnlocksTraders = append(t.UnlocksTraders, trader(v))
	}
	c.formatRewards(r, d, traders, reward)
	return t
}

func (c *Catalog) rewardItem(id td.Ref, d *td.Data) string {
	if v, ok := c.Items[string(id)]; ok {
		return v.Name
	}
	if q, ok := d.QuestItems[string(id)]; ok {
		return d.TaskText.Text(q.Name, q.NormalizedName)
	}
	return string(id)
}

func (c *Catalog) formatRewards(r td.Rewards, d *td.Data, traders map[string]Identity, reward func(string, ...any)) {
	for _, v := range r.Items {
		reward("%s × %d", c.rewardItem(v.Item, d), v.Count)
	}
	for _, v := range r.TraderStanding {
		reward("%s 声望 %+.2f", traders[string(v.Trader)].Name, v.Standing)
	}
	for _, v := range r.OfferUnlock {
		reward("%s %d 级可购买 %s", traders[string(v.Trader)].Name, v.Level, c.rewardItem(v.Item, d))
	}
	for _, v := range r.CraftUnlock {
		reward("%s %d 级可制作 %s", c.Stations[string(v.Station)].Name, v.Level, c.rewardItem(v.Item, d))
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
}

// StatusChanges only completes prerequisites that accept completion.
// Alternative branches requiring an active or failed task stay untouched.
func (c *Catalog) StatusChanges(id string, status int, auto, failMutex bool, current map[string]int) map[string]int {
	changes := map[string]int{id: status}
	if failMutex && status == 2 {
		for other, t := range c.Tasks {
			if other == id || current[other] == 2 {
				continue
			}
			for _, edge := range t.FailOnTasks {
				if edge.ID == id && edge.acceptsComplete() {
					changes[other] = 3
					break
				}
			}
		}
	}
	if !auto || (status != 1 && status != 2) {
		return changes
	}
	visited := map[string]bool{}
	var visit func(string)
	visit = func(node string) {
		if visited[node] {
			return
		}
		visited[node] = true
		for _, edge := range c.Tasks[node].Prerequisites {
			if visited[edge.ID] || current[edge.ID] == 3 || changes[edge.ID] == 3 || !edge.acceptsComplete() || slices.Contains(edge.Conditions, "failed") {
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

func (d Dependency) acceptsComplete() bool {
	return len(d.Conditions) == 0 || slices.Contains(d.Conditions, "complete")
}
