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
import { fetchModel, fetchPredictions, validateCutoff, type ChurnModel } from '@/lib/churn-client'
import '../analytics.css'
import '../live-data.css'
import '../churn.css'

const percent = (n: number) => (n * 100).toFixed(1) + '%'
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2)
function Assessment({ model }: { model: ChurnModel }) {
  const test = model.test
  return (
    <>
      <Notice
        tone={model.plan.data_kind === 'synthetic' ? 'warning' : 'neutral'}
        title={
          model.plan.data_kind === 'synthetic'
            ? 'Synthetic demonstration — not real customer evidence'
            : 'Observed-data model — validation is historical'
        }
      >
        <p>
          Predicts no identified purchase in the next {model.plan.horizon} days, not permanent
          churn. Estimates are not independently calibrated.
        </p>
      </Notice>
      <div className="riq-metrics-grid riq-churn-metrics">
        <MetricCard
          label="Test ROC AUC"
          value={test.auc.toFixed(3)}
          description="Discrimination · chance = 0.500"
          icon={ChartNoAxesCombined}
        />
        <MetricCard
          label="Test average precision"
          value={test.average_precision.toFixed(3)}
          description={`PR baseline: ${(test.positives / test.n).toFixed(3)} · higher is better`}
          icon={Target}
        />
        <MetricCard
          label="Test Brier score"
          value={test.brier.toFixed(3)}
          description={`Prevalence baseline: ${test.baseline_brier.toFixed(3)} · lower is better`}
          icon={Gauge}
        />
        <MetricCard
          label="Held-out test customers"
          value={String(test.n)}
          description={`${test.positives} inactive · ${test.n - test.positives} returned`}
          icon={BrainCircuit}
        />
      </div>
      <div className="riq-live-breakdowns">
        <Card className="riq-live-card">
          <h2>Temporal evaluation</h2>
          <p className="riq-analytics-muted">
            Disjoint feature and label windows. Only training fits coefficients; validation selects
            the threshold.
          </p>
          <LiveTable
            title="Historical splits"
            headers={['Split', 'UTC cutoff', 'Customers', 'ROC AUC']}
          >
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
              <td>{model.validation.auc.toFixed(3)}</td>
            </tr>
            <tr>
              <th scope="row">Test</th>
              <td>{model.plan.test}</td>
              <td>{test.n}</td>
              <td>{test.auc.toFixed(3)}</td>
            </tr>
          </LiveTable>
          <dl className="riq-live-meta">
            <div>
              <dt>Feature lookback</dt>
              <dd>{model.plan.lookback} days</dd>
            </div>
            <div>
              <dt>Observation boundary</dt>
              <dd>{model.plan.observed_through}</dd>
            </div>
            <div>
              <dt>Train inactivity rate</dt>
              <dd>{percent(model.prevalence)}</dd>
            </div>
          </dl>
        </Card>
        <Card className="riq-live-card">
          <h2>Test confusion matrix</h2>
          <p className="riq-analytics-muted">
            Actual outcome versus model flag, at the selected threshold.
          </p>
          <div className="riq-churn-matrix">
            <div>
              <span>Inactive · flagged</span>
              <strong>{test.tp}</strong>
            </div>
            <div>
              <span>Returned · flagged</span>
              <strong>{test.fp}</strong>
            </div>
            <div>
              <span>Inactive · not flagged</span>
              <strong>{test.fn}</strong>
            </div>
            <div>
              <span>Returned · not flagged</span>
              <strong>{test.tn}</strong>
            </div>
          </div>
          <dl className="riq-live-meta">
            <div>
              <dt>Threshold</dt>
              <dd>{percent(model.threshold)}</dd>
            </div>
            <div>
              <dt>Precision</dt>
              <dd>{percent(test.tp + test.fp ? test.tp / (test.tp + test.fp) : 0)}</dd>
            </div>
            <div>
              <dt>Recall</dt>
              <dd>{percent(test.tp / test.positives)}</dd>
            </div>
            <div>
              <dt>F1</dt>
              <dd>{test.f1.toFixed(3)}</dd>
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
  model: ChurnModel
  cutoff: string
  refresh: () => void
}) {
  const cursor = useCursor()
  const page = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      'churn',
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
          <h2>Customer prediction queue</h2>
          <p className="riq-analytics-muted">
            Ordered by customer key, not risk rank. Current page only; no cohort-wide total.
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
            Use a UTC cutoff supported by observed transaction dates.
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
                <dt>Flagged on page</dt>
                <dd>{page.data.items.filter((p) => p.flagged).length}</dd>
              </div>
            </dl>
            {page.data.items.length ? (
              <LiveTable
                title="Customer inactivity estimates"
                headers={[
                  'Customer',
                  'Estimated inactivity',
                  'Flag',
                  'Recency',
                  'Frequency',
                  'Net revenue',
                  'Log-odds contributions: R / F / M',
                ]}
              >
                {page.data.items.map((p) => (
                  <tr key={p.customer_id}>
                    <th scope="row">#{p.customer_id}</th>
                    <td>
                      <div className="riq-churn-risk">
                        <strong>{percent(p.probability)}</strong>
                        <progress
                          aria-label={`Estimated inactivity for customer ${p.customer_id}`}
                          max={1}
                          value={p.probability}
                        />
                      </div>
                    </td>
                    <td>
                      <StatusBadge tone={p.flagged ? 'warning' : 'neutral'}>
                        {p.flagged ? 'Flagged' : 'Below threshold'}
                      </StatusBadge>
                    </td>
                    <td>{p.rfm.recency_days} d</td>
                    <td>{p.rfm.frequency}</td>
                    <td>{formatMoney(p.rfm.monetary, dataset.currency)}</td>
                    <td>{p.contributions.map(signed).join(' / ')}</td>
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
              Positive contributions increase predicted log-odds; negative contributions reduce
              them. These are model terms, not causal explanations.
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
    queryKey: ['data', API_BASE, 'churn-model', dataset.slug, dataset.id],
    queryFn: ({ signal }) => fetchModel(API_BASE, dataset, signal),
  })
  return (
    <section className="riq-live-results" aria-label="Churn model workspace">
      <Card className="riq-live-card">
        <div className="riq-live-toolbar">
          <div>
            <h2>Active model</h2>
            <p className="riq-analytics-muted">
              Dataset-specific L2 logistic regression · offline training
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
            description="Train and activate a model for this dataset using the local Phase 4 CLI. No predictions are fabricated."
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
  model: ChurnModel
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
            <Button type="submit">Score customers</Button>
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
export default function Churn() {
  const [dataset, setDataset] = useState<Dataset | null>(null)
  return (
    <div className="riq-analytics-page riq-live-results riq-churn-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Churn intelligence</h1>
          <p className="riq-analytics-muted">
            Evaluate model quality and identify customer inactivity risk.
          </p>
        </div>
      </header>
      <DatasetPicker selected={dataset} onSelect={setDataset} compact />
      {dataset && <ModelWorkspace key={dataset.id + ':' + dataset.slug} dataset={dataset} />}
    </div>
  )
}
