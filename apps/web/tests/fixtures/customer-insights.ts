import { customerFixture, firstId } from './customers.ts'
import { churnFixture, modelFixture as cm } from './churn.ts'
import { valueFixture, modelFixture as vm } from './value.ts'
import { recFixture, modelFixture as rm } from './recommendations.ts'

export function insightFixture(url: URL): unknown {
  const path = url.pathname
  if (path.endsWith('/churn/model')) return cm
  if (path.endsWith('/value/model')) return vm
  if (path.endsWith('/recommendations/model')) return rm
  if (path.includes('/customers/') && (path.endsWith('/churn') || path.endsWith('/value'))) {
    const kind = path.endsWith('/churn') ? 'churn' : 'value'
    const u = new URL(url)
    u.pathname = '/api/v1/datasets/retail-demo/' + kind + '/predictions'
    const batch = (kind === 'churn' ? churnFixture(u) : valueFixture(u)) as {
      items: Record<string, unknown>[]
      next_cursor: unknown
    }
    const { items, ...scope } = batch
    return { ...scope, prediction: { ...items[0], customer_id: path.split('/').at(-2) } }
  }
  if (path.includes('/customers/') && path.endsWith('/recommendations')) {
    const u = new URL(url)
    u.pathname = '/api/v1/datasets/retail-demo/recommendations/rank'
    u.searchParams.set('customer_id', firstId)
    return { ...(recFixture(u) as Record<string, unknown>), customer_id: path.split('/').at(-2) }
  }
  // Keep existing fixture proportions while moving the example to the model serving period.
  return JSON.parse(JSON.stringify(customerFixture(url)).replace(/2025-01-/g, '2025-12-'))
}
