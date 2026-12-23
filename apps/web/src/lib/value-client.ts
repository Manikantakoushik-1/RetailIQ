import {
  choice,
  count,
  date,
  decimal,
  get,
  invalid,
  list,
  matches,
  nullable,
  object,
  pathFor,
  type Dataset,
} from './data-client.ts'

const sha = (v: unknown) => matches(v, /^[a-f0-9]{64}$/)
const id = (v: unknown) => matches(v, /^[1-9][0-9]{0,18}$/)
function number(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) ? v : invalid()
}
function nonnegative(v: unknown) {
  const n = number(v)
  return n >= 0 && n <= 4e15 ? n : invalid()
}
function bounded(v: unknown, min: number, max: number) {
  const n = count(v)
  return n >= min && n <= max ? n : invalid()
}
const day = 86400000
export function validateCutoff(value: string, observed: string) {
  try {
    date(value)
  } catch {
    return 'Enter a valid UTC cutoff.'
  }
  if (value < observed || value > '2101-01-01')
    return 'Use a cutoff on or after the model observation boundary, no later than 2101-01-01.'
  return null
}
function evaluation(value: unknown) {
  const v = object(value)
  const result = {
    n: bounded(v.n, 20, 20000),
    mae: nonnegative(v.mae),
    rmse: nonnegative(v.rmse),
    mean_baseline_mae: nonnegative(v.mean_baseline_mae),
    rate_baseline_mae: nonnegative(v.rate_baseline_mae),
    actual_mean: nonnegative(v.actual_mean),
    predicted_mean: nonnegative(v.predicted_mean),
    zero_outcomes: count(v.zero_outcomes),
  }
  if (result.zero_outcomes > result.n || result.rmse + 1e-9 * Math.max(1, result.mae) < result.mae)
    invalid()
  return result
}
export function decodeModel(value: unknown) {
  return nullable(object(value).model, (raw) => {
    const v = object(raw)
    const p = object(v.plan)
    const plan = {
      train: date(p.train),
      validation: date(p.validation),
      test: date(p.test),
      observed_through: date(p.observed_through),
      lookback: bounded(p.lookback, 30, 180),
      horizon: bounded(p.horizon, 7, 90),
      data_kind: choice(p.data_kind, ['synthetic', 'observed'] as const),
    }
    if (
      (Date.parse(plan.validation) - Date.parse(plan.train)) / day < plan.lookback + plan.horizon ||
      (Date.parse(plan.test) - Date.parse(plan.validation)) / day < plan.lookback + plan.horizon ||
      (Date.parse(plan.observed_through) - Date.parse(plan.test)) / day < plan.horizon
    )
      invalid()
    const regularization = number(v.regularization)
    if (![0.01, 0.1, 1].includes(regularization)) invalid()
    return {
      model_id: sha(v.model_id),
      plan,
      currency: matches(v.currency, /^[A-Z]{3}$/),
      regularization,
      train_n: bounded(v.train_n, 40, 20000),
      validation: evaluation(v.validation),
      test: evaluation(v.test),
    }
  })
}
export type ValueModel = NonNullable<ReturnType<typeof decodeModel>>
export function decodePredictions(
  value: unknown,
  dataset: Dataset,
  model: ValueModel,
  cutoff: string,
) {
  const v = object(value)
  if (
    sha(v.model_id) !== model.model_id ||
    v.dataset_slug !== dataset.slug ||
    date(v.as_of) !== cutoff ||
    v.horizon !== model.plan.horizon ||
    v.currency !== dataset.currency ||
    model.currency !== dataset.currency
  )
    invalid()
  const items = list(
    v.items,
    (raw) => {
      const p = object(raw)
      const r = object(p.rfm)
      const expected_gross = nonnegative(p.expected_gross)
      if (expected_gross > 1e15) invalid()
      return {
        customer_id: id(p.customer_id),
        expected_gross,
        historical_rate: nonnegative(p.historical_rate),
        rfm: {
          recency_days: bounded(r.recency_days, 1, model.plan.lookback),
          frequency: bounded(r.frequency, 1, Number.MAX_SAFE_INTEGER),
          monetary: decimal(r.monetary),
        },
      }
    },
    25,
  )
  for (let i = 1; i < items.length; i++)
    if (BigInt(items[i].customer_id) <= BigInt(items[i - 1].customer_id)) invalid()
  const next_cursor = nullable(v.next_cursor, (c) => matches(c, /^[A-Za-z0-9_-]{1,512}$/))
  if (next_cursor && items.length !== 25) invalid()
  return { items, next_cursor }
}
export const fetchModel = (base: string, dataset: Dataset, signal?: AbortSignal) =>
  get(
    base,
    pathFor(dataset.slug) + '/value/model',
    (v) => {
      const m = decodeModel(v)
      if (m && m.currency !== dataset.currency) invalid()
      return m
    },
    signal,
  )
export function fetchPredictions(
  base: string,
  dataset: Dataset,
  model: ValueModel,
  cutoff: string,
  cursor: string | null,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ as_of: cutoff, model_id: model.model_id, limit: '25' })
  if (cursor) params.set('cursor', cursor)
  return get(
    base,
    pathFor(dataset.slug) + '/value/predictions?' + params,
    (v) => decodePredictions(v, dataset, model, cutoff),
    signal,
  )
}
