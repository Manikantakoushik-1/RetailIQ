import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeModel, decodePredictions, validateCutoff } from '../src/lib/value-client.ts'
import { modelFixture, valueFixture, modelId } from './fixtures/value.ts'
import { demoDataset } from './fixtures/live-data.ts'

test('value metadata is nullable and has valid historical scope', () => {
  assert.equal(decodeModel(modelFixture).model_id, modelId)
  assert.equal(decodeModel({ model: null }), null)
  for (const mutate of [
    (m) => (m.model.regularization = 2),
    (m) => (m.model.test.mae = -1),
    (m) => (m.model.test.zero_outcomes = 101),
    (m) => (m.model.plan.test = '2025-06-02'),
  ]) {
    const m = structuredClone(modelFixture)
    mutate(m)
    assert.throws(() => decodeModel(m))
  }
})
test('value predictions pin scope and reject invalid projections and duplicate keys', () => {
  const model = decodeModel(modelFixture),
    cutoff = '2025-12-01'
  const sample = () => valueFixture(new URL('http://localhost/value/predictions?as_of=' + cutoff))
  assert.equal(
    decodePredictions(sample(), demoDataset, model, cutoff).items[0].expected_gross,
    40.5,
  )
  for (const mutate of [
    (p) => (p.model_id = 'b'.repeat(64)),
    (p) => (p.currency = 'USD'),
    (p) => (p.items[0].expected_gross = -1),
    (p) => (p.items[1].customer_id = p.items[0].customer_id),
    (p) => p.items.pop(),
  ]) {
    const p = sample()
    mutate(p)
    assert.throws(() => decodePredictions(p, demoDataset, model, cutoff))
  }
})
test('value cutoff validates calendar and model boundary', () => {
  assert.equal(validateCutoff('2025-12-01', '2025-10-01'), null)
  assert.ok(validateCutoff('2025-09-01', '2025-10-01'))
  assert.ok(validateCutoff('2025-02-30', '2025-10-01'))
})
