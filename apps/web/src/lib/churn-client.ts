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
  boolean,
  type Dataset,
} from './data-client.ts'

const sha = (v: unknown) => matches(v, /^[a-f0-9]{64}$/)
const id = (v: unknown) => matches(v, /^[1-9][0-9]{0,18}$/)
function number(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) ? v : invalid()
}
function fraction(v: unknown) {
  const n = number(v)
  return n >= 0 && n <= 1 ? n : invalid()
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
    positives: count(v.positives),
    auc: fraction(v.auc),
    average_precision: fraction(v.average_precision),
    f1: fraction(v.f1),
    brier: fraction(v.brier),
    baseline_brier: fraction(v.baseline_brier),
    tp: count(v.tp),
    fp: count(v.fp),
    tn: count(v.tn),
    fn: count(v.fn),
  }
  if (
    result.tp + result.fp + result.tn + result.fn !== result.n ||
    result.tp + result.fn !== result.positives ||
    result.positives < 2 ||
    result.n - result.positives < 2
  )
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
    const threshold = fraction(v.threshold)
    const prevalence = fraction(v.prevalence)
    if (threshold < 0.2 || threshold > 0.8 || prevalence <= 0 || prevalence >= 1) invalid()
    return {
      model_id: sha(v.model_id),
      plan,
      threshold,
      prevalence,
      train_n: bounded(v.train_n, 40, 20000),
      validation: evaluation(v.validation),
      test: evaluation(v.test),
    }
  })
}
export type ChurnModel = NonNullable<ReturnType<typeof decodeModel>>
export function decodePredictions(
  value: unknown,
  dataset: Dataset,
  model: ChurnModel,
  cutoff: string,
) {
  const v = object(value)
  if (
    sha(v.model_id) !== model.model_id ||
    v.dataset_slug !== dataset.slug ||
    date(v.as_of) !== cutoff ||
    v.horizon !== model.plan.horizon
  )
    invalid()
  const items = list(
    v.items,
    (raw) => {
      const p = object(raw)
      const r = object(p.rfm)
      const probability = fraction(p.probability)
      const flagged = boolean(p.flagged)
      const contributions = list(p.contributions, number, 3)
      if (contributions.length !== 3 || flagged !== probability >= model.threshold) invalid()
      return {
        customer_id: id(p.customer_id),
        probability,
        flagged,
        contributions,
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
  get(base, pathFor(dataset.slug) + '/churn/model', decodeModel, signal)
export function fetchPredictions(
  base: string,
  dataset: Dataset,
  model: ChurnModel,
  cutoff: string,
  cursor: string | null,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ as_of: cutoff, model_id: model.model_id, limit: '25' })
  if (cursor) params.set('cursor', cursor)
  return get(
    base,
    pathFor(dataset.slug) + '/churn/predictions?' + params,
    (v) => decodePredictions(v, dataset, model, cutoff),
    signal,
  )
}
