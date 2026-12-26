import { ApiError } from './api.ts'
import {
  boolean,
  get,
  invalid,
  list,
  metrics,
  nullable,
  object,
  pathFor,
  scope,
  text,
  validateWindow,
  type Dataset,
  type Window,
} from './data-client.ts'

export const productLimits = [10, 25, 50, 100] as const
export type ProductLimit = (typeof productLimits)[number]

export function fetchProducts(
  base: string,
  selected: Dataset,
  window: Window,
  limit: ProductLimit,
  signal?: AbortSignal,
) {
  if (validateWindow(window) || !productLimits.includes(limit))
    throw new ApiError('Invalid product filters.')
  const query = new URLSearchParams({
    start: window.start,
    end: window.end,
    ...(window.country ? { country: window.country } : {}),
    limit: String(limit),
  })
  return get(
    base,
    `${pathFor(selected.slug)}/analytics/products?${query}`,
    (value) => {
      const v = scope(value, selected, window)
      if (v.limit !== limit) invalid()
      const items = list(
        v.items,
        (item) => {
          const p = object(item)
          const id = text(p.product_id)
          if (!id) invalid()
          return {
            product_id: id,
            name: nullable(p.name, text),
            category: nullable(p.category, text),
            metrics: metrics(p.metrics),
          }
        },
        limit,
      )
      if (new Set(items.map((p) => p.product_id)).size !== items.length) invalid()
      return { items, truncated: boolean(v.truncated) }
    },
    signal,
  )
}

export type Product = Awaited<ReturnType<typeof fetchProducts>>['items'][number]
export type ProductSort = 'net_revenue' | 'gross_sales' | 'return_amount' | 'units_sold'

// Transport guarantees at most four decimal places. Never aggregate or sort money as floats.
export function scaledAmount(value: string): bigint {
  const negative = value.startsWith('-')
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
  return (BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'))) * (negative ? -1n : 1n)
}

function exactAmount(value: bigint): string {
  const abs = value < 0n ? -value : value
  return `${value < 0n ? '-' : ''}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`
}

export function productTotals(items: readonly Product[]) {
  let net = 0n
  let gross = 0n
  let returns = 0n
  let units = 0n
  for (const { metrics: m } of items) {
    net += scaledAmount(m.net_revenue)
    gross += scaledAmount(m.gross_sales)
    returns += scaledAmount(m.return_amount)
    units += BigInt(m.net_units)
  }
  return {
    net: exactAmount(net),
    gross: exactAmount(gross),
    returns: exactAmount(returns),
    units: units.toString(),
  }
}

export function selectProducts(
  items: readonly Product[],
  search: string,
  category: string,
  sort: ProductSort,
) {
  const term = search.trim().toLowerCase()
  const metric = (p: Product) =>
    sort === 'units_sold' ? BigInt(p.metrics[sort]) : scaledAmount(p.metrics[sort])
  return items
    .filter(
      (p) =>
        (!category || p.category === category) &&
        [p.product_id, p.name, p.category].some((value) => value?.toLowerCase().includes(term)),
    )
    .sort((a, b) => {
      const x = metric(a)
      const y = metric(b)
      return x === y ? 0 : x > y ? -1 : 1
    })
}

export function rankingBars(items: readonly Product[]) {
  const top = items.slice(0, 8)
  const abs = (n: bigint) => (n < 0n ? -n : n)
  const maximum = top.reduce((max, p) => {
    const value = abs(scaledAmount(p.metrics.net_revenue))
    return value > max ? value : max
  }, 0n)
  return top.map((p) => {
    const value = scaledAmount(p.metrics.net_revenue)
    return {
      product: p,
      negative: value < 0n,
      // Only a bounded visualization ratio uses floating point; labels remain exact.
      width: maximum === 0n ? 0 : Number((abs(value) * 10000n) / maximum) / 100,
    }
  })
}
