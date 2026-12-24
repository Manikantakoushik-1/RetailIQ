import { customerId } from './customer-client.ts'
import { get, invalid, object, pathFor, type Dataset } from './data-client.ts'
import * as churn from './churn-client.ts'
import * as value from './value-client.ts'
import * as rec from './recommendation-client.ts'

const root = (dataset: Dataset, id: string) =>
  pathFor(dataset.slug) + '/customers/' + customerId(id)
const cutoffParams = (modelId: string, cutoff: string) =>
  new URLSearchParams({ model_id: modelId, as_of: cutoff })
export function decodeChurnDetail(
  raw: unknown,
  dataset: Dataset,
  id: string,
  model: churn.ChurnModel,
  cutoff: string,
) {
  const v = object(raw)
  const p = churn.decodePredictions(
    { ...v, items: [v.prediction], next_cursor: null },
    dataset,
    model,
    cutoff,
  ).items[0]
  if (!p || p.customer_id !== customerId(id)) invalid()
  return p
}
export function decodeValueDetail(
  raw: unknown,
  dataset: Dataset,
  id: string,
  model: value.ValueModel,
  cutoff: string,
) {
  const v = object(raw)
  const p = value.decodePredictions(
    { ...v, items: [v.prediction], next_cursor: null },
    dataset,
    model,
    cutoff,
  ).items[0]
  if (!p || p.customer_id !== customerId(id)) invalid()
  return p
}
export function decodeCustomerRecommendations(
  raw: unknown,
  dataset: Dataset,
  id: string,
  model: rec.RecModel,
) {
  const v = object(raw)
  if (v.customer_id !== customerId(id)) invalid()
  return rec.decodeRank(v, dataset, model, { mode: 'customer', id })
}
export const fetchChurnDetail = (
  base: string,
  dataset: Dataset,
  id: string,
  model: churn.ChurnModel,
  cutoff: string,
  signal?: AbortSignal,
) =>
  get(
    base,
    root(dataset, id) + '/churn?' + cutoffParams(model.model_id, cutoff),
    (v) => decodeChurnDetail(v, dataset, id, model, cutoff),
    signal,
  )
export const fetchValueDetail = (
  base: string,
  dataset: Dataset,
  id: string,
  model: value.ValueModel,
  cutoff: string,
  signal?: AbortSignal,
) =>
  get(
    base,
    root(dataset, id) + '/value?' + cutoffParams(model.model_id, cutoff),
    (v) => decodeValueDetail(v, dataset, id, model, cutoff),
    signal,
  )
export const fetchCustomerRecommendations = (
  base: string,
  dataset: Dataset,
  id: string,
  model: rec.RecModel,
  signal?: AbortSignal,
) =>
  get(
    base,
    root(dataset, id) +
      '/recommendations?' +
      new URLSearchParams({ model_id: model.model_id, limit: '5' }),
    (v) => decodeCustomerRecommendations(v, dataset, id, model),
    signal,
  )
