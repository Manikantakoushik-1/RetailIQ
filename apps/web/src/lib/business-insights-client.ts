import { ApiError } from './api.ts'
import {
  choice,
  count,
  date,
  decimal,
  get,
  invalid,
  list,
  matches,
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
import { scaledAmount } from './product-client.ts'

const day = 86400000
const shift = (value: string, days: number) =>
  new Date(Date.parse(value) + days * day).toISOString().slice(0, 10)
export function previousStart(window: Window) {
  return shift(window.start, (Date.parse(window.start) - Date.parse(window.end)) / day)
}
export function validateInsightsWindow(window: Window) {
  return (
    validateWindow(window) ||
    (previousStart(window) < '1900-01-01'
      ? 'The preceding equal-length window must start on or after 1900-01-01.'
      : null)
  )
}

const codes = [
  'review_returns',
  'revenue_decline',
  'review_model_risk',
  'review_repeat_purchase',
  'review_product_concentration',
  'revenue_growth',
] as const
export type InsightCode = (typeof codes)[number]
const states = [
  'ready',
  'country_filtered',
  'not_active',
  'unavailable',
  'cutoff_not_supported',
  'insufficient_cohort',
  'cohort_limit_exceeded',
] as const
const statuses = [
  'comparable',
  'outside_observed_range',
  'missing_activity',
  'nonpositive_baseline',
] as const

// Compare four-place rounded ratios using integer arithmetic, not JS floating money.
function rounded(n: bigint, d: bigint) {
  if (d <= 0n) return null
  const absolute = n < 0n ? -n : n
  return ((absolute * 10000n + d / 2n) / d) * (n < 0n ? -1n : 1n)
}
function checkRatio(value: unknown, n: bigint, d: bigint) {
  const result = nullable(value, decimal)
  const expected = rounded(n, d)
  if ((result === null ? null : scaledAmount(result)) !== expected) invalid()
  return result
}
const number = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : invalid()
function checkedMetrics(value: unknown) {
  const m = metrics(value)
  const gross = scaledAmount(m.gross_sales)
  const returns = scaledAmount(m.return_amount)
  if (
    gross < 0n ||
    returns < 0n ||
    scaledAmount(m.net_revenue) !== gross - returns ||
    m.transactions !== m.sale_orders + m.return_orders ||
    m.line_items < m.transactions ||
    BigInt(m.units_sold) < 0n ||
    BigInt(m.units_returned) < 0n ||
    BigInt(m.net_units) !== BigInt(m.units_sold) - BigInt(m.units_returned)
  )
    invalid()
  return m
}

function decodeChurn(value: unknown, window: Window, latest: string | null) {
  const v = object(value)
  const state = choice(v.state, states)
  const n = nullable(v.cohort_size, count)
  if (Boolean(window.country) !== (state === 'country_filtered')) invalid()
  if (
    (state === 'ready' && (n === null || n < 20 || n > 20000)) ||
    (state === 'insufficient_cohort' && (n === null || n >= 20)) ||
    (state === 'cohort_limit_exceeded' && n !== 20001) ||
    (!['ready', 'insufficient_cohort', 'cohort_limit_exceeded'].includes(state) && n !== null)
  )
    invalid()
  if (state !== 'ready') {
    if (v.evidence !== null) invalid()
    return { state, cohort_size: n, evidence: null }
  }
  const e = object(v.evidence)
  const start = date(e.lookback_start)
  const asOf = date(e.as_of)
  const through = date(e.observed_through)
  const lookback = (Date.parse(asOf) - Date.parse(start)) / day
  const flagged = count(e.flagged)
  const horizon = count(e.horizon)
  if (
    asOf !== window.end ||
    through > asOf ||
    start < '1900-01-01' ||
    lookback < 30 ||
    lookback > 180 ||
    horizon < 7 ||
    horizon > 90 ||
    latest === null ||
    latest < shift(asOf, -1) ||
    n === null ||
    flagged > n
  )
    invalid()
  return {
    state,
    cohort_size: n,
    evidence: {
      model_id: matches(e.model_id, /^[a-f0-9]{64}$/),
      data_kind: choice(e.data_kind, ['observed', 'synthetic'] as const),
      lookback_start: start,
      as_of: asOf,
      observed_through: through,
      horizon,
      threshold: number(e.threshold, 0.2, 0.8),
      flagged,
      flagged_share: checkRatio(e.flagged_share, BigInt(flagged), BigInt(n!))!,
    },
  }
}

export function decodeInsights(value: unknown, dataset: Dataset, window: Window) {
  const v = scope(value, dataset, window)
  const prior = previousStart(window)
  if (
    v.dataset_id !== dataset.id ||
    v.rule_version !== 'business-insights-v1' ||
    date(v.previous_start) !== prior
  )
    invalid()
  const first = nullable(v.first_event_day, date)
  const latest = nullable(v.latest_event_day, date)
  if ((first === null) !== (latest === null) || (first && latest && first > latest)) invalid()
  const current = checkedMetrics(v.current)
  const previous = checkedMetrics(v.previous)
  const gross = scaledAmount(current.gross_sales)
  const returns = scaledAmount(current.return_amount)
  const baseline = scaledAmount(previous.net_revenue)
  const comparison = choice(v.comparison, statuses)
  const expected =
    first === null || latest === null || first > prior || latest < shift(window.end, -1)
      ? 'outside_observed_range'
      : !current.transactions || !previous.transactions
        ? 'missing_activity'
        : baseline <= 0n
          ? 'nonpositive_baseline'
          : 'comparable'
  if (comparison !== expected) invalid()
  const change = checkRatio(
    v.net_change_ratio,
    scaledAmount(current.net_revenue) - baseline,
    comparison === 'comparable' ? baseline : 0n,
  )
  const returnRatio = checkRatio(v.return_ratio, returns, gross)
  const identified = count(v.identified_customers)
  const repeat = count(v.repeat_customers)
  if (repeat > identified || identified > current.sale_orders) invalid()
  const repeatRatio = checkRatio(v.repeat_ratio, BigInt(repeat), BigInt(identified))
  const product = nullable(v.leading_product, (value) => {
    const p = object(value)
    const sales = decimal(p.gross_sales)
    const net = decimal(p.net_revenue)
    const id = text(p.product_id)
    const g = scaledAmount(sales)
    if (!id || g <= 0n || g > gross || scaledAmount(net) <= 0n || scaledAmount(net) > g) invalid()
    return {
      product_id: id,
      name: nullable(p.name, text),
      gross_sales: sales,
      net_revenue: net,
      gross_share: checkRatio(p.gross_share, g, gross)!,
    }
  })
  const churn = decodeChurn(v.churn, window, latest)
  const signals = list(v.signals, (code) => choice(code, codes), 5)
  const expectedCodes: InsightCode[] = []
  const val = (r: string | null) => (r === null ? null : scaledAmount(r))
  if ((returnRatio !== null && val(returnRatio)! >= 1000n) || (gross === 0n && returns > 0n))
    expectedCodes.push('review_returns')
  if (change !== null && val(change)! <= -1000n) expectedCodes.push('revenue_decline')
  if (churn.evidence && val(churn.evidence.flagged_share)! >= 2500n)
    expectedCodes.push('review_model_risk')
  if (identified >= 20 && repeatRatio !== null && val(repeatRatio)! < 2500n)
    expectedCodes.push('review_repeat_purchase')
  if (current.sale_orders >= 20 && product && val(product.gross_share)! >= 5000n)
    expectedCodes.push('review_product_concentration')
  if (change !== null && val(change)! >= 1000n) expectedCodes.push('revenue_growth')
  if (JSON.stringify(signals) !== JSON.stringify(expectedCodes)) invalid()
  return {
    current,
    previous,
    first_event_day: first,
    latest_event_day: latest,
    previous_start: prior,
    comparison,
    net_change_ratio: change,
    return_ratio: returnRatio,
    identified_customers: identified,
    repeat_customers: repeat,
    repeat_ratio: repeatRatio,
    leading_product: product,
    churn,
    signals,
  }
}
export type Insights = ReturnType<typeof decodeInsights>

export function fetchInsights(
  base: string,
  dataset: Dataset,
  window: Window,
  signal?: AbortSignal,
) {
  if (validateInsightsWindow(window)) throw new ApiError('Invalid business insights window.')
  const query = new URLSearchParams({
    start: window.start,
    end: window.end,
    ...(window.country ? { country: window.country } : {}),
  })
  return get(
    base,
    `${pathFor(dataset.slug)}/business-insights?${query}`,
    (value) => decodeInsights(value, dataset, window),
    signal,
  )
}

export function percent(value: string | null, signed = false) {
  if (value === null) return 'Not available'
  const n = scaledAmount(value)
  const abs = n < 0n ? -n : n
  const sign = n < 0n ? '−' : signed && n > 0n ? '+' : ''
  return `${sign}${(abs / 100n).toLocaleString('en-GB')}.${String(abs % 100n).padStart(2, '0')}%`
}
