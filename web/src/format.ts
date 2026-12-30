import type { Item, Price } from './types'

export const number = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
export const money = (n: Price | undefined) => (n == null ? '—' : number(n) + ' ₽')
export const amount = (p: Price) => (p !== null && p > 0 ? '+' + money(p) : money(p))
export function duration(seconds: number) {
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = seconds % 60
  return [h && h + ' 时', m && m + ' 分', s && s + ' 秒'].filter(Boolean).join(' ') || '—'
}
export const match = (q: string, ...values: (string | undefined)[]) =>
  !q.trim() || values.some((v) => v?.toLowerCase().includes(q.trim().toLowerCase()))
export const matchesItem = (item: Item | undefined, q: string) =>
  !!item && match(q, item.name, item.short, item.english, item.shortEN, item.id)
export function comparePrice(a: Price, b: Price, desc: boolean) {
  return a === b ? 0 : a === null ? 1 : b === null ? -1 : desc ? b - a : a - b
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
export const cacheTime = (timestamp: number) => dateFormat.format(timestamp * 1000)
