import { decodeModel as churnModel, validateCutoff, type ChurnModel } from './churn-client.ts'
import { decodeModel as valueModel, type ValueModel } from './value-client.ts'
import { decodeModel as recModel } from './recommendation-client.ts'
import {
  choice,
  count,
  date,
  get,
  invalid,
  list,
  nullable,
  object,
  pathFor,
  type Dataset,
} from './data-client.ts'

export const modelKinds = ['churn', 'value', 'recommendations'] as const
export type ModelKind = (typeof modelKinds)[number]
export type SupervisedKind = 'churn' | 'value'
export const names: Record<ModelKind, string> = {
  churn: 'Churn intelligence',
  value: 'Customer value',
  recommendations: 'Recommendations',
}
export const featureNames = ['recency_days', 'log_frequency', 'signed_log_monetary'] as const
export const featureLabels = {
  recency_days: 'Recency (days)',
  log_frequency: 'Log purchase frequency',
  signed_log_monetary: 'Signed log net revenue',
}
type Entry<T> = { state: 'active'; model: T } | { state: 'not_active' | 'unavailable'; model: null }
function entry<T>(raw: unknown, decode: (raw: unknown) => T | null): Entry<T> {
  const v = object(raw)
  const state = choice(v.state, ['active', 'not_active', 'unavailable'] as const)
  const model = decode(v)
  if (state === 'active') return model !== null ? { state, model } : invalid()
  return model === null ? { state, model: null } : invalid()
}
function scope(v: Record<string, unknown>, dataset: Dataset) {
  if (v.dataset_slug !== dataset.slug || v.dataset_id !== dataset.id) invalid()
}
export function decodeInventory(raw: unknown, dataset: Dataset) {
  const v = object(raw)
  scope(v, dataset)
  if (v.currency !== dataset.currency) invalid()
  const value = entry(v.value, valueModel)
  if (value.model && value.model.currency !== dataset.currency) invalid()
  return {
    latest_event_day: nullable(v.latest_event_day, date),
    churn: entry(v.churn, churnModel),
    value,
    recommendations: entry(v.recommendations, recModel),
  }
}
export type Inventory = ReturnType<typeof decodeInventory>
export function followingDay(day: string) {
  return new Date(Date.parse(date(day)) + 86400000).toISOString().slice(0, 10)
}
export function validateShiftCutoff(cutoff: string, observed: string, latest: string | null) {
  const problem = validateCutoff(cutoff, observed)
  if (problem) return problem
  if (!latest || cutoff > followingDay(latest))
    return 'Cutoff exceeds the latest recorded event boundary.'
  return null
}

export type Comparison = {
  label: string
  actual: number
  baseline: number
  baselineLabel: string
  lowerIsBetter: boolean
}
export function compareMetric(metric: Comparison) {
  // No relative difference when baseline is zero, no rounding before comparison.
  const improvement = (metric.actual - metric.baseline) * (metric.lowerIsBetter ? -1 : 1)
  return {
    outcome: improvement > 0 ? 'Better' : improvement < 0 ? 'Worse' : 'Equal',
    improvement,
    relative: metric.baseline === 0 ? null : improvement / metric.baseline,
  }
}
export function comparisonRows(inventory: Inventory, kind: ModelKind): Comparison[] {
  const { churn, value, recommendations } = inventory
  if (kind === 'churn' && churn.model) {
    const t = churn.model.test
    return [
      {
        label: 'Brier score',
        actual: t.brier,
        baseline: t.baseline_brier,
        baselineLabel: 'Prevalence',
        lowerIsBetter: true,
      },
      {
        label: 'ROC AUC',
        actual: t.auc,
        baseline: 0.5,
        baselineLabel: 'Chance reference',
        lowerIsBetter: false,
      },
    ]
  }
  if (kind === 'value' && value.model) {
    const t = value.model.test
    return [
      {
        label: 'MAE',
        actual: t.mae,
        baseline: t.mean_baseline_mae,
        baselineLabel: 'Training mean',
        lowerIsBetter: true,
      },
      {
        label: 'MAE',
        actual: t.mae,
        baseline: t.rate_baseline_mae,
        baselineLabel: 'Historical rate',
        lowerIsBetter: true,
      },
    ]
  }
  if (kind === 'recommendations' && recommendations.model) {
    const t = recommendations.model.test
    return [
      {
        label: 'NDCG@5',
        actual: t.ranking.ndcg,
        baseline: t.popularity.ndcg,
        baselineLabel: 'Popularity',
        lowerIsBetter: false,
      },
      {
        label: 'Recall@5',
        actual: t.ranking.recall,
        baseline: t.popularity.recall,
        baselineLabel: 'Popularity',
        lowerIsBetter: false,
      },
    ]
  }
  return []
}
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : invalid())
export function decodeShift(
  raw: unknown,
  dataset: Dataset,
  kind: SupervisedKind,
  model: ChurnModel | ValueModel,
  cutoff: string,
) {
  const v = object(raw)
  scope(v, dataset)
  const start = date(v.start)
  if (
    v.kind !== kind ||
    v.model_id !== model.model_id ||
    date(v.as_of) !== cutoff ||
    Date.parse(cutoff) - Date.parse(start) !== model.plan.lookback * 86400000
  )
    invalid()
  const status = choice(v.status, [
    'ready',
    'insufficient_cohort',
    'cohort_limit_exceeded',
  ] as const)
  const cohortSize = count(v.cohort_size)
  const features = list(
    v.features,
    (raw) => {
      const f = object(raw)
      const trainingMean = finite(f.training_mean)
      const scale = finite(f.training_scale)
      const mean = finite(f.cohort_mean)
      const shift = finite(f.standardized_shift)
      if (scale <= 0) invalid()
      const calculated = (mean - trainingMean) / scale
      if (
        !Number.isFinite(calculated) ||
        Math.abs(shift - calculated) > 1e-9 * Math.max(1, Math.abs(calculated))
      )
        invalid()
      return { feature: choice(f.feature, featureNames), trainingMean, scale, mean, shift }
    },
    3,
  )
  if (
    status === 'ready'
      ? cohortSize < 20 ||
        cohortSize > 20000 ||
        features.length !== 3 ||
        featureNames.some((name, i) => name !== features[i].feature)
      : features.length !== 0 ||
        (status === 'insufficient_cohort' ? cohortSize >= 20 : cohortSize !== 20001)
  )
    invalid()
  return { start, cutoff, status, cohortSize, features }
}
export const fetchInventory = (base: string, dataset: Dataset, signal?: AbortSignal) =>
  get(base, pathFor(dataset.slug) + '/model-monitoring', (v) => decodeInventory(v, dataset), signal)
export const fetchShift = (
  base: string,
  dataset: Dataset,
  kind: SupervisedKind,
  model: ChurnModel | ValueModel,
  cutoff: string,
  signal?: AbortSignal,
) =>
  get(
    base,
    pathFor(dataset.slug) +
      '/model-monitoring/feature-shift?' +
      new URLSearchParams({ kind, model_id: model.model_id, as_of: cutoff }),
    (v) => decodeShift(v, dataset, kind, model, cutoff),
    signal,
  )
