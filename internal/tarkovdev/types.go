// Package tarkovdev reads the small subset of each public JSON resource
// needed by the handbook. Only these fields are serialized into the cache.
package tarkovdev

import (
	"encoding/json"
	"math"
	"strings"
)

type Ref string

func (r *Ref) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '{' {
		var x struct{ ID string }
		if err := json.Unmarshal(b, &x); err != nil {
			return err
		}
		*r = Ref(x.ID)
		return nil
	}
	var id string
	if err := json.Unmarshal(b, &id); err != nil {
		return err
	}
	*r = Ref(id)
	return nil
}

type Named struct{ ID, Name, NormalizedName string }

type Offer struct {
	Trader                   Ref
	PriceRUB, MinTraderLevel int
}

type Item struct {
	Named
	ShortName                                           string
	Width, Height, BasePrice, LastLowPrice, Avg24hPrice int
	SellToTrader, BuyFromTrader                         []Offer
}

type Position struct{ X, Y, Z *float64 }

type Point struct {
	ID, Name, Description, Faction, LockType, SwitchType string
	Key, Map                                             Ref
	NeedsPower                                           bool
	Position                                             Position
}

type Map struct {
	Named
	Extracts, Transits, Locks, Switches []Point
}

type Objective struct {
	ID, Description, Type string
	Count                 int
	FoundInRaid, Optional bool
	Items, Maps           []Ref
	Zones                 []Point
}

type Requirement struct {
	Task   Ref
	Status []string
}

type Keys struct {
	Map  Ref
	Keys []Ref
}

type Rewards struct {
	Items          []Ingredient
	TraderStanding []struct {
		Trader   Ref
		Standing float64
	}
	OfferUnlock []struct {
		Trader, Item Ref
		Level        int
	}
	CraftUnlock []struct {
		Station, Item Ref
		Level         int
	}
	TraderUnlock     []Ref
	SkillLevelReward []struct {
		Skill string
		Level int
	}
	Customization []struct {
		Named
		CustomizationTypeName string
	}
	Achievement []Ref
}

type TraderLevel struct {
	Level               int     `json:"level"`
	RequiredPlayerLevel int     `json:"requiredPlayerLevel"`
	RequiredReputation  float64 `json:"requiredReputation"`
	RequiredCommerce    int     `json:"requiredCommerce"`
}

type Trader struct {
	Named
	Currency Ref           `json:"currency,omitempty"`
	Levels   []TraderLevel `json:"levels,omitempty"`
}

type TraderRequirement struct {
	RequirementType, CompareMethod string
	Value                          float64
	Trader                         Ref
}

type FailCondition struct {
	Type   string
	Task   Ref
	Status []string
}

type OtherRequirement struct {
	Type, CompareMethod string
	VariableID          string `json:"variableId"`
	Value               int
	Traders             []Ref
}

type PrestigeCondition struct {
	ID, Description, Type string
	Optional              bool
	PlayerLevel           int
	Task                  Ref
	Status                []string
	Skill                 string
	Level                 int
	Station               Ref
	StationLevel          int
	Items                 []Ref
	Count                 Quantity
	FoundInRaid           bool
}

type Prestige struct {
	Name          string
	Conditions    []PrestigeCondition
	Rewards       Rewards
	ID            string
	PrestigeLevel int
}

type Task struct {
	FactionName                                        string
	KappaRequired, LightkeeperRequired, Restartable    bool
	AvailableDelaySecondsMin, AvailableDelaySecondsMax int
	RequiredPrestige                                   Ref
	TraderRequirements                                 []TraderRequirement
	FailConditions                                     []FailCondition
	OtherRequirements                                  []OtherRequirement
	StartRewards                                       Rewards
	Named
	Trader, Map                Ref
	WikiLink                   string
	MinPlayerLevel, Experience int
	TaskRequirements           []Requirement
	Objectives                 []Objective
	NeededKeys                 []Keys
	FinishRewards              Rewards
}

type Attributes struct{ Tool, FoundInRaid bool }

func (a *Attributes) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '[' {
		var rows []struct {
			Name  string
			Value json.RawMessage
		}
		if err := json.Unmarshal(b, &rows); err != nil {
			return err
		}
		for _, v := range rows {
			yes := strings.EqualFold(strings.Trim(string(v.Value), "\""), "true")
			switch v.Name {
			case "foundInRaid":
				a.FoundInRaid = yes
			case "tool":
				a.Tool = yes
			}
		}
		return nil
	}
	type attrs Attributes
	return json.Unmarshal(b, (*attrs)(a))
}

// The source also uses fractions for partially consumed materials.
type Quantity int

func (n *Quantity) UnmarshalJSON(b []byte) error {
	var v float64
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*n = Quantity(math.RoundToEven(v))
	return nil
}

type Ingredient struct {
	Item       Ref
	Count      Quantity
	Attributes Attributes
}

type Craft struct {
	ID              string
	Station         Ref
	Level, Duration int
	RequiredItems   []Ingredient
	ProductItem     Ingredient
}

type Level struct {
	Level            int
	ItemRequirements []Ingredient
}

type Station struct {
	Named
	Levels []Level
}

type Translations struct{ ZH, EN map[string]string }

func (t Translations) Names(key, fallback string) (string, string) {
	en := strings.TrimSpace(t.EN[key])
	if en == "" {
		en = fallback
	}
	if en == "" {
		en = key
	}
	zh := strings.TrimSpace(t.ZH[key])
	if zh == "" || zh == key && en != key {
		zh = en
	}
	return zh, en
}

func (t Translations) Text(key, fallback string) string { zh, _ := t.Names(key, fallback); return zh }

type Items struct{ Items map[string]Item }

type Tasks struct {
	Prestige                 []Prestige
	Tasks                    map[string]Task
	QuestItems, Achievements map[string]Named
}

type Maps struct{ Maps map[string]Map }

type Data struct {
	Items
	Tasks
	Maps
	Traders                                              map[string]Trader
	Hideout                                              map[string]Station
	Crafts                                               []Craft
	ItemText, TaskText, MapText, TraderText, StationText Translations
	Updated                                              map[string]int64
	Issues                                               map[string]string
	Missing, Stale                                       []string
}
