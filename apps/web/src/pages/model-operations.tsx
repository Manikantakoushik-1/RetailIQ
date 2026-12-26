import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, BrainCircuit, CalendarDays, RefreshCw, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MetricCard } from '@/components/analytics/metric-card'
import {
  DataError,
  DatasetPicker,
  LiveTable,
  dataQueryOptions,
} from '@/components/data/data-controls'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Notice, EmptyState, LoadingState, StatusBadge } from '@/components/ui/feedback'
import { InputField, SelectField } from '@/components/ui/forms'
import { type Dataset } from '@/lib/data-client'
import { ApiError } from '@/lib/api'
import {
  compareMetric,
  comparisonRows,
  featureLabels,
  fetchInventory,
  fetchShift,
  followingDay,
  modelKinds,
  names,
  validateShiftCutoff,
  type Inventory,
  type ModelKind,
  type SupervisedKind,
} from '@/lib/monitoring-client'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'
import '../model-operations.css'

const fmt = (value: number) =>
  value.toLocaleString('en-GB', { maximumFractionDigits: 3, minimumFractionDigits: 3 })
const paths = { churn: '/churn', value: '/value', recommendations: '/recommendations' }

function ModelCard({
  kind,
  inventory,
  dataset,
}: {
  kind: ModelKind
  inventory: Inventory
  dataset: Dataset
}) {
  const entry = inventory[kind]
  const model = entry.model
  return (
    <Card className="riq-live-card riq-model-card">
      <div className="riq-live-toolbar">
        <h2>{names[kind]}</h2>
        <StatusBadge
          tone={
            entry.state === 'active'
              ? 'success'
              : entry.state === 'unavailable'
                ? 'error'
                : 'neutral'
          }
        >
          {entry.state === 'active'
            ? 'Verified artifact'
            : entry.state === 'unavailable'
              ? 'Artifact unavailable'
              : 'No active model'}
        </StatusBadge>
      </div>
      {model ? (
        <>
          <p className="riq-analytics-muted">
            {model.plan.data_kind === 'synthetic'
              ? 'Synthetic demonstration'
              : 'Observed historical data'}{' '}
            ·{' '}
            {kind === 'recommendations'
              ? 'Item affinity'
              : kind === 'churn'
                ? 'Logistic regression'
                : 'Ridge regression'}
          </p>
          <dl className="riq-model-facts">
            <div>
              <dt>Version (SHA-256)</dt>
              <dd className="riq-model-hash">{model.model_id}</dd>
            </div>
            <div>
              <dt>Observed through (exclusive)</dt>
              <dd>{model.plan.observed_through}</dd>
            </div>
            <div>
              <dt>Held-out evaluation</dt>
              <dd>{'n' in model.test ? model.test.n : model.test.customers} customers</dd>
            </div>
            <div>
              <dt>Historical boundary</dt>
              <dd>
                {inventory.latest_event_day &&
                followingDay(inventory.latest_event_day) >= model.plan.observed_through
                  ? 'Latest event reaches boundary'
                  : 'Boundary not reached'}
              </dd>
            </div>
          </dl>
          <LiveTable
            title={names[kind] + ' baseline comparison'}
            headers={['Test metric', 'Model', 'Reference', 'Comparison']}
          >
            {comparisonRows(inventory, kind).map((metric) => {
              const comparison = compareMetric(metric)
              return (
                <tr key={metric.label + metric.baselineLabel}>
                  <th scope="row">
                    {metric.label}
                    <small className="riq-model-detail">
                      {metric.lowerIsBetter ? 'Lower is better' : 'Higher is better'}
                      {kind === 'value' ? ' · ' + dataset.currency : ''}
                    </small>
                  </th>
                  <td>{fmt(metric.actual)}</td>
                  <td>
                    {fmt(metric.baseline)}
                    <small className="riq-model-detail">{metric.baselineLabel}</small>
                  </td>
                  <td>
                    <StatusBadge
                      tone={
                        comparison.outcome === 'Better'
                          ? 'success'
                          : comparison.outcome === 'Worse'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {comparison.outcome}
                    </StatusBadge>
                  </td>
                </tr>
              )
            })}
          </LiveTable>
          <p className="riq-analytics-muted">
            Offline test results, not live quality or business impact.
          </p>
          <Link className="button button-outline" to={paths[kind]}>
            Open {names[kind].toLowerCase()}
          </Link>
        </>
      ) : (
        <EmptyState
          title={
            entry.state === 'unavailable'
              ? 'Artifact inspection failed'
              : 'Not activated for this dataset'
          }
          description={
            entry.state === 'unavailable'
              ? 'The active artifact is unreadable or does not match the dataset. Review the private registry.'
              : 'Train and activate a compatible model through the offline workflow.'
          }
        />
      )}
    </Card>
  )
}

function ShiftPanel({
  inventory,
  dataset,
  onReload,
}: {
  inventory: Inventory
  dataset: Dataset
  onReload: () => void
}) {
  const available = (['churn', 'value'] as const).filter((kind) => inventory[kind].model !== null)
  const [kind, setKind] = useState<SupervisedKind>(available[0] ?? 'churn')
  const model = inventory[kind].model
  const [cutoff, setCutoff] = useState(
    inventory.latest_event_day ? followingDay(inventory.latest_event_day) : '',
  )
  const [applied, setApplied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      'feature-shift',
      dataset.id,
      dataset.slug,
      kind,
      model?.model_id,
      applied,
    ],
    enabled: Boolean(applied && model),
    queryFn: ({ signal }) => fetchShift(API_BASE, dataset, kind, model!, applied!, signal),
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!model) return
    const problem = validateShiftCutoff(
      cutoff,
      model.plan.observed_through,
      inventory.latest_event_day,
    )
    setError(problem)
    setApplied(problem ? null : cutoff)
    if (!problem && cutoff === applied) void query.refetch()
  }
  return (
    <Card className="riq-live-card">
      <div className="riq-live-toolbar">
        <div>
          <h2>Historical feature mean shift</h2>
          <p className="riq-analytics-muted">
            Compare the eligible scoring cohort with the active model's training reference.
          </p>
        </div>
        <StatusBadge>On demand</StatusBadge>
      </div>
      <Notice title="What this measures">
        Signed difference in training-scale units, not a distribution drift test, online accuracy or
        automated retraining trigger. The latest event is a coverage sanity check, not proof of
        complete ingestion.
      </Notice>
      {model ? (
        <>
          <form className="riq-model-filter" noValidate onSubmit={submit}>
            <SelectField
              label="Diagnostic model"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as SupervisedKind)
                setApplied(null)
                setError(null)
              }}
            >
              {available.map((name) => (
                <option key={name} value={name}>
                  {names[name]}
                </option>
              ))}
            </SelectField>
            <InputField
              label="Diagnostic cutoff (UTC)"
              type="date"
              value={cutoff}
              required
              onChange={(e) => {
                setCutoff(e.target.value)
                setApplied(null)
                setError(null)
              }}
              hint={
                'On or after ' +
                model.plan.observed_through +
                ' · ' +
                model.plan.lookback +
                '-day lookback'
              }
            />
            <Button type="submit" disabled={query.isFetching}>
              Compare features
            </Button>
          </form>
          {error && (
            <p role="alert" className="riq-error">
              {error}
            </p>
          )}
          {applied &&
            (query.isFetching ? (
              <LoadingState label="Calculating aggregate feature shift" />
            ) : query.isError ? (
              query.error instanceof ApiError && query.error.status === 409 ? (
                <Notice tone="warning" title="Active model changed">
                  <Button variant="outline" onClick={onReload}>
                    Reload inventory
                  </Button>
                </Notice>
              ) : (
                <DataError error={query.error} retry={() => void query.refetch()} />
              )
            ) : query.data ? (
              query.data.status !== 'ready' ? (
                <Notice
                  tone="warning"
                  title={
                    query.data.status === 'insufficient_cohort'
                      ? 'Insufficient eligible customers'
                      : 'Cohort exceeds diagnostic budget'
                  }
                >
                  {query.data.status === 'insufficient_cohort'
                    ? 'At least 20 eligible customers are required; no shift is reported.'
                    : 'More than 20,000 customers; no silent sampling or partial results.'}
                </Notice>
              ) : (
                <>
                  <p>
                    {query.data.cohortSize.toLocaleString('en-GB')} eligible customers ·{' '}
                    {query.data.start} to {query.data.cutoff} (exclusive)
                  </p>
                  <LiveTable
                    title="Feature mean shift"
                    headers={[
                      'Transformed feature',
                      'Training mean',
                      'Cohort mean',
                      'Training scale',
                      'Standardized shift',
                    ]}
                  >
                    {query.data.features.map((f) => (
                      <tr key={f.feature}>
                        <th scope="row">{featureLabels[f.feature]}</th>
                        <td>{fmt(f.trainingMean)}</td>
                        <td>{fmt(f.mean)}</td>
                        <td>{fmt(f.scale)}</td>
                        <td>
                          {f.shift > 0 ? '+' : ''}
                          {fmt(f.shift)}
                        </td>
                      </tr>
                    ))}
                  </LiveTable>
                </>
              )
            ) : null)}
        </>
      ) : (
        <EmptyState
          title="No diagnostic model"
          description="Activate churn or value to compare training and historical cohort features. Recommendation artifacts do not store compatible reference features."
        />
      )}
    </Card>
  )
}

function Operations({ dataset }: { dataset: Dataset }) {
  const result = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'model-inventory', dataset.id, dataset.slug, dataset.currency],
    queryFn: ({ signal }) => fetchInventory(API_BASE, dataset, signal),
  })
  const reload = () => void result.refetch()
  const inventory = result.data
  return (
    <section className="riq-live-results" aria-label="Model monitoring results">
      <div className="riq-live-toolbar">
        <div>
          <h2>{dataset.name}</h2>
          <p className="riq-analytics-muted">
            Model inventory · {dataset.currency} · dataset scoped
          </p>
        </div>
        <Button variant="outline" disabled={result.isFetching} onClick={reload}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh inventory
        </Button>
      </div>
      {result.isFetching ? (
        <LoadingState label="Inspecting model artifacts" />
      ) : result.isError ? (
        <DataError error={result.error} retry={reload} />
      ) : (
        inventory && (
          <>
            <div className="riq-metrics-grid riq-model-metrics">
              <MetricCard
                label="Verified artifacts"
                value={
                  String(modelKinds.filter((kind) => inventory[kind].state === 'active').length) +
                  ' / 3'
                }
                description="Active registry files"
                icon={ShieldCheck}
              />
              <MetricCard
                label="Unavailable artifacts"
                value={String(
                  modelKinds.filter((kind) => inventory[kind].state === 'unavailable').length,
                )}
                description="Integrity or identity failure"
                icon={Activity}
              />
              <MetricCard
                label="Not activated"
                value={String(
                  modelKinds.filter((kind) => inventory[kind].state === 'not_active').length,
                )}
                description="No active artifact"
                icon={BrainCircuit}
              />
              <MetricCard
                label="Latest event (UTC)"
                value={inventory.latest_event_day ?? '—'}
                description="Recorded transaction day"
                icon={CalendarDays}
              />
            </div>
            <div className="riq-model-grid">
              {modelKinds.map((kind) => (
                <ModelCard key={kind} kind={kind} inventory={inventory} dataset={dataset} />
              ))}
            </div>
            <ShiftPanel inventory={inventory} dataset={dataset} onReload={reload} />
          </>
        )
      )}
    </section>
  )
}

export default function ModelOperations() {
  const [dataset, setDataset] = useState<Dataset | null>(null)
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Model operations</h1>
          <p className="riq-analytics-muted">
            Inspect model versions, historical evaluation and feature diagnostics.
          </p>
        </div>
        <StatusBadge>Read-only</StatusBadge>
      </header>
      <DatasetPicker selected={dataset} onSelect={setDataset} />
      {dataset ? (
        <Operations key={dataset.id + ':' + dataset.slug} dataset={dataset} />
      ) : (
        <EmptyState
          title="Choose a dataset"
          description="Inspect only the models activated for an imported dataset."
        />
      )}
    </div>
  )
}
