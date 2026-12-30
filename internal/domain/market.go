package domain

import (
	"fmt"
	"math"
	"slices"
	"strings"

	td "tarkov-toolbox/internal/tarkovdev"
)

type Identity struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	English string `json:"english"`
}

func named(key string, raw td.Named, translations td.Translations) Identity {
	id := first(raw.ID, key)
	zh, en := translations.Names(raw.Name, first(raw.NormalizedName, raw.Name, id))
	return Identity{id, zh, en}
}

func first(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

type Offer struct {
	Trader string `json:"trader"`
	Price  int    `json:"price"`
	Level  int    `json:"level,omitempty"`
}

type Item struct {
	Identity
	Short   string   `json:"short"`
	ShortEN string   `json:"shortEN"`
	Width   int      `json:"width"`
	Height  int      `json:"height"`
	Base    *int     `json:"base"`
	Flea    *int     `json:"flea"`
	Average *int     `json:"average"`
	PerSlot *float64 `json:"perSlot"`
	Sell    []Offer  `json:"sell"`
	Buy     []Offer  `json:"buy"`
}

func positive(x int) *int {
	if x <= 0 {
		return nil
	}
	return &x
}

func offers(raw []td.Offer, traders map[string]Identity, buy bool) []Offer {
	out := []Offer{}
	for _, o := range raw {
		if o.PriceRUB <= 0 {
			continue
		}
		id := string(o.Trader)
		level := 0
		if buy {
			level = max(1, o.MinTraderLevel)
		}
		out = append(out, Offer{first(traders[id].Name, id, "商人"), o.PriceRUB, level})
	}
	slices.SortStableFunc(out, func(a, b Offer) int {
		if buy {
			return a.Price - b.Price
		}
		return b.Price - a.Price
	})
	return out
}

func MarketItem(key string, raw td.Item, tr td.Translations, traders map[string]Identity) Item {
	item := Item{Identity: named(key, raw.Named, tr), Width: raw.Width, Height: raw.Height, Base: positive(raw.BasePrice),
		Flea: positive(raw.LastLowPrice), Average: positive(raw.Avg24hPrice),
		Sell: offers(raw.SellToTrader, traders, false), Buy: offers(raw.BuyFromTrader, traders, true)}
	item.Short, item.ShortEN = tr.Names(raw.ShortName, item.English)
	if item.Short == "" || raw.ShortName == "" {
		item.Short = item.Name
	}
	if item.Flea == nil {
		item.Flea = item.Average
	}
	best := 0
	if item.Flea != nil {
		best = *item.Flea
	}
	if len(item.Sell) > 0 {
		best = max(best, item.Sell[0].Price)
	}
	if best > 0 && item.Width > 0 && item.Height > 0 {
		v := float64(best) / float64(item.Width*item.Height)
		item.PerSlot = &v
	}
	return item
}

// FleaFee uses the base value and listing value of the entire stack.
func FleaFee(base, price, count int) int {
	if base <= 0 || price <= 0 || count <= 0 {
		return 0
	}
	b, p := float64(base)*float64(count), float64(price)*float64(count)
	a, c := math.Log10(b/p), math.Log10(p/b)
	if p >= b {
		c = math.Pow(c, 1.08)
	} else {
		a = math.Pow(a, 1.08)
	}
	return int(math.RoundToEven(0.05*b*math.Pow(4, a) + 0.05*p*math.Pow(4, c)))
}

type Material struct {
	ID     string `json:"id"`
	Count  int    `json:"count"`
	Tool   bool   `json:"tool"`
	Unit   *int   `json:"unit"`
	Source string `json:"source"`
}

type Profit struct {
	ID       string     `json:"id"`
	Station  string     `json:"station"`
	Level    int        `json:"level"`
	Duration int        `json:"duration"`
	Inputs   []Material `json:"inputs"`
	Output   Material   `json:"output"`
	Cost     *int       `json:"cost"`
	FleaFee  *int       `json:"fleaFee"`
	Revenue  *int       `json:"revenue"`
	Profit   *int       `json:"profit"`
	Hourly   *int       `json:"hourly"`
}

func CalculateCraft(raw td.Craft, items map[string]Item) Profit {
	p := Profit{ID: raw.ID, Station: string(raw.Station), Level: max(raw.Level, 1), Duration: raw.Duration, Inputs: []Material{}}
	cost := 0
	known := true
	for _, i := range raw.RequiredItems {
		if i.Count <= 0 || i.Item == "" {
			continue
		}
		m := Material{ID: string(i.Item), Count: int(i.Count), Tool: i.Attributes.Tool}
		item := items[m.ID]
		if item.Flea != nil {
			m.Unit = item.Flea
			m.Source = "跳蚤市场"
		}
		if len(item.Buy) > 0 && (m.Unit == nil || item.Buy[0].Price < *m.Unit) {
			o := item.Buy[0]
			m.Unit = &o.Price
			m.Source = fmt.Sprintf("%s · %d 级", o.Trader, o.Level)
		}
		if !m.Tool {
			if m.Unit == nil {
				known = false
			} else {
				cost += *m.Unit * m.Count
			}
		}
		p.Inputs = append(p.Inputs, m)
	}
	if known {
		p.Cost = &cost
	}
	out := Material{ID: string(raw.ProductItem.Item), Count: int(raw.ProductItem.Count)}
	item := items[out.ID]
	if len(item.Sell) > 0 && out.Count > 0 {
		best := item.Sell[0]
		out.Unit = &best.Price
		out.Source = best.Trader
		total := best.Price * out.Count
		p.Revenue = &total
	}
	if item.Flea != nil && item.Base != nil && out.Count > 0 {
		fee := FleaFee(*item.Base, *item.Flea, out.Count)
		p.FleaFee = &fee
		net := *item.Flea*out.Count - fee
		if p.Revenue == nil || net >= *p.Revenue {
			p.Revenue = &net
			out.Source = "跳蚤市场"
			out.Unit = item.Flea
		}
	}
	p.Output = out
	if p.Cost != nil && p.Revenue != nil {
		profit := *p.Revenue - cost
		p.Profit = &profit
		if p.Duration > 0 {
			hourly := int(math.RoundToEven(float64(profit) * 3600 / float64(p.Duration)))
			p.Hourly = &hourly
		}
	}
	return p
}
