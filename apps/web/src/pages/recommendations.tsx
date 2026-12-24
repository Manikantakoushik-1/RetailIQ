import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ShoppingBasket, Network, Package, Target, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { InputField, SelectField } from '@/components/ui/forms'
import { Notice, EmptyState, LoadingState, StatusBadge } from '@/components/ui/feedback'
import { MetricCard } from '@/components/analytics/metric-card'
import {
  DatasetPicker,
  DataError,
  LiveTable,
  dataQueryOptions,
} from '@/components/data/data-controls'
import { API_BASE } from '@/lib/status-query'
import { type Dataset } from '@/lib/data-client'
import { ApiError } from '@/lib/api'
import {
  fetchModel,
  fetchRank,
  identifier,
  type RecModel,
  type Context,
} from '@/lib/recommendation-client'
import '../analytics.css'
import '../live-data.css'
import '../churn.css'
import '../recommendations.css'

const pct = (v: number) => (100 * v).toFixed(1) + '%'
function Evaluation({ model }: { model: RecModel }) {
  const t = model.test
  const metrics = [
    ['Hit rate', t.ranking.hit_rate, t.popularity.hit_rate],
    ['Recall', t.ranking.recall, t.popularity.recall],
    ['Precision', t.ranking.precision, t.popularity.precision],
    ['NDCG', t.ranking.ndcg, t.popularity.ndcg],
  ] as const
  return (
    <>
      <Notice
        tone={model.plan.data_kind === 'synthetic' ? 'warning' : 'neutral'}
        title={
          model.plan.data_kind === 'synthetic'
            ? 'Synthetic demonstration — not real customer evidence'
            : 'Historical evaluation'
        }
      >
        <p>
          Item affinity is learned from {model.plan.start} to {model.plan.cutoff} (exclusive). The
          later window ends {model.plan.observed_through} (exclusive). Offline ranking metrics do
          not measure conversion uplift.
        </p>
      </Notice>
      <div className="riq-metrics-grid riq-churn-metrics">
        <MetricCard
          label="Training baskets"
          value={String(model.baskets)}
          description="Distinct sale orders"
          icon={ShoppingBasket}
        />
        <MetricCard
          label="Learned products"
          value={String(model.products)}
          description="Training catalog"
          icon={Package}
        />
        <MetricCard
          label="Product pairs"
          value={String(model.pairs)}
          description="Observed co-purchases"
          icon={Network}
        />
        <MetricCard
          label="Hit rate @5"
          value={pct(t.ranking.hit_rate)}
          description={t.customers + ' held-out customers'}
          icon={Target}
        />
      </div>
      <Card className="riq-live-card">
        <h2>Ranking quality · top 5</h2>
        <p className="riq-analytics-muted">
          Novel product prediction against popularity. {t.cold_start} of {t.customers} eligible
          customers had no training history. Unseen test items count as misses.
        </p>
        <div className="riq-rec-comparison">
          {metrics.map(([name, rank, pop]) => (
            <div key={name} className="riq-rec-metric">
              <strong>{name}</strong>
              <div className="riq-churn-risk">
                <span>Item affinity · {pct(rank)}</span>
                <progress max={1} value={rank} aria-label={name + ' item affinity'} />
              </div>
              <div className="riq-churn-risk">
                <span>Popularity · {pct(pop)}</span>
                <progress max={1} value={pop} aria-label={name + ' popularity'} />
              </div>
            </div>
          ))}
        </div>
      </Card>
    </>
  )
}

function Rankings({
  dataset,
  model,
  refresh,
}: {
  dataset: Dataset
  model: RecModel
  refresh: () => void
}) {
  const [mode, setMode] = useState<Context['mode']>('popular')
  const [id, setId] = useState('')
  const [context, setContext] = useState<Context>({ mode: 'popular', id: '' })
  const [error, setError] = useState('')
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'recommendation-rank', dataset.id, model.model_id, context],
    queryFn: ({ signal }) => fetchRank(API_BASE, dataset, model, context, signal),
  })
  function apply(e: FormEvent) {
    e.preventDefault()
    try {
      setContext({ mode, id: mode === 'popular' ? '' : identifier(id) })
      setError('')
    } catch {
      setError('Enter a valid internal ID from this dataset.')
    }
  }
  function explore(productId: string) {
    setMode('product')
    setId(productId)
    setError('')
    setContext({ mode: 'product', id: productId })
  }
  return (
    <Card className="riq-live-card">
      <h2>Product discovery</h2>
      <p className="riq-analytics-muted">
        Ranked using the active model and purchase context before {model.plan.observed_through} UTC.
        Known items are excluded; popularity fills missing affinity candidates.
      </p>
      <form className="riq-live-form" onSubmit={apply} noValidate>
        <SelectField
          label="Recommendation mode"
          value={mode}
          onChange={(e) => {
            setMode(e.target.value as Context['mode'])
            setId('')
            setError('')
          }}
        >
          <option value="popular">Popular products</option>
          <option value="product">Related products</option>
          <option value="customer">Personalized recommendations</option>
        </SelectField>
        {mode !== 'popular' && (
          <InputField
            label={mode === 'product' ? 'Internal product ID' : 'Internal customer ID'}
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder="e.g. 12"
          />
        )}
        {error && <p role="alert">{error}</p>}
        <div className="riq-live-actions">
          <Button type="submit">Show recommendations</Button>
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              setMode('popular')
              setId('')
              setError('')
              setContext({ mode: 'popular', id: '' })
            }}
          >
            Reset
          </Button>
        </div>
      </form>
      {query.isFetching ? (
        <LoadingState label="Ranking products" />
      ) : query.isError ? (
        query.error instanceof ApiError && query.error.status === 409 ? (
          <div role="alert">
            <Notice title="Active model changed" tone="warning">
              <Button variant="outline" onClick={refresh}>
                Reload model
              </Button>
            </Notice>
          </div>
        ) : (
          <DataError error={query.error} retry={() => void query.refetch()} />
        )
      ) : (
        query.data && (
          <>
            <StatusBadge tone="neutral">
              {
                {
                  popular: 'Popularity ranking',
                  product: 'Related products',
                  personalized: 'Personalized ranking',
                  cold_start: 'Cold-start popularity',
                }[query.data.mode]
              }
            </StatusBadge>
            {query.data.items.length ? (
              <LiveTable
                title="Ranked product recommendations"
                headers={[
                  'Product',
                  'Basket reach',
                  'Similarity',
                  'Pair support',
                  'Confidence',
                  'Lift',
                  'Explore',
                ]}
              >
                {query.data.items.map((p) => (
                  <tr key={p.product_id}>
                    <th scope="row">
                      <strong>{p.name}</strong>
                      <small className="riq-rec-product-id">
                        #{p.product_id} · {p.category ?? 'Uncategorized'}
                      </small>
                    </th>
                    <td>{pct(p.support)}</td>
                    <td>
                      {p.affinity
                        ? p.score.toFixed(3) + ' · #' + p.affinity.source_id
                        : 'Popularity'}
                    </td>
                    <td>{p.affinity ? pct(p.affinity.support) : '—'}</td>
                    <td>{p.affinity ? pct(p.affinity.confidence) : '—'}</td>
                    <td>{p.affinity ? p.affinity.lift.toFixed(2) + '×' : '—'}</td>
                    <td>
                      <Button
                        variant="outline"
                        onClick={() => explore(p.product_id)}
                        aria-label={'Explore related products for ' + p.name}
                      >
                        Related
                      </Button>
                    </td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No unseen products"
                description="This model has no remaining candidates for the selected context."
              />
            )}
            <p className="riq-analytics-muted">
              Similarity is cosine co-occurrence, not a probability. Pair metrics refer to the
              strongest matching source product. Lift above 1 indicates above-independent
              co-purchase frequency, not causation.
            </p>
          </>
        )
      )}
    </Card>
  )
}
function Workspace({ dataset }: { dataset: Dataset }) {
  const q = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'recommendation-model', dataset.id, dataset.slug],
    queryFn: ({ signal }) => fetchModel(API_BASE, dataset, signal),
  })
  const refresh = () => void q.refetch()
  return (
    <section className="riq-live-results" aria-label="Recommendation workspace">
      <Card className="riq-live-card">
        <div className="riq-live-toolbar">
          <div>
            <h2>Active recommendation model</h2>
            <p className="riq-analytics-muted">
              Offline market basket analysis · item-item collaborative filtering
            </p>
          </div>
          <Button variant="outline" disabled={q.isFetching} onClick={refresh}>
            <RefreshCw size={16} aria-hidden="true" />
            Refresh model
          </Button>
        </div>
        {q.isFetching ? (
          <LoadingState label="Loading model" />
        ) : q.isError ? (
          <DataError error={q.error} retry={refresh} />
        ) : q.data ? (
          <>
            <StatusBadge tone="success">Active version available</StatusBadge>
            <p className="riq-churn-version riq-analytics-muted">Version: {q.data.model_id}</p>
          </>
        ) : (
          <EmptyState
            title="No active model"
            description="Train and activate a recommendation model for this dataset using the local CLI."
          />
        )}
      </Card>
      {!q.isFetching && !q.isError && q.data && (
        <>
          <Evaluation model={q.data} />
          <Rankings key={q.data.model_id} dataset={dataset} model={q.data} refresh={refresh} />
        </>
      )}
    </section>
  )
}
export default function Recommendations() {
  const [dataset, setDataset] = useState<Dataset | null>(null)
  return (
    <div className="riq-analytics-page riq-live-results riq-churn-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Recommendations</h1>
          <p className="riq-analytics-muted">
            Discover product affinity and personalized cross-sell opportunities.
          </p>
        </div>
      </header>
      <DatasetPicker selected={dataset} onSelect={setDataset} compact />
      {dataset && <Workspace key={dataset.id + ':' + dataset.slug} dataset={dataset} />}
    </div>
  )
}
