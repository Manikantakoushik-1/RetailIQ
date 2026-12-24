import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeModel, decodeRank, identifier } from '../src/lib/recommendation-client.ts'
import { modelFixture, recFixture } from './fixtures/recommendations.ts'
import { demoDataset } from './fixtures/live-data.ts'
const model = decodeModel(modelFixture)
const p = { mode: 'popular', id: '' }
const data = recFixture(new URL('http://localhost/recommendations/rank'))
test('recommendation decoder validates active metadata and empty model', () => {
  assert.equal(model.products, 15)
  assert.equal(decodeModel({ model: null }), null)
  assert.throws(() => decodeModel({ model: { ...modelFixture.model, baskets: 0 } }))
})
test('recommendation decoder checks model and dataset scope', () => {
  assert.equal(decodeRank(data, demoDataset, model, p).items.length, 1)
  assert.throws(() => decodeRank({ ...data, model_id: 'c'.repeat(64) }, demoDataset, model, p))
  assert.throws(() => decodeRank({ ...data, dataset_slug: 'other' }, demoDataset, model, p))
})
test('internal IDs maintain bigint precision', () => {
  assert.equal(identifier('9007199254740993'), '9007199254740993')
  for (const id of ['0', '-1', '1e2', '9223372036854775808', 22])
    assert.throws(() => identifier(id))
})
test('recommendation decoder rejects duplicate and invalid scores', () => {
  assert.throws(() =>
    decodeRank({ ...data, items: [data.items[0], data.items[0]] }, demoDataset, model, p),
  )
  assert.throws(() =>
    decodeRank({ ...data, items: [{ ...data.items[0], score: 2 }] }, demoDataset, model, p),
  )
})
