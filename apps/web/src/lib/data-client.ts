import { ApiError, normalizeApiBase } from './api.ts'

type Decoder<T> = (value: unknown) => T
type ObjectValue = Record<string, unknown>
function invalid(): never {
  throw new Error('Invalid data contract')
}
function object(value: unknown): ObjectValue {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as ObjectValue)
    : invalid()
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : invalid()
}
function matches(value: unknown, pattern: RegExp): string {
  const result = text(value)
  return result.match(pattern)?.[0] === result ? result : invalid()
}
function choice<const T extends readonly string[]>(value: unknown, allowed: T): T[number] {
  return typeof value === 'string' && allowed.includes(value) ? value : invalid()
}
function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}
function boolean(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid()
}
const decimal = (v: unknown) => matches(v, /^-?\d+(?:\.\d{1,4})?$/)
const integer = (v: unknown) => matches(v, /^-?\d+$/)
const currency = (v: unknown) => matches(v, /^[A-Z]{3}$/)
const slug = (v: unknown) => matches(v, /^[a-z0-9][a-z0-9_-]{0,79}$/)
function nullable<T>(value: unknown, decode: Decoder<T>): T | null {
  return value === null ? null : decode(value)
}
function list<T>(value: unknown, decode: Decoder<T>, max: number): T[] {
  return Array.isArray(value) && value.length <= max ? value.map(decode) : invalid()
}
function date(value: unknown): string {
  const result = matches(value, /^\d{4}-\d{2}-\d{2}$/)
  const stamp = new Date(result)
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === result
    ? result
    : invalid()
}
function timestamp(value: unknown): string {
  const result = text(value)
  return Number.isFinite(Date.parse(result)) && /(?:Z|[+-]\d{2}:\d{2})$/.test(result)
    ? result
    : invalid()
}
export type Window = {
  start: string
  end: string
  country: string
  granularity: 'day' | 'week' | 'month'
}
export function validateWindow(window: Window): string | null {
  try {
    date(window.start)
    date(window.end)
  } catch {
    return 'Enter valid start and end dates.'
  }
  if (window.start < '1900-01-01' || window.end > '2101-01-01' || window.start >= window.end)
    return 'Use an increasing UTC date range between 1900 and 2101.'
  if ((Date.parse(window.end) - Date.parse(window.start)) / 86400000 > 366)
    return 'Choose at most 366 days.'
  if (
    window.country.length > 100 ||
    window.country !== window.country.trim() ||
    [...window.country].some((char) => {
      const n = char.charCodeAt(0)
      return n < 32 || (n >= 127 && n <= 159)
    })
  )
    return 'Enter an exact country name without leading or trailing spaces.'
  if (!['day', 'week', 'month'].includes(window.granularity)) return 'Choose a valid interval.'
  return null
}

// Format exact server decimals without converting monetary values to floating point.
export function formatMoney(value: string | null, code: string): string {
  if (value === null) return '—'
  const signed = decimal(value)
  const negative = signed.startsWith('-')
  const [whole, fraction = ''] = signed.replace(/^-/, '').split('.')
  return `${negative ? '−' : ''}${code} ${BigInt(whole).toLocaleString('en-GB')}.${fraction.padEnd(4, '0')}`
}

function dataset(value: unknown) {
  const v = object(value)
  return {
    id: text(v.id),
    slug: slug(v.slug),
    name: text(v.name),
    currency: currency(v.currency),
    source_timezone: text(v.source_timezone),
    created_at: timestamp(v.created_at),
  }
}
export type Dataset = ReturnType<typeof dataset>
function metrics(value: unknown) {
  const v = object(value)
  return {
    gross_sales: decimal(v.gross_sales),
    return_amount: decimal(v.return_amount),
    net_revenue: decimal(v.net_revenue),
    sale_orders: count(v.sale_orders),
    return_orders: count(v.return_orders),
    transactions: count(v.transactions),
    line_items: count(v.line_items),
    units_sold: integer(v.units_sold),
    units_returned: integer(v.units_returned),
    net_units: integer(v.net_units),
  }
}
function transaction(value: unknown) {
  const v = object(value)
  return {
    id: text(v.id),
    order_id: text(v.order_id),
    ordered_at: timestamp(v.ordered_at),
    kind: choice(v.kind, ['sale', 'return'] as const),
    country: nullable(v.country, text),
    anonymous: boolean(v.anonymous),
    item_count: count(v.item_count),
    total_quantity: integer(v.total_quantity),
    gross_amount: decimal(v.gross_amount),
    net_amount: decimal(v.net_amount),
    currency: currency(v.currency),
  }
}
function batch(value: unknown) {
  const v = object(value)
  return {
    id: text(v.id),
    status: choice(v.status, ['pending', 'processing', 'succeeded', 'failed'] as const),
    row_count: count(v.row_count),
    accepted_rows: count(v.accepted_rows),
    rejected_rows: count(v.rejected_rows),
    duplicate_rows: count(v.duplicate_rows),
    created_at: timestamp(v.created_at),
    completed_at: nullable(v.completed_at, timestamp),
  }
}
export type Transaction = ReturnType<typeof transaction>
export type ImportBatch = ReturnType<typeof batch>
export type Page<T> = { items: T[]; next_cursor: string | null }
function page<T>(decode: Decoder<T>): Decoder<Page<T>> {
  return (value) => {
    const v = object(value)
    return {
      items: list(v.items, decode, 25),
      next_cursor: nullable(v.next_cursor, (c) => matches(c, /^.{1,512}$/)),
    }
  }
}

async function get<T>(
  base: string,
  path: string,
  decode: Decoder<T>,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 10000,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  let requestId: string | null = null
  try {
    const response = await fetcher(`${normalizeApiBase(base)}${path}`, {
      signal: controller.signal,
      cache: 'no-store',
      // Preserve browser-managed authentication only for same-origin private deployments.
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    requestId = response.headers.get('X-Request-ID')
    if (!response.ok)
      throw new ApiError(`API returned HTTP ${response.status}.`, response.status, requestId)
    const raw: unknown = await response.json()
    if (controller.signal.aborted) throw controller.signal.reason
    try {
      return decode(raw)
    } catch {
      throw new ApiError('Unexpected API response.', response.status, requestId)
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    if (timedOut) throw new ApiError('Data request timed out. Try again.', null, requestId)
    if (error instanceof ApiError) throw error
    if (error instanceof SyntaxError)
      throw new ApiError('API returned invalid JSON.', null, requestId)
    throw new ApiError('Cannot reach the data API. Check the local server.', null, requestId)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
function pathFor(datasetSlug: string) {
  return `/datasets/${encodeURIComponent(slug(datasetSlug))}`
}
function pagePath(path: string, cursor: string | null, params: Record<string, string> = {}) {
  const query = new URLSearchParams({ limit: '25', ...params })
  if (cursor) query.set('cursor', cursor)
  return `${path}?${query}`
}
export function fetchDatasets(base: string, cursor: string | null, signal?: AbortSignal) {
  return get(base, pagePath('/datasets', cursor), page(dataset), signal)
}
export function fetchTransactions(
  base: string,
  selected: Dataset,
  cursor: string | null,
  sort: 'newest' | 'oldest',
  kind: '' | 'sale' | 'return',
  signal?: AbortSignal,
) {
  return get(
    base,
    pagePath(`${pathFor(selected.slug)}/transactions`, cursor, { sort, ...(kind ? { kind } : {}) }),
    page((v) => {
      const result = transaction(v)
      return result.currency === selected.currency ? result : invalid()
    }),
    signal,
  )
}
export function fetchBatches(
  base: string,
  selected: Dataset,
  cursor: string | null,
  signal?: AbortSignal,
) {
  return get(
    base,
    pagePath(`${pathFor(selected.slug)}/import-batches`, cursor),
    page(batch),
    signal,
  )
}
function scope(value: unknown, selected: Dataset, window: Window) {
  const v = object(value)
  if (
    v.dataset_slug !== selected.slug ||
    v.currency !== selected.currency ||
    v.start !== window.start ||
    v.end !== window.end ||
    v.country !== (window.country || null) ||
    v.timezone !== 'UTC'
  )
    invalid()
  return v
}
export async function fetchAnalytics(
  base: string,
  selected: Dataset,
  window: Window,
  signal?: AbortSignal,
) {
  if (validateWindow(window)) throw new ApiError('Invalid analytics filters.')
  const root = `${pathFor(selected.slug)}/analytics`
  const query = (extra: Record<string, string> = {}) =>
    new URLSearchParams({
      start: window.start,
      end: window.end,
      ...(window.country ? { country: window.country } : {}),
      ...extra,
    })
  // A failed panel cancels sibling requests. No mixed-filter or partial dashboard.
  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  const read = <T>(name: string, decode: Decoder<T>, extra?: Record<string, string>) =>
    get(
      base,
      `${root}/${name}?${query(extra)}`,
      (v) => decode(scope(v, selected, window)),
      controller.signal,
    )
  try {
    const [summary, series, countries, products, customers] = await Promise.all([
      read('summary', (value) => {
        const v = object(value)
        return {
          metrics: metrics(v.metrics),
          average_sale_order_value: nullable(v.average_sale_order_value, decimal),
        }
      }),
      read(
        'series',
        (value) => {
          const v = object(value)
          if (v.granularity !== window.granularity) invalid()
          return list(
            v.points,
            (point) => {
              const p = object(point)
              return { bucket_start: date(p.bucket_start), metrics: metrics(p.metrics) }
            },
            366,
          )
        },
        { granularity: window.granularity },
      ),
      read(
        'countries',
        (value) => {
          const v = object(value)
          if (v.limit !== 10) invalid()
          return {
            truncated: boolean(v.truncated),
            items: list(
              v.items,
              (item) => {
                const p = object(item)
                return { country: nullable(p.country, text), metrics: metrics(p.metrics) }
              },
              10,
            ),
          }
        },
        { limit: '10' },
      ),
      read(
        'products',
        (value) => {
          const v = object(value)
          if (v.limit !== 10) invalid()
          return {
            truncated: boolean(v.truncated),
            items: list(
              v.items,
              (item) => {
                const p = object(item)
                return {
                  product_id: text(p.product_id),
                  name: nullable(p.name, text),
                  category: nullable(p.category, text),
                  metrics: metrics(p.metrics),
                }
              },
              10,
            ),
          }
        },
        { limit: '10' },
      ),
      read('customers', (value) => {
        const v = object(value)
        const rate = nullable(v.repeat_customer_rate, decimal)
        if (rate !== null && (Number(rate) < 0 || Number(rate) > 1)) invalid()
        return {
          identified_sale_customers: count(v.identified_sale_customers),
          repeat_sale_customers: count(v.repeat_sale_customers),
          sale_orders_with_customer: count(v.sale_orders_with_customer),
          anonymous_sale_orders: count(v.anonymous_sale_orders),
          repeat_customer_rate: rate,
        }
      }),
    ])
    return { summary, series, countries, products, customers }
  } finally {
    controller.abort()
    signal?.removeEventListener('abort', cancel)
  }
}
export type Analytics = Awaited<ReturnType<typeof fetchAnalytics>>

// Shared transport and strict decoders for lazy data workspaces.
export {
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
}
