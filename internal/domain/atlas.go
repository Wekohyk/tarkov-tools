package domain

import (
	"strings"
	"unicode"

	"tarkov-toolbox/internal/assets"
	"tarkov-toolbox/internal/mapdata"
)

type (
	MapSpec        = mapdata.MapSpec
	MapStyle       = mapdata.MapStyle
	MapLayer       = mapdata.MapLayer
	MapAttribution = mapdata.MapAttribution
	FocusBounds    = mapdata.FocusBounds
	// Keep the original Go names available to callers.
	Style = MapStyle
	Layer = MapLayer
)

type Atlas struct {
	*mapdata.Index
	Landmarks map[string][]Landmark
	rules     map[string]Rule
}

type Rule struct{ Key, Availability, UseLimit, Conditions, FactionOverride string }

func LoadAtlas() (*Atlas, error) {
	maps, err := mapdata.Load()
	if err != nil {
		return nil, err
	}
	a := &Atlas{Index: maps, rules: map[string]Rule{}, Landmarks: map[string][]Landmark{}}
	if err := a.loadLandmarks(); err != nil {
		return nil, err
	}
	var requirements struct {
		StandardExtractKeys []string
		Rules               []Rule
	}
	if err := assets.ReadData("extraction-requirements", &requirements); err != nil {
		return nil, err
	}
	for _, r := range requirements.Rules {
		a.rules[normalize(r.Key)] = r
	}
	for _, key := range requirements.StandardExtractKeys {
		a.rules[normalize(key)] = Rule{Availability: "固定开放", UseLimit: "可重复使用", Conditions: "无额外物品或操作要求，仍须出现在本局撤离列表中。"}
	}
	return a, nil
}

func normalize(s string) string {
	s = strings.ReplaceAll(s, "撤离点", "")
	return strings.Map(func(r rune) rune {
		switch r {
		case '（':
			return '('
		case '）':
			return ')'
		}
		if unicode.IsSpace(r) {
			return -1
		}
		return unicode.ToLower(r)
	}, s)
}

// The public service occasionally changes the display name of an exit.
// Match its map-specific resource key to the label used by the bundled rules.
// Distinct exits and faction-specific variants keep their own requirements.
var exitLabels = map[string]string{
	"customs|ex_customs_scav_gasstation":      "老加油站",
	"ground-zero|Sniper_exit":                 "Mira大道",
	"ground-zero|Unity_free_exit":             "Emercom检查点",
	"interchange|ex_interchange_pmc_auto":     "发电站",
	"interchange|ex_interchange_pmc_emercom":  "Emercom检查点",
	"interchange|ex_interchange_scav_emercom": "Emercom检查点",
	"lighthouse|Nothern_Checkpoint":           "北部检查点",
	"reserve|Exit4":                           "检查点围墙",
	"shoreline|Smugglers_Trail_coop":          "走私者的通道(合作)",
	"streets-of-tarkov|E9_sniper":             "Klimov大街(УлицаКлимова)",
	"streets-of-tarkov|E7_car":                "Primorsky大道出租车载具",
	"streets-of-tarkov|scav_e8":               "Klimov交易中心",
	"the-lab|lab_Hangar_Gate":                 "车库大门",
	"woods|wood_sniper_exit":                  "输电通道",
}

func (a *Atlas) rule(mapID, label, faction string) Rule {
	name := normalize(label)
	if mapID == "customs" && name == "zb-1013" {
		name = "zb-013"
	}
	prefix := mapID + "|" + name + "|"
	for _, f := range []string{strings.ToLower(faction), "*", "shared"} {
		if rule, ok := a.rules[prefix+f]; ok {
			return rule
		}
	}
	return Rule{}
}

func canonical(slug string) string {
	switch slug {
	case "ground-zero-21":
		return "ground-zero"
	case "night-factory":
		return "factory"
	}
	return slug
}
