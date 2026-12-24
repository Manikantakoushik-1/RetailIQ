import { useState } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import { LiveTable, dataQueryOptions } from '@/components/data/data-controls'
import { API_BASE } from '@/lib/status-query'
import { ApiError } from '@/lib/api'
import { type Dataset } from '@/lib/data-client'
import * as churn from '@/lib/churn-client'
import * as value from '@/lib/value-client'
import * as rec from '@/lib/recommendation-client'
import {
  fetchChurnDetail,
  fetchValueDetail,
  fetchCustomerRecommendations,
} from '@/lib/customer-insights-client'
import type { ReactNode } from 'react'

type Props = { dataset: Dataset; id: string; cutoff: string }
type Outcome<T> = { state: 'unavailable'; reason: string } | { state: 'ready'; result: T }
const unavailable = (reason: string) => ({ state: 'unavailable', reason }) as const
const ready = <T,>(result: T) => ({ state: 'ready', result }) as const

function Panel<T>({
  title,
  query,
  children,
}: {
  title: string
  query: UseQueryResult<Outcome<T>>
  children: (v: T) => ReactNode
}) {
  const error = query.error instanceof ApiError ? query.error : null
  return (
    <Card className="riq-live-card">
      <div className="riq-live-toolbar">
        <h3>{title}</h3>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh {title.toLowerCase()}
        </Button>
      </div>
      {query.isFetching ? (
        <LoadingState label={'Loading ' + title.toLowerCase()} />
      ) : query.isError ? (
        <div role="alert">
          <Notice tone="error" title="Insight unavailable">
            {error?.status === 409
              ? 'The active model changed. Refresh to pin the new version.'
              : error?.status === 404
                ? 'This customer is not eligible for this model at the selected cutoff.'
                : error?.status === 422
                  ? 'The requested model window is not supported by observed data.'
                  : error?.status === 503
                    ? 'Database or model artifact unavailable. Retry after recovery.'
                    : 'The request failed or returned an invalid contract.'}
            {error?.requestId && <p className="riq-request-id">Request ID: {error.requestId}</p>}
          </Notice>
        </div>
      ) : query.data?.state === 'unavailable' ? (
        <p className="riq-analytics-muted">{query.data.reason}</p>
      ) : query.data?.state === 'ready' ? (
        children(query.data.result)
      ) : null}
    </Card>
  )
}
function Results({ dataset, id, cutoff }: Props) {
  const scope = ['data', API_BASE, 'customer-insights', dataset.id, dataset.slug, id, cutoff]
  const c = useQuery({
    ...dataQueryOptions,
    queryKey: [...scope, 'churn'],
    queryFn: async ({ signal }) => {
      const model = await churn.fetchModel(API_BASE, dataset, signal)
      if (!model) return unavailable('No active churn model for this dataset.')
      if (churn.validateCutoff(cutoff, model.plan.observed_through))
        return unavailable('Profile cutoff predates the active churn model observation boundary.')
      return ready({
        model,
        prediction: await fetchChurnDetail(API_BASE, dataset, id, model, cutoff, signal),
      })
    },
  })
  const v = useQuery({
    ...dataQueryOptions,
    queryKey: [...scope, 'value'],
    queryFn: async ({ signal }) => {
      const model = await value.fetchModel(API_BASE, dataset, signal)
      if (!model) return unavailable('No active customer value model for this dataset.')
      if (value.validateCutoff(cutoff, model.plan.observed_through))
        return unavailable('Profile cutoff predates the active value model observation boundary.')
      return ready({
        model,
        prediction: await fetchValueDetail(API_BASE, dataset, id, model, cutoff, signal),
      })
    },
  })
  const r = useQuery({
    ...dataQueryOptions,
    queryKey: [...scope, 'recommendations'],
    queryFn: async ({ signal }) => {
      const model = await rec.fetchModel(API_BASE, dataset, signal)
      if (!model) return unavailable('No active recommendation model for this dataset.')
      if (model.plan.observed_through > cutoff)
        return unavailable(
          'Recommendation snapshot is later than the profile cutoff. Choose a later profile window.',
        )
      return ready({
        model,
        page: await fetchCustomerRecommendations(API_BASE, dataset, id, model, signal),
      })
    },
  })
  const money = (n: number) =>
    new Intl.NumberFormat('en-GB', { style: 'currency', currency: dataset.currency }).format(n)
  return (
    <>
      <Panel title="Churn risk" query={c}>
        {({ model, prediction }) => (
          <>
            <StatusBadge tone={prediction.flagged ? 'warning' : 'neutral'}>
              {prediction.flagged ? 'Flagged for review' : 'Below model threshold'}
            </StatusBadge>
            <p className="riq-rec-insight-value">{(100 * prediction.probability).toFixed(1)}%</p>
            <p className="riq-analytics-muted">
              {model.plan.horizon}-day inactivity probability · {model.plan.data_kind} · cutoff{' '}
              {cutoff} (UTC)
            </p>
            <p>
              Threshold {(model.threshold * 100).toFixed(1)}%. A model score is not a guarantee of
              customer behavior.
            </p>
          </>
        )}
      </Panel>
      <Panel title="Customer value" query={v}>
        {({ model, prediction }) => (
          <>
            <p className="riq-rec-insight-value">{money(prediction.expected_gross)}</p>
            <p className="riq-analytics-muted">
              Expected gross spending over {model.plan.horizon} days · {model.plan.data_kind} ·
              cutoff {cutoff} (UTC)
            </p>
            <p>
              Historical run-rate estimate: {money(prediction.historical_rate)}. Not net revenue or
              lifetime value.
            </p>
          </>
        )}
      </Panel>
      <Panel title="Product recommendations" query={r}>
        {({ model, page }) => (
          <>
            <StatusBadge tone="neutral">
              {page.mode === 'cold_start' ? 'Cold-start popularity' : 'Personalized ranking'}
            </StatusBadge>
            <p className="riq-analytics-muted">
              Model observation boundary: {model.plan.observed_through} UTC · {model.plan.data_kind}
              . This is a historical recommendation snapshot, not a forecast at the profile date.
            </p>
            {page.items.length ? (
              <LiveTable
                title="Recommended products for this customer"
                headers={['Product', 'Similarity', 'Lift']}
              >
                {page.items.map((p) => (
                  <tr key={p.product_id}>
                    <th scope="row">{p.name}</th>
                    <td>{p.affinity ? p.score.toFixed(3) : 'Popularity'}</td>
                    <td>{p.affinity ? p.affinity.lift.toFixed(2) + '×' : '—'}</td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <p>No unseen products available in this model.</p>
            )}
          </>
        )}
      </Panel>
    </>
  )
}
export function CustomerInsights(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <section className="riq-profile-body" aria-label="Predictive intelligence">
      <Card className="riq-live-card">
        <div className="riq-live-toolbar">
          <div>
            <h2>Predictive intelligence</h2>
            <p className="riq-analytics-muted">
              Load dataset-wide model insights for this customer. The profile country filter does
              not apply to predictions.
            </p>
          </div>
          <Button variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide intelligence' : 'Load intelligence'}
          </Button>
        </div>
      </Card>
      {open && <Results {...props} />}
    </section>
  )
}
