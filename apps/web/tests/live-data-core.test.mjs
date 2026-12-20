import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/lib/api.ts'
import {
  formatMoney,
  validateWindow,
  fetchDatasets,
  fetchAnalytics,
  fetchBatches,
  fetchTransactions,
} from '../src/lib/data-client.ts'
import { demoDataset, demoWindow, fixture } from './fixtures/live-data.ts'
const base = 'http://localhost:8001/api/v1'
const response = (value, options = {}) =>
  new Response(JSON.stringify(value), { headers: { 'X-Request-ID': 'req-1' }, ...options })
function mock(t, handler = (url) => response(fixture(url))) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    calls.push({ url: parsed, options })
    return handler(parsed, options)
  })
  return calls
}
test('money preserves four decimal places and integers beyond safe Number range', () => {
  assert.equal(formatMoney('9007199254740993.0001', 'GBP'), 'GBP 9,007,199,254,740,993.0001')
  assert.equal(formatMoney('-10.25', 'USD'), '−USD 10.2500')
  assert.equal(formatMoney(null, 'GBP'), '—')
  assert.throws(() => formatMoney('NaN', 'GBP'))
})
test('UTC filter validates leap days, bounds, exclusive end and country', () => {
  assert.equal(validateWindow(demoWindow), null)
  assert.equal(validateWindow({ ...demoWindow, start: '2024-02-29', end: '2025-02-28' }), null)
  for (const filters of [
    { start: '2025-02-29' },
    { end: '2025-01-01' },
    { end: '2027-01-01' },
    { start: '1899-12-31' },
    { country: ' UK' },
    { country: 'UK\n' },
    { country: 'x'.repeat(101) },
    { granularity: 'hour' },
  ])
    assert.ok(validateWindow({ ...demoWindow, ...filters }))
})
test('catalog uses bounded page and opaque cursor encoding, no credentials or cache', async (t) => {
  const calls = mock(t)
  assert.equal((await fetchDatasets(base, 'opaque+/=')).items[0].slug, demoDataset.slug)
  assert.equal(calls[0].url.searchParams.get('limit'), '25')
  assert.equal(calls[0].url.searchParams.get('cursor'), 'opaque+/=')
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.cache, 'no-store')
})
test('rejects oversized and malformed catalog responses', async (t) => {
  mock(t, () => response({ items: Array(26).fill(demoDataset), next_cursor: null }))
  await assert.rejects(
    fetchDatasets(base, null),
    (e) => e instanceof ApiError && e.requestId === 'req-1',
  )
})
test('analytics fetches all five scoped endpoints and preserves exact amounts', async (t) => {
  const calls = mock(t)
  const data = await fetchAnalytics(base, demoDataset, { ...demoWindow, country: 'United Kingdom' })
  assert.equal(calls.length, 5)
  assert.ok(
    calls.every(
      ({ url }) =>
        url.pathname.startsWith('/api/v1/datasets/retail-demo/analytics/') &&
        url.searchParams.get('country') === 'United Kingdom',
    ),
  )
  assert.equal(data.summary.metrics.net_revenue, '28.7500')
  assert.equal(data.series[2].metrics.net_revenue, '-10.2500')
  assert.equal(data.products.truncated, true)
  assert.equal(data.customers.anonymous_sale_orders, 1)
})
test('analytics rejects a mismatched response scope and aborts siblings', async (t) => {
  const calls = mock(t, (url, options) =>
    url.pathname.endsWith('/summary')
      ? response({ ...fixture(url), dataset_slug: 'wrong' })
      : new Promise((_, reject) =>
          options.signal.addEventListener('abort', () => reject(options.signal.reason), {
            once: true,
          }),
        ),
  )

  await assert.rejects(fetchAnalytics(base, demoDataset, demoWindow), /Unexpected API response/)
  assert.equal(calls.length, 5)
  assert.ok(calls.slice(1).every(({ options }) => options.signal.aborted))
})
test('HTTP failures preserve request ID and omit raw backend text', async (t) => {
  mock(t, () => response({ error: 'secret database connection' }, { status: 503 }))
  await assert.rejects(
    fetchDatasets(base, null),
    (e) => e.status === 503 && e.requestId === 'req-1' && !e.message.includes('secret'),
  )
})
test('rejects numeric money instead of silently rounding', async (t) => {
  mock(t, (url) => {
    const value = fixture(url)
    return response(
      url.pathname.endsWith('/summary')
        ? { ...value, metrics: { ...value.metrics, net_revenue: 28.75 } }
        : value,
    )
  })
  await assert.rejects(fetchAnalytics(base, demoDataset, demoWindow), /Unexpected API response/)
})
test('malformed JSON fails closed', async (t) => {
  mock(t, () => new Response('invalid'))
  await assert.rejects(fetchDatasets(base, null), /invalid JSON/)
})
test('caller cancellation reaches the analytics requests', async (t) => {
  const calls = mock(
    t,
    (_url, options) =>
      new Promise((_, reject) =>
        options.signal.addEventListener('abort', () => reject(options.signal.reason), {
          once: true,
        }),
      ),
  )
  const controller = new AbortController()
  const request = fetchAnalytics(base, demoDataset, demoWindow, controller.signal)
  controller.abort(new Error('Cancelled by caller'))
  await assert.rejects(request, /Cancelled by caller/)
  assert.ok(calls.every(({ options }) => options.signal.aborted))
})
test('transaction and batch reads use only the selected dataset and filters', async (t) => {
  const calls = mock(t)
  const returned = await fetchTransactions(base, demoDataset, null, 'oldest', 'return')
  const batches = await fetchBatches(base, demoDataset, null)
  assert.equal(returned.items[0].net_amount, '-10.2500')
  assert.equal(batches.items[0].duplicate_rows, 1)
  assert.equal(calls[0].url.searchParams.get('sort'), 'oldest')
  assert.equal(calls[0].url.searchParams.get('kind'), 'return')
  assert.ok(calls.every(({ url }) => url.pathname.includes('/datasets/retail-demo/')))
})
test('invalid window makes no API requests', async (t) => {
  const calls = mock(t)
  await assert.rejects(
    fetchAnalytics(base, demoDataset, { ...demoWindow, end: '' }),
    /Invalid analytics filters/,
  )
  assert.equal(calls.length, 0)
})
