import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  BrainCircuit,
  ChartNoAxesCombined,
  Target,
  Gauge,
  CalendarDays,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { InputField } from '@/components/ui/forms'
import { Notice, LoadingState, EmptyState, StatusBadge } from '@/components/ui/feedback'
import { MetricCard } from '@/components/analytics/metric-card'
import {
  DatasetPicker,
  DataError,
  LiveTable,
  PageControls,
  useCursor,
  dataQueryOptions,
} from '@/components/data/data-controls'
import { API_BASE } from '@/lib/status-query'
import { formatMoney, type Dataset } from '@/lib/data-client'
import { ApiError } from '@/lib/api'
import { fetchModel, fetchPredictions, validateCutoff, type ValueModel } from '@/lib/value-client'
import '../analytics.css'
import '../live-data.css'
import '../churn.css'
import '../value.css'

const money = (v: number, currency: string) =>
  currency + ' ' + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function Assessment({ model }: { model: ValueModel }) {
  const t = model.test,
    c = model.currency
  const rows = [
    ['Ridge forecast', t.mae],
    ['Training mean', t.mean_baseline_mae],
    ['Historical run rate', t.rate_baseline_mae],
  ] as const
  const max = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <>
      <Notice
        tone={model.plan.data_kind === 'synthetic' ? 'warning' : 'neutral'}
        title={
          model.plan.data_kind === 'synthetic'
            ? 'Synthetic demonstration — not real customer evidence'
            : 'Observed-data model — historical evaluation'
        }
      >
        <p>
          Forecasts gross purchase revenue over {model.plan.horizon} days. Not lifetime value, net
          revenue or profit; returns are excluded from the target. Estimates are not guarantees.
        </p>
      </Notice>
      <div className="riq-metrics-grid riq-churn-metrics">
        <MetricCard
          label="Test MAE"
          value={money(t.mae, c)}
          description="Mean absolute forecast error"
          icon={Target}
        />
        <MetricCard
          label="Test RMSE"
          value={money(t.rmse, c)}
          description="Penalizes large errors"
          icon={Gauge}
        />
        <MetricCard
          label="Actual mean"
          value={money(t.actual_mean, c)}
          description={`Predicted mean: ${money(t.predicted_mean, c)}`}
          icon={ChartNoAxesCombined}
        />
        <MetricCard
          label="Test customers"
          value={String(t.n)}
          description={`${t.zero_outcomes} had zero future gross revenue`}
          icon={BrainCircuit}
        />
      </div>
      <div className="riq-live-breakdowns">
        <Card className="riq-live-card">
          <h2>Held-out baseline comparison</h2>
          <p className="riq-analytics-muted">
            Mean absolute error · lower is better. Weak performance is shown, not hidden.
          </p>
          {rows.map(([label, v]) => (
            <div className="riq-value-bar" key={label}>
              <div className="riq-live-toolbar">
                <span>{label}</span>
                <strong>{money(v, c)}</strong>
              </div>
              <progress aria-label={label + ' MAE'} value={v} max={max} />
            </div>
          ))}
        </Card>
        <Card className="riq-live-card">
          <h2>Temporal evaluation</h2>
          <p className="riq-analytics-muted">
            Validation selects regularization; test is held out from training and selection.
          </p>
          <LiveTable title="Historical splits" headers={['Split', 'Cutoff', 'Customers', 'MAE']}>
            <tr>
              <th scope="row">Train</th>
              <td>{model.plan.train}</td>
              <td>{model.train_n}</td>
              <td>—</td>
            </tr>
            <tr>
              <th scope="row">Validation</th>
              <td>{model.plan.validation}</td>
              <td>{model.validation.n}</td>
              <td>{money(model.validation.mae, c)}</td>
            </tr>
            <tr>
              <th scope="row">Test</th>
              <td>{model.plan.test}</td>
              <td>{t.n}</td>
              <td>{money(t.mae, c)}</td>
            </tr>
          </LiveTable>
          <dl className="riq-live-meta">
            <div>
              <dt>Lookback</dt>
              <dd>{model.plan.lookback} days</dd>
            </div>
            <div>
              <dt>Observation boundary</dt>
              <dd>{model.plan.observed_through}</dd>
            </div>
            <div>
              <dt>Regularization</dt>
              <dd>{model.regularization}</dd>
            </div>
          </dl>
          <p className="riq-analytics-muted riq-churn-version">Version: {model.model_id}</p>
        </Card>
      </div>
    </>
  )
}
function Predictions({
  dataset,
  model,
  cutoff,
  refresh,
}: {
  dataset: Dataset
  model: ValueModel
  cutoff: string
  refresh: () => void
}) {
  const cursor = useCursor()
  const page = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      'value',
      dataset.slug,
      dataset.id,
      model.model_id,
      cutoff,
      cursor.cursor,
    ],
    queryFn: ({ signal }) =>
      fetchPredictions(API_BASE, dataset, model, cutoff, cursor.cursor, signal),
  })
  return (
    <Card className="riq-live-card">
      <div className="riq-live-toolbar">
        <div>
          <h2>Customer forecast queue</h2>
          <p className="riq-analytics-muted">
            Ordered by customer key, not value rank. Current page only; no cohort-wide total.
          </p>
        </div>
        <Button variant="outline" disabled={page.isFetching} onClick={() => void page.refetch()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh predictions
        </Button>
      </div>
      {page.isFetching ? (
        <LoadingState label="Scoring customer page" />
      ) : page.isError ? (
        page.error instanceof ApiError && page.error.status === 409 ? (
          <Notice tone="warning" title="Active model changed">
            <Button onClick={refresh}>Reload model</Button>
          </Notice>
        ) : page.error instanceof ApiError && page.error.status === 422 ? (
          <Notice tone="warning" title="Cutoff unavailable">
            Use a supported UTC cutoff and verify that amounts are within the model numeric domain.
          </Notice>
        ) : (
          <DataError error={page.error} retry={() => void page.refetch()} />
        )
      ) : (
        page.data && (
          <>
            <dl className="riq-live-meta">
              <div>
                <dt>Cutoff (exclusive)</dt>
                <dd>{cutoff}</dd>
              </div>
              <div>
                <dt>Customers on page</dt>
                <dd>{page.data.items.length}</dd>
              </div>
              <div>
                <dt>Expected gross on page</dt>
                <dd>
                  {money(
                    page.data.items.reduce((sum, p) => sum + p.expected_gross, 0),
                    dataset.currency,
                  )}
                </dd>
              </div>
            </dl>
            {page.data.items.length ? (
              <LiveTable
                title="Customer spending forecasts"
                headers={[
                  'Customer',
                  'Expected gross',
                  'Historical run rate',
                  'Recency',
                  'Frequency',
                  'Net revenue',
                ]}
              >
                {page.data.items.map((p) => (
                  <tr key={p.customer_id}>
                    <th scope="row">#{p.customer_id}</th>
                    <td>
                      <strong>{money(p.expected_gross, dataset.currency)}</strong>
                    </td>
                    <td>{money(p.historical_rate, dataset.currency)}</td>
                    <td>{p.rfm.recency_days} d</td>
                    <td>{p.rfm.frequency}</td>
                    <td>{formatMoney(p.rfm.monetary, dataset.currency)}</td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No eligible customers"
                description="No identified line-backed sales were found in this feature window."
              />
            )}
            <p className="riq-analytics-muted">
              Forecasts are approximate currency amounts. Historical net revenue is exact accounting
              data, not the forecast target.
            </p>
            <PageControls cursor={cursor} next={page.data.next_cursor} busy={page.isFetching} />
          </>
        )
      )}
    </Card>
  )
}
function ModelWorkspace({ dataset }: { dataset: Dataset }) {
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'value-model', dataset.slug, dataset.id],
    queryFn: ({ signal }) => fetchModel(API_BASE, dataset, signal),
  })
  return (
    <section className="riq-live-results" aria-label="Value model workspace">
      <Card className="riq-live-card">
        <div className="riq-live-toolbar">
          <div>
            <h2>Active model</h2>
            <p className="riq-analytics-muted">
              Dataset-specific regularized ridge regression · offline training
            </p>
          </div>
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={16} aria-hidden="true" /> Refresh model
          </Button>
        </div>
        {query.isFetching ? (
          <LoadingState label="Loading model" />
        ) : query.isError ? (
          query.error instanceof ApiError && query.error.status === 503 ? (
            <div role="alert">
              <Notice tone="error" title="Model unavailable">
                <p>Check the database and active model registry.</p>
                <Button variant="outline" onClick={() => void query.refetch()}>
                  Retry
                </Button>
              </Notice>
            </div>
          ) : (
            <DataError error={query.error} retry={() => void query.refetch()} />
          )
        ) : query.data ? (
          <StatusBadge tone="success">Active version available</StatusBadge>
        ) : (
          <EmptyState
            title="No active model"
            description="Train and activate a model for this dataset using the local Phase 5 CLI. No predictions are fabricated."
          />
        )}
      </Card>
      {!query.isFetching && !query.isError && query.data && (
        <ModelResults
          key={query.data.model_id}
          dataset={dataset}
          model={query.data}
          refresh={() => void query.refetch()}
        />
      )}
    </section>
  )
}
function ModelResults({
  dataset,
  model,
  refresh,
}: {
  dataset: Dataset
  model: ValueModel
  refresh: () => void
}) {
  const [draft, setDraft] = useState(model.plan.observed_through)
  const [cutoff, setCutoff] = useState('')
  const [error, setError] = useState<string | null>(null)
  const apply = (e: FormEvent) => {
    e.preventDefault()
    const issue = validateCutoff(draft, model.plan.observed_through)
    setError(issue)
    if (!issue) setCutoff(draft)
  }
  return (
    <>
      <Assessment model={model} />
      <Card className="riq-live-card">
        <div className="riq-live-heading">
          <div className="icon-tile">
            <CalendarDays size={20} aria-hidden="true" />
          </div>
          <div>
            <h2>Generate predictions</h2>
            <p className="riq-analytics-muted">
              Choose a UTC cutoff. Features use the preceding {model.plan.lookback} days; outcome
              window spans the next {model.plan.horizon} days.
            </p>
          </div>
        </div>
        <form className="riq-live-form" noValidate onSubmit={apply}>
          <InputField
            label="Prediction cutoff (UTC)"
            type="date"
            value={draft}
            min={model.plan.observed_through}
            max="2101-01-01"
            onChange={(e) => setDraft(e.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <div className="riq-live-actions">
            <Button type="submit">Forecast customers</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCutoff('')
                setError(null)
              }}
            >
              Clear results
            </Button>
          </div>
        </form>
      </Card>
      {cutoff && (
        <Predictions
          key={cutoff}
          dataset={dataset}
          model={model}
          cutoff={cutoff}
          refresh={refresh}
        />
      )}
    </>
  )
}
export default function Value() {
  const [dataset, setDataset] = useState<Dataset | null>(null)
  return (
    <div className="riq-analytics-page riq-live-results riq-churn-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Customer value</h1>
          <p className="riq-analytics-muted">
            Forecast fixed-horizon customer spending and evaluate model quality.
          </p>
        </div>
      </header>
      <DatasetPicker selected={dataset} onSelect={setDataset} compact />
      {dataset && <ModelWorkspace key={dataset.id + ':' + dataset.slug} dataset={dataset} />}
    </div>
  )
}
