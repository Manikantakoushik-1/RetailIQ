import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeModel, decodePredictions, validateCutoff } from '../src/lib/churn-client.ts'
import { modelFixture, churnFixture, modelId } from './fixtures/churn.ts'
import { demoDataset } from './fixtures/live-data.ts'

test('model metadata has chronological windows and reconciled confusion matrix', () => {
  const model = decodeModel(modelFixture)
  assert.equal(model.model_id, modelId)
  assert.equal(model.plan.data_kind, 'synthetic')
  assert.equal(decodeModel({ model: null }), null)
})
test('rejects malformed model and evaluation provenance', () => {
  for (const mutate of [
    (m) => (m.model.threshold = 2),
    (m) => (m.model.test.tp = 1000),
    (m) => (m.model.plan.test = '2025-06-02'),
    (m) => (m.model.plan.data_kind = 'unknown'),
    (m) => (m.model.validation.brier = NaN),
  ]) {
    const m = structuredClone(modelFixture)
    mutate(m)
    assert.throws(() => decodeModel(m))
  }
})
const cutoff = '2025-12-01'
const sample = () => churnFixture(new URL('http://localhost/churn/predictions?as_of=' + cutoff))
test('prediction decoder pins model, dataset and cutoff; preserves large keys', () => {
  const model = decodeModel(modelFixture)
  assert.equal(
    decodePredictions(sample(), demoDataset, model, cutoff).items[0].customer_id,
    '9007199254740993',
  )
  for (const mutate of [
    (p) => (p.model_id = 'b'.repeat(64)),
    (p) => (p.dataset_slug = 'different'),
    (p) => (p.as_of = '2025-11-30'),
    (p) => (p.items[0].probability = 1.2),
    (p) => (p.items[0].flagged = false),
    (p) => (p.items[0].contributions = [1, 2]),
    (p) => (p.items[1].customer_id = p.items[0].customer_id),
    (p) => p.items.pop(),
  ]) {
    const p = sample()
    mutate(p)
    assert.throws(() => decodePredictions(p, demoDataset, model, cutoff))
  }
})
test('validates explicit scoring cutoff', () => {
  assert.equal(validateCutoff(cutoff, '2025-10-01'), null)
  assert.ok(validateCutoff('2025-09-30', '2025-10-01'))
  assert.ok(validateCutoff('2025-02-30', '2025-10-01'))
})
