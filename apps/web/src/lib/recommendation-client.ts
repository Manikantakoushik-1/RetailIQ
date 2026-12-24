import {
  choice,
  count,
  date,
  get,
  invalid,
  list,
  matches,
  nullable,
  object,
  pathFor,
  text,
  type Dataset,
} from './data-client.ts'
const sha = (v: unknown) => matches(v, /^[a-f0-9]{64}$/)
export function identifier(v: unknown) {
  const id = matches(v, /^[1-9][0-9]{0,18}$/)
  return BigInt(id) <= 9223372036854775807n ? id : invalid()
}
function fraction(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : invalid()
}
function bounded(v: unknown, min: number, max: number) {
  const n = count(v)
  return n >= min && n <= max ? n : invalid()
}
function metrics(raw: unknown) {
  const v = object(raw)
  return {
    hit_rate: fraction(v.hit_rate),
    recall: fraction(v.recall),
    precision: fraction(v.precision),
    ndcg: fraction(v.ndcg),
  }
}
export function decodeModel(raw: unknown) {
  return nullable(object(raw).model, (value) => {
    const v = object(value),
      p = object(v.plan),
      t = object(v.test)
    const plan = {
      start: date(p.start),
      cutoff: date(p.cutoff),
      observed_through: date(p.observed_through),
      data_kind: choice(p.data_kind, ['synthetic', 'observed'] as const),
    }
    if (
      !(plan.start < plan.cutoff && plan.cutoff < plan.observed_through) ||
      Date.parse(plan.observed_through) - Date.parse(plan.start) > 366 * 86400000
    )
      invalid()
    const customers = bounded(t.customers, 1, 20000)
    return {
      model_id: sha(v.model_id),
      plan,
      baskets: bounded(v.baskets, 1, 20000),
      products: bounded(v.products, 2, 1000),
      pairs: bounded(v.pairs, 0, 50000),
      test: {
        customers,
        cold_start: bounded(t.cold_start, 0, customers),
        ranking: metrics(t.ranking),
        popularity: metrics(t.popularity),
      },
    }
  })
}
export type RecModel = NonNullable<ReturnType<typeof decodeModel>>
export type Context = { mode: 'popular' | 'product' | 'customer'; id: string }
export function decodeRank(raw: unknown, dataset: Dataset, model: RecModel, context: Context) {
  const v = object(raw)
  if (
    sha(v.model_id) !== model.model_id ||
    v.dataset_slug !== dataset.slug ||
    date(v.as_of) !== model.plan.observed_through
  )
    invalid()
  const mode = choice(v.mode, ['popular', 'product', 'personalized', 'cold_start'] as const)
  if (
    context.mode === 'customer'
      ? !['personalized', 'cold_start'].includes(mode)
      : mode !== context.mode
  )
    invalid()
  const items = list(
    v.items,
    (raw) => {
      const v = object(raw)
      const product_id = identifier(v.product_id)
      const score = fraction(v.score)
      const affinity = nullable(v.affinity, (raw) => {
        const a = object(raw)
        const source_id = identifier(a.source_id)
        const lift = a.lift
        if (
          source_id === product_id ||
          (context.mode === 'product' && source_id !== context.id) ||
          typeof lift !== 'number' ||
          !Number.isFinite(lift) ||
          lift <= 0 ||
          lift > model.baskets
        )
          invalid()
        return {
          source_id,
          lift,
          cooccurrences: bounded(a.cooccurrences, 1, model.baskets),
          support: fraction(a.support),
          confidence: fraction(a.confidence),
        }
      })
      if (
        score > 0 !== Boolean(affinity) ||
        (context.mode === 'product' && product_id === context.id) ||
        (mode === 'popular' && affinity)
      )
        invalid()
      return {
        product_id,
        name: text(v.name),
        category: nullable(v.category, text),
        support: fraction(v.support),
        score,
        affinity,
      }
    },
    5,
  )
  if (new Set(items.map((i) => i.product_id)).size !== items.length) invalid()
  return { mode, items }
}
export const fetchModel = (base: string, dataset: Dataset, signal?: AbortSignal) =>
  get(base, pathFor(dataset.slug) + '/recommendations/model', decodeModel, signal)
export function fetchRank(
  base: string,
  dataset: Dataset,
  model: RecModel,
  context: Context,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ model_id: model.model_id, limit: '5' })
  if (context.mode !== 'popular')
    params.set(context.mode === 'product' ? 'product_id' : 'customer_id', identifier(context.id))
  return get(
    base,
    pathFor(dataset.slug) + '/recommendations/rank?' + params,
    (v) => decodeRank(v, dataset, model, context),
    signal,
  )
}
