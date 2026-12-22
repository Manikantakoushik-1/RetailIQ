import { ApiError } from './api.ts'
import {
  invalid,
  object,
  text,
  matches,
  choice,
  count,
  boolean,
  decimal,
  date,
  nullable,
  list,
  metrics,
  get,
  pathFor,
  scope,
  validateWindow,
  type Dataset,
  type Window,
} from './data-client.ts'

export const segments = [
  'champions',
  'recent_repeat',
  'recent_buyers',
  'less_recent_high_value',
  'less_recent_repeat',
  'less_recent_buyers',
  'mid_recency_repeat',
  'mid_recency',
] as const
export type Segment = (typeof segments)[number]
export const segmentLabels: Record<Segment, string> = {
  champions: 'Champions',
  recent_repeat: 'Recent repeat',
  recent_buyers: 'Recent buyers',
  less_recent_high_value: 'Less recent · high value',
  less_recent_repeat: 'Less recent · repeat',
  less_recent_buyers: 'Less recent buyers',
  mid_recency_repeat: 'Mid-recency · repeat',
  mid_recency: 'Mid-recency',
}
export type CustomerWindow = Omit<Window, 'granularity'>
const asWindow = (window: CustomerWindow): Window => ({ ...window, granularity: 'day' })
export const validateCustomerWindow = (window: CustomerWindow) => validateWindow(asWindow(window))
const days = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86400000

export function customerId(value: unknown): string {
  const id = matches(value, /^[1-9][0-9]{0,18}$/)
  return BigInt(id) <= 9223372036854775807n ? id : invalid()
}
function positive(value: unknown) {
  const n = count(value)
  return n > 0 ? n : invalid()
}
function score(value: unknown) {
  const n = positive(value)
  return n <= 5 ? n : invalid()
}
// Exact arithmetic on four decimal monetary strings; never coerce to Number.
function scaled(value: string): bigint {
  const [whole, fraction = ''] = decimal(value).replace(/^-/, '').split('.')
  return BigInt(whole + fraction.padEnd(4, '0')) * (value.startsWith('-') ? -1n : 1n)
}
function equalAmount(a: string, b: string) {
  return scaled(a) === scaled(b)
}
function classify(r: number, f: number, m: number): Segment {
  if (r >= 4) {
    if (f >= 4) return m >= 4 ? 'champions' : 'recent_repeat'
    return 'recent_buyers'
  }
  if (r <= 2) {
    if (m >= 4) return 'less_recent_high_value'
    return f >= 4 ? 'less_recent_repeat' : 'less_recent_buyers'
  }
  return f >= 4 ? 'mid_recency_repeat' : 'mid_recency'
}
type Metrics = ReturnType<typeof metrics>
function checkedMetrics(value: unknown): Metrics {
  const m = metrics(value)
  if (
    scaled(m.gross_sales) < 0n ||
    scaled(m.return_amount) < 0n ||
    scaled(m.gross_sales) - scaled(m.return_amount) !== scaled(m.net_revenue) ||
    BigInt(m.sale_orders) + BigInt(m.return_orders) !== BigInt(m.transactions) ||
    BigInt(m.units_sold) < 0n ||
    BigInt(m.units_returned) < 0n ||
    BigInt(m.units_sold) - BigInt(m.units_returned) !== BigInt(m.net_units) ||
    m.line_items < m.transactions
  )
    invalid()
  return m
}
function scored(value: unknown, window: CustomerWindow) {
  const v = object(value)
  const raw = object(v.rfm)
  const rfm = {
    recency_days: positive(raw.recency_days),
    frequency: positive(raw.frequency),
    monetary: decimal(raw.monetary),
  }
  const m = checkedMetrics(v.metrics)
  const first = date(v.first_sale_date)
  const last = date(v.last_sale_date)
  const s = object(v.scores)
  const scores = {
    recency: score(s.recency),
    frequency: score(s.frequency),
    monetary: score(s.monetary),
    total: count(s.total),
    code: matches(s.code, /^[1-5]{3}$/),
  }
  const segment = choice(v.segment, segments)
  const average = decimal(v.average_sale_order_value)
  if (
    first < window.start ||
    first > last ||
    last >= window.end ||
    rfm.recency_days !== days(last, window.end) ||
    rfm.frequency !== m.sale_orders ||
    !equalAmount(rfm.monetary, m.net_revenue) ||
    scores.total !== scores.recency + scores.frequency + scores.monetary ||
    scores.code !== `${scores.recency}${scores.frequency}${scores.monetary}` ||
    segment !== classify(scores.recency, scores.frequency, scores.monetary) ||
    scaled(average) !==
      (2n * scaled(m.gross_sales) + BigInt(m.sale_orders)) / (2n * BigInt(m.sale_orders))
  )
    invalid()
  return {
    customer_id: customerId(v.customer_id),
    first_sale_date: first,
    last_sale_date: last,
    rfm,
    metrics: m,
    average_sale_order_value: average,
    scores,
    segment,
    cohort_size: positive(v.cohort_size),
  }
}
export type ScoredCustomer = ReturnType<typeof scored>

function root(dataset: Dataset, window: CustomerWindow) {
  if (validateCustomerWindow(window)) throw new ApiError('Invalid customer filters.')
  const path = `${pathFor(dataset.slug)}/customer-segments`
  const query = (extra: Record<string, string> = {}) =>
    new URLSearchParams({
      start: window.start,
      end: window.end,
      ...(window.country ? { country: window.country } : {}),
      ...extra,
    })
  return (suffix = '', extra: Record<string, string> = {}) => `${path}${suffix}?${query(extra)}`
}
function checkedScope(value: unknown, dataset: Dataset, window: CustomerWindow) {
  const v = scope(value, dataset, asWindow(window))
  if (v.feature_version !== 'rfm-v1' || v.scoring_version !== 'rfm-midrank-v1') invalid()
  return v
}
export function fetchSegmentSummary(
  base: string,
  dataset: Dataset,
  window: CustomerWindow,
  signal?: AbortSignal,
) {
  return get(
    base,
    root(dataset, window)('/summary'),
    (value) => {
      const v = checkedScope(value, dataset, window)
      const size = count(v.cohort_size)
      const sale_orders = count(v.sale_orders)
      const net_revenue = decimal(v.net_revenue)
      const buckets = list(
        v.segments,
        (value) => {
          const b = object(value)
          const segment = choice(b.segment, segments)
          const customer_count = count(b.customer_count)
          const sale_orders = count(b.sale_orders)
          const net_revenue = decimal(b.net_revenue)
          if (
            sale_orders < customer_count ||
            (!customer_count && (sale_orders || scaled(net_revenue) !== 0n))
          )
            invalid()
          return { segment, customer_count, sale_orders, net_revenue }
        },
        segments.length,
      )
      if (
        buckets.length !== segments.length ||
        buckets.some((b, i) => b.segment !== segments[i]) ||
        buckets.reduce((sum, b) => sum + BigInt(b.customer_count), 0n) !== BigInt(size) ||
        buckets.reduce((sum, b) => sum + BigInt(b.sale_orders), 0n) !== BigInt(sale_orders) ||
        buckets.reduce((sum, b) => sum + scaled(b.net_revenue), 0n) !== scaled(net_revenue)
      )
        invalid()
      return { cohort_size: size, sale_orders, net_revenue, segments: buckets }
    },
    signal,
  )
}
export type SegmentSummary = Awaited<ReturnType<typeof fetchSegmentSummary>>

export function fetchSegmentPage(
  base: string,
  dataset: Dataset,
  window: CustomerWindow,
  segment: Segment | '',
  cursor: string | null,
  signal?: AbortSignal,
) {
  const extra = {
    limit: '25',
    ...(segment ? { segment: choice(segment, segments) } : {}),
    ...(cursor ? { cursor: matches(cursor, /^[A-Za-z0-9_-]{1,512}$/) } : {}),
  }
  return get(
    base,
    root(dataset, window)('', extra),
    (value) => {
      const v = checkedScope(value, dataset, window)
      if (v.limit !== 25 || v.segment !== (segment || null)) invalid()
      const items = list(v.items, (item) => scored(item, window), 25)
      const next_cursor = nullable(v.next_cursor, (c) => matches(c, /^[A-Za-z0-9_-]{1,512}$/))
      if (
        items.some(
          (item, i) =>
            (segment && item.segment !== segment) ||
            item.cohort_size !== items[0].cohort_size ||
            item.cohort_size < items.length ||
            (i > 0 && BigInt(item.customer_id) <= BigInt(items[i - 1].customer_id)),
        ) ||
        (next_cursor && (!items.length || next_cursor === cursor))
      )
        invalid()
      return { items, next_cursor }
    },
    signal,
  )
}
export function fetchCustomerProfile(
  base: string,
  dataset: Dataset,
  window: CustomerWindow,
  id: string,
  signal?: AbortSignal,
) {
  return get(
    base,
    root(dataset, window)(`/${customerId(id)}/profile`),
    (value) => {
      const v = checkedScope(value, dataset, window)
      const customer = scored(v.customer, window)
      if (customer.customer_id !== id) invalid()
      const activity = list(
        v.activity,
        (point) => {
          const p = object(point)
          return { bucket_start: date(p.bucket_start), metrics: checkedMetrics(p.metrics) }
        },
        366,
      )
      // Require every UTC day in order, including zero-activity days.
      if (
        activity.length !== days(window.start, window.end) ||
        activity.some((p, i) => days(window.start, p.bucket_start) !== i)
      )
        invalid()
      const total = customer.metrics
      for (const key of ['gross_sales', 'return_amount', 'net_revenue'] as const)
        if (activity.reduce((sum, p) => sum + scaled(p.metrics[key]), 0n) !== scaled(total[key]))
          invalid()
      for (const key of [
        'sale_orders',
        'return_orders',
        'transactions',
        'line_items',
        'units_sold',
        'units_returned',
        'net_units',
      ] as const)
        if (activity.reduce((sum, p) => sum + BigInt(p.metrics[key]), 0n) !== BigInt(total[key]))
          invalid()
      const products = list(
        v.products,
        (value) => {
          const p = object(value)
          return {
            product_id: text(p.product_id),
            name: nullable(p.name, text),
            category: nullable(p.category, text),
            metrics: checkedMetrics(p.metrics),
          }
        },
        10,
      )
      const products_truncated = boolean(v.products_truncated)
      if (
        new Set(products.map((p) => p.product_id)).size !== products.length ||
        !products.length ||
        (products_truncated && products.length !== 10) ||
        products.some(
          (p, i) =>
            i > 0 && scaled(p.metrics.net_revenue) > scaled(products[i - 1].metrics.net_revenue),
        )
      )
        invalid()
      // Nontruncated product revenues reconcile; order counts need not (multi-product orders).
      if (
        !products_truncated &&
        products.reduce((sum, p) => sum + scaled(p.metrics.net_revenue), 0n) !==
          scaled(total.net_revenue)
      )
        invalid()
      return { customer, activity, products, products_truncated }
    },
    signal,
  )
}
export type CustomerProfile = Awaited<ReturnType<typeof fetchCustomerProfile>>
