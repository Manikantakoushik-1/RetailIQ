import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compareMetric,
  comparisonRows,
  decodeInventory,
  decodeShift,
  fetchInventory,
  fetchShift,
  validateShiftCutoff,
} from '../src/lib/monitoring-client.ts'
import { demoDataset } from './fixtures/live-data.ts'
import { inventoryFixture, shiftFixture } from './fixtures/model-operations.ts'
const inv = () => decodeInventory(inventoryFixture, demoDataset)
const shift = (data) => decodeShift(data, demoDataset, 'churn', inv().churn.model, '2025-12-01')
test('inventory decodes model provenance and independent states', () => {
  assert.equal(inv().churn.state, 'active')
  const data = { ...inventoryFixture, churn: { state: 'unavailable', model: null } }
  assert.equal(decodeInventory(data, demoDataset).churn.state, 'unavailable')
  assert.equal(decodeInventory(data, demoDataset).value.state, 'active')
})
test('inventory rejects incorrect scope, money currency and inconsistent state', () => {
  for (const replacement of [
    { dataset_id: '2' },
    { dataset_slug: 'other' },
    { currency: 'USD' },
    { churn: { state: 'active', model: null } },
    { recommendations: { state: 'not_active', model: inventoryFixture.recommendations.model } },
    { value: { state: 'active', model: { ...inventoryFixture.value.model, currency: 'USD' } } },
  ])
    assert.throws(() => decodeInventory({ ...inventoryFixture, ...replacement }, demoDataset))
})
test('baseline comparison handles directions, ties and zero baseline', () => {
  const data = inv()
  assert.equal(compareMetric(comparisonRows(data, 'churn')[0]).outcome, 'Better')
  assert.equal(compareMetric(comparisonRows(data, 'value')[0]).outcome, 'Better')
  assert.equal(compareMetric(comparisonRows(data, 'recommendations')[0]).outcome, 'Better')
  assert.equal(compareMetric({ actual: 2, baseline: 1, lowerIsBetter: true }).outcome, 'Worse')
  assert.equal(compareMetric({ actual: 0, baseline: 0, lowerIsBetter: false }).relative, null)
  assert.equal(compareMetric({ actual: 1, baseline: 1, lowerIsBetter: false }).outcome, 'Equal')
})
test('cutoff is bounded by artifact observation and latest data day', () => {
  assert.equal(validateShiftCutoff('2025-12-01', '2025-10-01', '2025-11-30'), null)
  assert.ok(validateShiftCutoff('2025-12-02', '2025-10-01', '2025-11-30'))
  assert.ok(validateShiftCutoff('2025-09-30', '2025-10-01', '2025-11-30'))
  assert.ok(validateShiftCutoff('2025-12-01', '2025-10-01', null))
})
test('shift validates version, window, scope, feature order and arithmetic', () => {
  assert.deepEqual(
    shift(shiftFixture).features.map((f) => f.shift),
    [1, -1, 0],
  )
  for (const replacement of [
    { model_id: 'c'.repeat(64) },
    { kind: 'value' },
    { dataset_id: '2' },
    { start: '2025-10-01' },
    { cohort_size: 19 },
    { features: shiftFixture.features.slice().reverse() },
    {
      features: [
        { ...shiftFixture.features[0], standardized_shift: 2 },
        ...shiftFixture.features.slice(1),
      ],
    },
  ])
    assert.throws(() => shift({ ...shiftFixture, ...replacement }))
})
test('diagnostic refusal never returns partial features', () => {
  for (const [status, n] of [
    ['insufficient_cohort', 19],
    ['cohort_limit_exceeded', 20001],
  ]) {
    assert.equal(shift({ ...shiftFixture, status, cohort_size: n, features: [] }).status, status)
    assert.throws(() => shift({ ...shiftFixture, status, cohort_size: n }))
  }
})
test('transport uses one scoped inventory request and explicit version-pinned diagnostic', async (t) => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    paths.push(new URL(url))
    assert.equal(options.method ?? 'GET', 'GET')
    return new Response(
      JSON.stringify(String(url).includes('feature-shift') ? shiftFixture : inventoryFixture),
    )
  })
  const base = 'http://localhost:8001/api/v1'
  const data = await fetchInventory(base, demoDataset)
  await fetchShift(base, demoDataset, 'churn', data.churn.model, '2025-12-01')
  assert.equal(paths.length, 2)
  assert.ok(paths[0].pathname.endsWith('/retail-demo/model-monitoring'))
  assert.equal(paths[1].searchParams.get('model_id'), data.churn.model.model_id)
  assert.equal(paths[1].searchParams.get('as_of'), '2025-12-01')
})
