import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeChurnDetail,
  decodeValueDetail,
  decodeCustomerRecommendations,
} from '../src/lib/customer-insights-client.ts'
import { decodeModel as churn } from '../src/lib/churn-client.ts'
import { decodeModel as value } from '../src/lib/value-client.ts'
import { decodeModel as rec } from '../src/lib/recommendation-client.ts'
import { modelFixture as cm } from './fixtures/churn.ts'
import { modelFixture as vm } from './fixtures/value.ts'
import { modelFixture as rm } from './fixtures/recommendations.ts'
import { demoDataset } from './fixtures/live-data.ts'
import { firstId } from './fixtures/customers.ts'
import { insightFixture } from './fixtures/customer-insights.ts'
const cutoff = '2025-12-04'
const data = (kind) =>
  insightFixture(
    new URL(
      'http://localhost/api/v1/datasets/retail-demo/customers/' +
        firstId +
        '/' +
        kind +
        '?as_of=' +
        cutoff,
    ),
  )
test('direct churn decoder reconciles bigint customer and version', () => {
  const model = churn(cm),
    p = data('churn')
  assert.equal(decodeChurnDetail(p, demoDataset, firstId, model, cutoff).probability, 0.7)
  assert.throws(() =>
    decodeChurnDetail(
      { ...p, prediction: { ...p.prediction, customer_id: '1' } },
      demoDataset,
      firstId,
      model,
      cutoff,
    ),
  )
  assert.throws(() =>
    decodeChurnDetail({ ...p, model_id: '0'.repeat(64) }, demoDataset, firstId, model, cutoff),
  )
})
test('direct value decoder verifies customer, model and currency', () => {
  const model = value(vm),
    p = data('value')
  assert.equal(decodeValueDetail(p, demoDataset, firstId, model, cutoff).expected_gross, 40.5)
  assert.throws(() =>
    decodeValueDetail({ ...p, currency: 'USD' }, demoDataset, firstId, model, cutoff),
  )
})
test('direct recommendation response is customer bound', () => {
  const model = rec(rm),
    p = data('recommendations')
  assert.equal(decodeCustomerRecommendations(p, demoDataset, firstId, model).mode, 'personalized')
  assert.throws(() =>
    decodeCustomerRecommendations({ ...p, customer_id: '1' }, demoDataset, firstId, model),
  )
})
