import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoDataset, demoWindow, fixture } from './fixtures/live-data.ts'
import {
  fetchProducts,
  productTotals,
  rankingBars,
  selectProducts,
} from '../src/lib/product-client.ts'

const base = 'http://localhost:8001/api/v1'
const response = (url, limit = 25) => ({ ...fixture(new URL(url)), limit })
function mock(t, transform = (v) => v) {
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.cache, 'no-store')
    return Response.json(transform(response(url), new URL(url)))
  })
}
const demoUrl = base + '/datasets/retail-demo/analytics/products?start=2025-01-01&end=2025-01-04'
const first = response(demoUrl).items[0]
const second = {
  ...first,
  product_id: 'P002',
  name: 'Returned mug',
  category: null,
  metrics: {
    ...first.metrics,
    net_revenue: '-0.0001',
    gross_sales: '0',
    return_amount: '0.0001',
    net_units: '-2',
    units_sold: '0',
  },
}
test('product API requests only the bounded scoped product endpoint', async (t) => {
  const calls = mock(t, (v, url) => {
    assert.equal(url.pathname, '/api/v1/datasets/retail-demo/analytics/products')
    assert.equal(url.searchParams.get('country'), 'United Kingdom')
    assert.equal(url.searchParams.get('limit'), '25')
    return v
  })
  const result = await fetchProducts(
    base,
    demoDataset,
    { ...demoWindow, country: 'United Kingdom' },
    25,
  )
  assert.equal(result.items[0].product_id, 'P001')
  assert.equal(calls.mock.callCount(), 1)
})
test('rejects bad filters and unsafe limit before fetching', async (t) => {
  const calls = mock(t)
  await assert.rejects(
    async () => fetchProducts(base, demoDataset, demoWindow, 101),
    /Invalid product filters/,
  )
  await assert.rejects(
    async () => fetchProducts(base, demoDataset, { ...demoWindow, end: '2027-01-01' }, 25),
    /Invalid product filters/,
  )
  assert.equal(calls.mock.callCount(), 0)
})
test('rejects mismatched scope, response limit and duplicate product IDs', async (t) => {
  let override = {}
  mock(t, (v) => ({ ...v, ...override }))
  for (override of [
    { dataset_slug: 'other' },
    { currency: 'USD' },
    { end: '2025-01-05' },
    { limit: 100 },
    { items: [first, first] },
    { items: Array.from({ length: 26 }, (_, i) => ({ ...first, product_id: String(i) })) },
  ]) {
    await assert.rejects(
      fetchProducts(base, demoDataset, demoWindow, 25),
      /Unexpected API response/,
    )
  }
})
test('rejects malformed product identity and metrics', async (t) => {
  let product = first
  mock(t, (v) => ({ ...v, items: [product] }))
  for (product of [
    { ...first, product_id: '' },
    { ...first, metrics: { ...first.metrics, net_revenue: 12 } },
  ]) {
    await assert.rejects(
      fetchProducts(base, demoDataset, demoWindow, 25),
      /Unexpected API response/,
    )
  }
})
test('honors caller cancellation', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (_url, { signal }) =>
      new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
  )
  const c = new AbortController()
  const pending = fetchProducts(base, demoDataset, demoWindow, 25, c.signal)
  c.abort(new Error('cancelled product request'))
  await assert.rejects(pending, /cancelled product request/)
})
test('returns exact aggregate values for bounded rows beyond number precision', () => {
  const huge = {
    ...first,
    metrics: {
      ...first.metrics,
      net_revenue: '9007199254740992.0001',
      gross_sales: '9007199254740992.0001',
      return_amount: '0',
      net_units: '9007199254740993',
    },
  }
  assert.deepEqual(productTotals([huge, second]), {
    net: '9007199254740992.0000',
    gross: '9007199254740992.0001',
    returns: '0.0001',
    units: '9007199254740991',
  })
  assert.deepEqual(productTotals([]), {
    net: '0.0000',
    gross: '0.0000',
    returns: '0.0000',
    units: '0',
  })
})
test('filters only returned products and sorts exact values without mutating source', () => {
  const source = [second, first]
  assert.deepEqual(selectProducts(source, 'COTTON', 'Accessories', 'net_revenue'), [first])
  assert.deepEqual(selectProducts(source, 'p002', '', 'gross_sales'), [second])
  assert.deepEqual(selectProducts(source, '', '', 'units_sold'), [first, second])
  assert.deepEqual(source, [second, first])
})
test('signed bars handle negative, zero and huge values with a shared bounded scale', () => {
  const bars = rankingBars([first, second])
  assert.equal(bars[0].width, 100)
  assert.equal(bars[1].negative, true)
  assert.ok(bars[1].width >= 0 && bars[1].width <= 100)
  const zero = { ...first, metrics: { ...first.metrics, net_revenue: '0' } }
  assert.equal(rankingBars([zero])[0].width, 0)
  assert.equal(rankingBars(Array(12).fill(first)).length, 8)
})
test('preserves the HTTP status and request ID without leaking error bodies', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('private', {
        status: 401,
        headers: { 'X-Request-ID': 'product-auth' },
      }),
  )
  await assert.rejects(
    fetchProducts(base, demoDataset, demoWindow, 25),
    (error) =>
      error.status === 401 &&
      error.requestId === 'product-auth' &&
      !error.message.includes('private'),
  )
})
