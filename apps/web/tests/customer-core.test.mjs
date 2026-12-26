import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/lib/api.ts'
import { formatMoney } from '../src/lib/data-client.ts'
import {
  fetchSegmentSummary,
  fetchSegmentPage,
  fetchCustomerProfile,
  customerId,
  validateCustomerWindow,
} from '../src/lib/customer-client.ts'
import { demoDataset } from './fixtures/live-data.ts'
import { customerFixture, customerWindow, firstId, secondPageId } from './fixtures/customers.ts'
const base = 'http://localhost:8001/api/v1'
const response = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'X-Request-ID': 'customer-test' } })
function mock(t, transform = (data) => data) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    calls.push({ url: parsed, options })
    return response(transform(customerFixture(parsed), parsed))
  })
  return calls
}
const contractError = (e) =>
  e instanceof ApiError &&
  e.requestId === 'customer-test' &&
  e.message === 'Unexpected API response.'
test('customer summary preserves signed exact amounts and all eight buckets', async (t) => {
  const calls = mock(t)
  const summary = await fetchSegmentSummary(base, demoDataset, customerWindow)
  assert.equal(summary.cohort_size, 26)
  assert.equal(summary.net_revenue, '183.9500')
  assert.equal(summary.segments.length, 8)
  assert.equal(summary.segments[1].net_revenue, '-14.3000')
  assert.equal(calls[0].options.cache, 'no-store')
  assert.equal(calls[0].options.credentials, 'same-origin')
})
test('customer page uses scoped bounded cursor, preserves bigint id and filter', async (t) => {
  const calls = mock(t)
  const first = await fetchSegmentPage(base, demoDataset, customerWindow, '', null)
  assert.equal(first.items.length, 25)
  assert.equal(first.items[0].customer_id, firstId)
  assert.equal(first.items[0].scores.code, '224')
  const next = await fetchSegmentPage(base, demoDataset, customerWindow, '', first.next_cursor)
  assert.equal(next.items[0].customer_id, secondPageId)
  assert.equal(next.next_cursor, null)
  assert.equal(calls[1].url.searchParams.get('limit'), '25')
  assert.equal(calls[1].url.searchParams.get('cursor'), 'phase3_cursor_2')
  const filtered = await fetchSegmentPage(base, demoDataset, customerWindow, 'recent_repeat', null)
  assert.equal(filtered.items.length, 13)
  assert.ok(filtered.items.every((i) => i.segment === 'recent_repeat' && i.cohort_size === 26))
})
test('profile reconciles exact daily activity and top products', async (t) => {
  mock(t)
  const result = await fetchCustomerProfile(base, demoDataset, customerWindow, firstId)
  assert.equal(result.customer.customer_id, firstId)
  assert.equal(result.activity[2].metrics.net_revenue, '-10.2500')
  assert.equal(result.products[0].name, 'Cotton tote')
  assert.equal(formatMoney(result.customer.rfm.monetary, 'GBP'), 'GBP 15.2500')
})
test('empty cohort is explicit', async (t) => {
  mock(t)
  const empty = { ...customerWindow, country: 'Nowhere' }
  assert.equal((await fetchSegmentSummary(base, demoDataset, empty)).cohort_size, 0)
  assert.deepEqual((await fetchSegmentPage(base, demoDataset, empty, '', null)).items, [])
})
for (const [label, change] of [
  ['wrong version', (v) => ({ ...v, scoring_version: 'other' })],
  ['mismatched scope', (v) => ({ ...v, country: 'wrong' })],
  ['bad monetary total', (v) => ({ ...v, net_revenue: '183.9501' })],
  ['bad count', (v) => ({ ...v, cohort_size: 27 })],
  ['missing bucket', (v) => ({ ...v, segments: v.segments.slice(1) })],
  ['duplicate bucket', (v) => ({ ...v, segments: [v.segments[1], ...v.segments.slice(1)] })],
  ['number instead of decimal', (v) => ({ ...v, net_revenue: 183.95 })],
])
  test('summary rejects ' + label, async (t) => {
    mock(t, change)
    await assert.rejects(fetchSegmentSummary(base, demoDataset, customerWindow), contractError)
  })
for (const [label, change] of [
  ['wrong segment filter', (v) => ({ ...v, segment: 'champions' })],
  ['wrong page limit', (v) => ({ ...v, limit: 100 })],
  ['duplicate customer', (v) => ({ ...v, items: [v.items[0], v.items[0]] })],
  [
    'inconsistent rank code',
    (v) => {
      v.items[0].scores.code = '555'
      return v
    },
  ],
  [
    'inconsistent segment',
    (v) => {
      v.items[0].segment = 'champions'
      return v
    },
  ],
  [
    'wrong recency',
    (v) => {
      v.items[0].rfm.recency_days = 1
      return v
    },
  ],
  [
    'wrong average',
    (v) => {
      v.items[0].average_sale_order_value = '100.0000'
      return v
    },
  ],
  [
    'wrong metrics',
    (v) => {
      v.items[0].metrics.net_revenue = '0.0000'
      return v
    },
  ],
  [
    'noncanonical id',
    (v) => {
      v.items[0].customer_id = '01'
      return v
    },
  ],
])
  test('page rejects ' + label, async (t) => {
    mock(t, change)
    await assert.rejects(
      fetchSegmentPage(base, demoDataset, customerWindow, '', null),
      contractError,
    )
  })
for (const [label, change] of [
  ['wrong customer id', (v) => ({ ...v, customer: { ...v.customer, customer_id: '2' } })],
  [
    'wrong activity day',
    (v) => {
      v.activity[1].bucket_start = '2025-01-01'
      return v
    },
  ],
  ['missing day', (v) => ({ ...v, activity: v.activity.slice(1) })],
  [
    'nonreconciling activity',
    (v) => {
      v.activity[0].metrics = v.activity[1].metrics
      return v
    },
  ],
  ['duplicate products', (v) => ({ ...v, products: [v.products[0], v.products[0]] })],
  ['inaccurate truncation flag', (v) => ({ ...v, products_truncated: true })],
])
  test('profile rejects ' + label, async (t) => {
    mock(t, change)
    await assert.rejects(
      fetchCustomerProfile(base, demoDataset, customerWindow, firstId),
      contractError,
    )
  })
test('invalid window and canonical id validation prevent request', async (t) => {
  const calls = mock(t)
  assert.ok(validateCustomerWindow({ ...customerWindow, end: '2027-01-01' }))
  assert.throws(() => customerId('9223372036854775808'))
  assert.throws(() => customerId(42))
  assert.throws(
    () => fetchSegmentPage(base, demoDataset, { ...customerWindow, start: '' }, '', null),
    ApiError,
  )
  assert.throws(() => fetchCustomerProfile(base, demoDataset, customerWindow, '../other'))
  assert.equal(calls.length, 0)
})
test('cancellation reaches profile transport', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (_, options) =>
      new Promise((_, reject) =>
        options.signal.addEventListener('abort', () => reject(options.signal.reason), {
          once: true,
        }),
      ),
  )
  const controller = new AbortController()
  const task = fetchCustomerProfile(base, demoDataset, customerWindow, firstId, controller.signal)
  controller.abort(new Error('cancelled'))
  await assert.rejects(task, /cancelled/)
})
