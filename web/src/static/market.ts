import type { Item, Identity, Craft, Material } from '../types.ts'
import { roundToEven, attributes, ref, first, type RawCraft, type RawItem, type Text } from './wire.ts'

export function marketItem(key: string, row: RawItem, tr: Text, traders: Record<string, Identity>): Item {
  const identity = tr.named(key, row),
    short = tr.names(row.shortName, identity.english)
  const offers = (rows: RawItem['sellToTrader'], buy = false) =>
    (rows ?? [])
      .filter((o) => o.priceRUB > 0)
      .map((o) => {
        const id = ref(o.trader)
        return {
          trader: first(traders[id]?.name, id, '商人'),
          price: o.priceRUB,
          ...(buy && { level: Math.max(1, o.minTraderLevel || 0) }),
        }
      })
      .sort((a, b) => (buy ? a.price - b.price : b.price - a.price))
  const sell = offers(row.sellToTrader),
    buy = offers(row.buyFromTrader, true)
  const average = row.avg24hPrice > 0 ? row.avg24hPrice : null,
    flea = row.lastLowPrice > 0 ? row.lastLowPrice : average
  const best = Math.max(flea ?? 0, sell[0]?.price ?? 0),
    width = row.width || 0,
    height = row.height || 0
  return {
    ...identity,
    short: (row.shortName && short.name) || identity.name,
    shortEN: short.english,
    width,
    height,
    base: row.basePrice > 0 ? row.basePrice : null,
    flea,
    average,
    perSlot: best && width > 0 && height > 0 ? best / (width * height) : null,
    sell,
    buy,
  }
}
export function fleaFee(base: number, price: number, count: number) {
  if (base <= 0 || price <= 0 || count <= 0) return 0
  const b = base * count,
    p = price * count
  let a = Math.log10(b / p),
    c = Math.log10(p / b)
  if (p >= b) c = c ** 1.08
  else a = a ** 1.08
  return roundToEven(0.05 * b * 4 ** a + 0.05 * p * 4 ** c)
}
export function calculateCraft(raw: RawCraft, items: Record<string, Item>): Craft {
  const inputs: Material[] = []
  let cost: number | null = 0
  for (const i of raw.requiredItems ?? []) {
    const id = ref(i.item),
      count = roundToEven(i.count),
      tool = !!attributes(i.attributes).tool
    if (!id || count <= 0) continue
    const item = items[id],
      offer = item?.buy?.[0]
    let unit = item?.flea ?? null,
      source = unit ? '跳蚤市场' : ''
    if (offer && (unit === null || offer.price < unit)) {
      unit = offer.price
      source = offer.trader + ' · ' + offer.level + ' 级'
    }
    if (!tool && cost !== null) cost = unit === null ? null : cost + unit * count
    inputs.push({ id, count, tool, unit, source })
  }
  const id = ref(raw.productItem.item),
    count = roundToEven(raw.productItem.count),
    item = items[id],
    sell = item?.sell?.[0]
  const output: Material = { id, count, tool: false, unit: null, source: '' }
  let revenue: number | null = null,
    fee: number | null = null
  if (sell && count > 0) {
    output.unit = sell.price
    output.source = sell.trader
    revenue = sell.price * count
  }
  if (item?.flea && item.base && count > 0) {
    fee = fleaFee(item.base, item.flea, count)
    const net = item.flea * count - fee
    if (revenue === null || net >= revenue) {
      revenue = net
      output.unit = item.flea
      output.source = '跳蚤市场'
    }
  }
  const profit = cost !== null && revenue !== null ? revenue - cost : null,
    duration = raw.duration || 0
  return {
    id: raw.id,
    station: ref(raw.station),
    level: Math.max(1, raw.level || 0),
    duration,
    inputs,
    output,
    cost,
    fleaFee: fee,
    revenue,
    profit,
    hourly: profit !== null && duration > 0 ? roundToEven((profit * 3600) / duration) : null,
  }
}
