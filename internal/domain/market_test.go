package domain

import (
	"testing"

	td "tarkov-toolbox/internal/tarkovdev"
)

func TestFleaFee(t *testing.T) {
	for _, tc := range []struct{ base, list, count, want int }{
		{1000, 1000, 2, 200}, {1000, 2300, 3, 639}, {4500, 1234, 2, 1003}, {17500, 61234, 5, 33453},
		{0, 1000, 2, 0}, {1000, 0, 2, 0}, {1000, 1000, -1, 0}, {5, 5, 1, 0},
	} {
		if got := FleaFee(tc.base, tc.list, tc.count); got != tc.want {
			t.Errorf("FleaFee(%d, %d, %d) = %d, want %d", tc.base, tc.list, tc.count, got, tc.want)
		}
	}
}

func TestMarket(t *testing.T) {
	tr := td.Translations{ZH: map[string]string{"item": "螺栓"}, EN: map[string]string{"item": "Bolts", "short": "Bolt"}}
	raw := td.Item{Named: td.Named{Name: "item"}, ShortName: "short", LastLowPrice: -1, Avg24hPrice: 1234, Width: 2, Height: 3,
		SellToTrader:  []td.Offer{{PriceRUB: 0}, {Trader: "a", PriceRUB: 500}, {Trader: "b", PriceRUB: 1503}},
		BuyFromTrader: []td.Offer{{PriceRUB: -7}, {Trader: "b", PriceRUB: 1800}, {Trader: "a", PriceRUB: 1300, MinTraderLevel: 3}}}
	item := MarketItem("i", raw, tr, map[string]Identity{"a": {Name: "商人甲"}})
	if item.ID != "i" || item.Name != "螺栓" || item.English != "Bolts" || item.Short != "Bolt" || item.ShortEN != "Bolt" {
		t.Fatalf("translations: %+v", item)
	}
	if *item.Flea != 1234 || *item.PerSlot != 250.5 || len(item.Sell) != 2 || item.Sell[0].Price != 1503 || len(item.Buy) != 2 || item.Buy[0] != (Offer{"商人甲", 1300, 3}) {
		t.Fatalf("offers: %+v", item)
	}
	raw.LastLowPrice = 1700
	if got := MarketItem("i", raw, tr, nil); *got.Flea != 1700 || *got.PerSlot != 1700.0/6 {
		t.Fatalf("low price ignored: %+v", got)
	}
	unknown := MarketItem("i", td.Item{}, tr, nil)
	if unknown.Flea != nil || unknown.PerSlot != nil || unknown.Base != nil || unknown.Average != nil {
		t.Fatalf("absent prices must be null: %+v", unknown)
	}
}

func TestCraftEconomics(t *testing.T) {
	craft := td.Craft{ID: "c", Station: "s", Level: 2, Duration: 7200, ProductItem: td.Ingredient{Item: "out", Count: 2},
		RequiredItems: []td.Ingredient{{Item: "mat", Count: 3}, {Item: "free", Count: 1, Attributes: td.Attributes{Tool: true}}}}
	output := Item{Base: positive(1000), Flea: positive(1000), Sell: []Offer{{Trader: "seller", Price: 750}}}
	items := map[string]Item{"out": output, "mat": {Flea: positive(310), Buy: []Offer{{Trader: "buyer", Price: 200, Level: 2}}}}
	p := CalculateCraft(craft, items)
	if *p.Cost != 600 || *p.FleaFee != 200 || *p.Revenue != 1800 || *p.Profit != 1200 || *p.Hourly != 600 || p.Output.Source != "跳蚤市场" || len(p.Inputs) != 2 || !p.Inputs[1].Tool || p.Inputs[1].Unit != nil {
		t.Fatalf("craft %+v", p)
	}
	output.Sell[0].Price = 950
	items["mat"] = Item{Flea: positive(700), Buy: []Offer{{Price: 900}}}
	p = CalculateCraft(craft, items)
	if *p.Revenue != 1900 || p.Output.Source != "seller" || *p.Profit != -200 || *p.Hourly != -100 || p.Inputs[0].Source != "跳蚤市场" {
		t.Fatalf("trader sale: %+v", p)
	}
	delete(items, "mat")
	p = CalculateCraft(craft, items)
	if p.Cost != nil || p.Profit != nil || p.Hourly != nil || p.Revenue == nil {
		t.Fatal("missing input generated a profit")
	}
	items["out"] = Item{Flea: positive(500)}
	p = CalculateCraft(craft, items)
	if p.Revenue != nil || p.FleaFee != nil || p.Profit != nil {
		t.Fatal("missing base price generated a sale")
	}
}
