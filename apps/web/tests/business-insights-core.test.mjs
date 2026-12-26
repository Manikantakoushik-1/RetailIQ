import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeInsights,
  fetchInsights,
  previousStart,
  validateInsightsWindow,
  percent,
} from '../src/lib/business-insights-client.ts'
import { demoDataset } from './fixtures/live-data.ts'
import { insightFixture, insightWindow, emptyInsight } from './fixtures/business-insights.ts'

const decode = (value) => decodeInsights(value, demoDataset, insightWindow)

test('insights validates equal-length dates and comparison boundary', () => {
  assert.equal(previousStart(insightWindow), '2025-08-01')
  assert.equal(validateInsightsWindow(insightWindow), null)
  assert.ok(validateInsightsWindow({ ...insightWindow, start: '1900-01-01', end: '1900-02-01' }))
  assert.ok(validateInsightsWindow({ ...insightWindow, start: 'not-a-date' }))
})
test('checks evidence and stable signal order', () => {
  const result = decode(insightFixture)
  assert.equal(result.signals.length, 5)
  assert.equal(result.churn.evidence.flagged_share, '0.2500')
  assert.equal(result.comparison, 'comparable')
})
test('fails closed for stale dataset, currency, dates and version', () => {
  for (const patch of [
    { dataset_id: '2' },
    { dataset_slug: 'other' },
    { currency: 'USD' },
    { previous_start: '2025-08-02' },
    { start: '2025-10-02' },
    { country: 'GB' },
    { rule_version: 'unknown' },
  ])
    assert.throws(() => decode({ ...insightFixture, ...patch }))
})
test('rejects inconsistent financial or customer totals, computed ratios and signals', () => {
  for (const patch of [
    { current: { ...insightFixture.current, net_revenue: '81' } },
    { net_change_ratio: '-0.1' },
    { comparison: 'nonpositive_baseline' },
    { repeat_customers: 21 },
    { return_ratio: '0.21' },
    { repeat_ratio: '0.21' },
    { leading_product: { ...insightFixture.leading_product, gross_share: '0.7' } },
    { signals: ['review_returns'] },
    { signals: insightFixture.signals.slice().reverse() },
  ])
    assert.throws(() => decode({ ...insightFixture, ...patch }))
})
test('validates model version shape, source, chronology, cohort and risk share', () => {
  for (const replacement of [
    { model_id: 'oops' },
    { data_kind: 'unknown' },
    { as_of: '2025-12-02' },
    { lookback_start: '2025-11-29' },
    { flagged: 101 },
    { flagged_share: '0.3' },
  ])
    assert.throws(() =>
      decode({
        ...insightFixture,
        churn: {
          ...insightFixture.churn,
          evidence: { ...insightFixture.churn.evidence, ...replacement },
        },
      }),
    )
  assert.throws(() =>
    decode({ ...insightFixture, churn: { ...insightFixture.churn, cohort_size: 19 } }),
  )
})
test('country filtering and no activity do not invent a model score or signal', () => {
  const window = { ...insightWindow, country: 'Nowhere' }
  assert.equal(decodeInsights(emptyInsight, demoDataset, window).churn.evidence, null)
  assert.throws(() =>
    decodeInsights({ ...emptyInsight, churn: insightFixture.churn }, demoDataset, window),
  )
})
test('refused model is independent of business rule evidence', () => {
  const data = {
    ...insightFixture,
    signals: insightFixture.signals.filter((c) => c !== 'review_model_risk'),
  }
  for (const [state, n] of [
    ['unavailable', null],
    ['not_active', null],
    ['insufficient_cohort', 19],
    ['cohort_limit_exceeded', 20001],
  ]) {
    assert.equal(
      decode({ ...data, churn: { state, cohort_size: n, evidence: null } }).churn.state,
      state,
    )
  }
  assert.throws(() =>
    decode({
      ...data,
      churn: { state: 'cohort_limit_exceeded', cohort_size: 20000, evidence: null },
    }),
  )
})
test('keeps ratios exact even above safe integer amounts', () => {
  assert.equal(percent('-0.2000', true), '−20.00%')
  assert.equal(percent('0.2501'), '25.01%')
  assert.equal(percent('12345678901234567890.0000'), '1,234,567,890,123,456,789,000.00%')
  assert.equal(percent(null), 'Not available')
})
test('transport uses scoped GET with no automatic model request', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(new URL(url))
    assert.equal(options.method ?? 'GET', 'GET')
    return new Response(JSON.stringify(insightFixture))
  })
  await fetchInsights('http://localhost:8001/api/v1', demoDataset, insightWindow)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].pathname, '/api/v1/datasets/retail-demo/business-insights')
  assert.equal(requests[0].searchParams.get('end'), insightWindow.end)
})
