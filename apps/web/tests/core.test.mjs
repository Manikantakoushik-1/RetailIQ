import './business-insights-core.test.mjs'
import './monitoring-core.test.mjs'
import './campaign-core.test.mjs'
import './products-core.test.mjs'
import './customer-insights-core.test.mjs'
import './recommendations-core.test.mjs'
import './value-core.test.mjs'
import './churn-core.test.mjs'
import './customer-core.test.mjs'
import './live-data-core.test.mjs'
import test from 'node:test'
import './command-core.test.mjs'
import './analytics-core.test.mjs'
import assert from 'node:assert/strict'
import { normalizeApiBase, fetchServiceStatus, ApiError } from '../src/lib/api.ts'
import { parseTheme, resolveTheme } from '../src/lib/theme.ts'
const base = 'http://localhost:8001/api/v1'
const good = { service: 'RetailIQ', version: '0.1.0', status: 'ok' }
test('normalizes trailing slashes', () => assert.equal(normalizeApiBase(base + '/'), base))
test('rejects wrong protocols, paths and credentials', () => {
  for (const url of [
    'ftp://a/api/v1',
    'http://a/status',
    'http://u:p@a/api/v1',
    'http://a/api/v1?q=1',
  ])
    assert.throws(() => normalizeApiBase(url))
})
test('reads live contract and correlation ID', async () => {
  const result = await fetchServiceStatus(base, undefined, async (url, init) => {
    assert.equal(url, base + '/status')
    assert.equal(init.headers.Accept, 'application/json')
    return Response.json(good, { headers: { 'X-Request-ID': 'test-id' } })
  })
  assert.deepEqual(result, { data: good, requestId: 'test-id' })
})
test('HTTP failure preserves status and request ID', async () => {
  await assert.rejects(
    fetchServiceStatus(
      base,
      undefined,
      async () => new Response('private', { status: 503, headers: { 'X-Request-ID': 'error-id' } }),
    ),
    (e) =>
      e instanceof ApiError &&
      e.status === 503 &&
      e.requestId === 'error-id' &&
      !e.message.includes('private'),
  )
})
test('rejects invalid JSON', async () => {
  await assert.rejects(
    fetchServiceStatus(base, undefined, async () => new Response('bad')),
    /invalid JSON/,
  )
})
test('rejects malformed response contract', async () => {
  await assert.rejects(
    fetchServiceStatus(base, undefined, async () => Response.json({ status: 'wrong' })),
    /Unexpected API response/,
  )
})
test('reports network failure without leaking internals', async () => {
  await assert.rejects(
    fetchServiceStatus(base, undefined, async () => {
      throw new Error('secret')
    }),
    (e) => e instanceof ApiError && /Cannot reach/.test(e.message) && !e.message.includes('secret'),
  )
})
const waitForAbort = async (_url, { signal }) =>
  new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
test('times out stalled requests', async () => {
  await assert.rejects(fetchServiceStatus(base, undefined, waitForAbort, 10), /timed out/)
})
test('honors caller cancellation', async () => {
  const c = new AbortController()
  const pending = fetchServiceStatus(base, c.signal, waitForAbort)
  c.abort(new Error('cancelled'))
  await assert.rejects(pending, /cancelled/)
})
test('invalid stored theme falls back to system', () => {
  assert.equal(parseTheme('invalid'), 'system')
  assert.equal(parseTheme(null), 'system')
})
test('explicit theme overrides system preference', () => {
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
})
test('system theme follows OS preference', () => {
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
})
