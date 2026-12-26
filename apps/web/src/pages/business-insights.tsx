import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  Banknote,
  BrainCircuit,
  ChartNoAxesCombined,
  Lightbulb,
  Package,
  Receipt,
  RefreshCw,
  Users,
} from 'lucide-react'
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
import { EmptyState, LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import { InputField } from '@/components/ui/forms'
import { formatMoney, type Dataset, type Window } from '@/lib/data-client'
import {
  fetchInsights,
  percent,
  previousStart,
  validateInsightsWindow,
  type InsightCode,
  type Insights,
} from '@/lib/business-insights-client'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'
import '../business-insights.css'

const initialWindow: Window = { start: '', end: '', country: '', granularity: 'day' }
const countText = (value: number) => value.toLocaleString('en-GB')

const comparisonMessages = {
  comparable: 'Equal-length, adjacent windows with recorded activity in both.',
  outside_observed_range:
    'Comparison suppressed: the two windows extend beyond recorded dataset boundaries.',
  missing_activity:
    'Comparison suppressed: at least one window has no matching transaction activity.',
  nonpositive_baseline: 'Comparison suppressed: previous net revenue is zero or negative.',
}

const modelStates = {
  ready: 'Verified model inference',
  country_filtered: 'Country-filtered report',
  not_active: 'No active churn model',
  unavailable: 'Artifact inspection failed',
  cutoff_not_supported: 'Model cutoff not supported',
  insufficient_cohort: 'Cohort too small',
  cohort_limit_exceeded: 'Cohort exceeds scoring budget',
}

const modelExplanations = {
  ready: '',
  country_filtered:
    'The model is trained on the entire dataset, not this country. Remove the country filter to evaluate dataset-wide risk.',
  not_active:
    'Historical business metrics remain available. Activate a churn model for this dataset to unlock the model-backed signal.',
  unavailable:
    'Model evidence is unavailable. Historical metrics remain usable; inspect Model operations.',
  cutoff_not_supported:
    'Use a cutoff on or after the model observation boundary, within recorded transaction coverage.',
  insufficient_cohort: 'At least 20 eligible customers are required. No model risk rate is shown.',
  cohort_limit_exceeded:
    'More than 20,000 eligible customers. No silent sampling or partial risk score is used.',
}

function actionFor(code: InsightCode, report: Insights) {
  switch (code) {
    case 'review_returns':
      return {
        title: 'Investigate return exposure',
        category: 'Operational review',
        evidence:
          report.return_ratio === null
            ? 'Returns recorded with no gross sales in this window.'
            : `${percent(report.return_ratio)} return amount relative to gross sales.`,
        action:
          'Inspect product and country return breakdowns. Separate quality, fulfillment and timing explanations before changing policy.',
        rule: 'Return amount ≥ 10% of gross sales, or returns with zero gross sales.',
        path: '/products',
        link: 'Open products',
        icon: Receipt,
      }
    case 'revenue_decline':
      return {
        title: 'Investigate revenue decline',
        category: 'Operational review',
        evidence: `${percent(report.net_change_ratio, true)} net revenue change vs. the preceding window.`,
        action:
          'Compare sale orders, gross sales and returns. Check promotion timing and data completeness before attributing a cause.',
        rule: 'Comparable net revenue decreased by at least 10%.',
        path: '/analytics',
        link: 'Open analytics',
        icon: ChartNoAxesCombined,
      }
    case 'review_model_risk':
      return {
        title: 'Review customers flagged by the model',
        category: 'Model-backed review',
        evidence: `${countText(report.churn.evidence!.flagged)} of ${countText(report.churn.cohort_size!)} scored customers crossed the model threshold.`,
        action:
          'Inspect model quality and customer explanations before designing a retention campaign. A flagged customer is not confirmed churn.',
        rule: 'At least 25% of the eligible scored cohort is flagged at the trained threshold.',
        path: '/churn',
        link: 'Open churn intelligence',
        icon: BrainCircuit,
      }
    case 'review_repeat_purchase':
      return {
        title: 'Explore repeat-purchase opportunities',
        category: 'Customer review',
        evidence: `${percent(report.repeat_ratio)} of identified sale customers purchased at least twice in the selected window.`,
        action:
          'Inspect customer segments and purchasing frequency. Consider a small retention experiment, without assuming incremental lift.',
        rule: 'At least 20 identified customers; fewer than 25% made two or more sale orders.',
        path: '/campaigns',
        link: 'Open campaigns',
        icon: Users,
      }
    case 'review_product_concentration':
      return {
        title: 'Review product concentration',
        category: 'Merchandising review',
        evidence: `${percent(report.leading_product!.gross_share)} of gross sales came from the leading net-revenue product.`,
        action:
          'Review availability and category mix for the leading product. Check demand concentration before changing assortment.',
        rule: 'At least 20 sale orders; leading net-revenue product contributes 50% or more of gross sales.',
        path: '/products',
        link: 'Open products',
        icon: Package,
      }
    case 'revenue_growth':
      return {
        title: 'Explore the drivers of revenue growth',
        category: 'Opportunity',
        evidence: `${percent(report.net_change_ratio, true)} net revenue change vs. the preceding window.`,
        action:
          'Inspect product mix and order volumes to identify the contribution of different factors. Growth is not proof of campaign impact.',
        rule: 'Comparable net revenue increased by at least 10%.',
        path: '/analytics',
        link: 'Open analytics',
        icon: ChartNoAxesCombined,
      }
  }
}

function ModelEvidence({ report }: { report: Insights }) {
  const { state, cohort_size, evidence } = report.churn
  return (
    <Card className="riq-live-card riq-insight-model">
      <div className="riq-live-heading">
        <span className="icon-tile">
          <BrainCircuit size={22} aria-hidden="true" />
        </span>
        <div>
          <h2>Churn model evidence</h2>
          <p className="riq-analytics-muted">Aggregate inference at the exclusive end date.</p>
        </div>
        <StatusBadge tone={evidence ? 'success' : 'neutral'}>{modelStates[state]}</StatusBadge>
      </div>
      {evidence ? (
        <>
          <div className="riq-insight-risk">
            <div className="riq-live-primary">
              <strong>{percent(evidence.flagged_share)}</strong>
              <span>
                {countText(evidence.flagged)} of {countText(cohort_size!)} eligible customers
                flagged
              </span>
            </div>
            <div className="riq-insight-track" aria-hidden="true">
              <span style={{ width: `${Number(evidence.flagged_share) * 100}%` }} />
            </div>
          </div>
          <dl className="riq-live-meta">
            <div>
              <dt>Training data</dt>
              <dd>
                {evidence.data_kind === 'synthetic'
                  ? 'Synthetic demonstration'
                  : 'Observed transactions'}
              </dd>
            </div>
            <div>
              <dt>Score cutoff</dt>
              <dd>{evidence.as_of}</dd>
            </div>
            <div>
              <dt>Feature window starts</dt>
              <dd>{evidence.lookback_start}</dd>
            </div>
            <div>
              <dt>Flagging threshold</dt>
              <dd>{(evidence.threshold * 100).toFixed(1)}%</dd>
            </div>
            <div>
              <dt>Prediction horizon</dt>
              <dd>{evidence.horizon} days</dd>
            </div>
            <div>
              <dt>Training observed through</dt>
              <dd>{evidence.observed_through}</dd>
            </div>
          </dl>
          <p className="riq-analytics-muted riq-insight-version">
            Model version: <code>{evidence.model_id}</code>
          </p>
          <Notice title="Prediction, not observed churn">
            The trained model uses its own dataset-wide lookback, independent of the report start.
            Scores are not realized inactivity, causal effects or campaign lift.
          </Notice>
        </>
      ) : (
        <Notice title="No model-backed score">{modelExplanations[state]}</Notice>
      )}
      <div>
        <Link className="button button-outline" to="/model-operations">
          Inspect model operations <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </Card>
  )
}

function Report({ selected, window }: { selected: Dataset; window: Window }) {
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      'business-insights',
      selected.id,
      selected.slug,
      selected.currency,
      window,
    ],
    queryFn: ({ signal }) => fetchInsights(API_BASE, selected, window, signal),
  })
  const report = query.data
  const money = (value: string) => formatMoney(value, selected.currency)
  return (
    <section className="riq-live-results" aria-label="Business insights report">
      <div className="riq-live-toolbar">
        <div>
          <h2>Decision brief</h2>
          <p className="riq-analytics-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'}
          </p>
        </div>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh brief
        </Button>
      </div>
      {query.isFetching ? (
        <LoadingState label="Building business insights" />
      ) : query.isError ? (
        <DataError error={query.error} retry={() => void query.refetch()} />
      ) : (
        report && (
          <>
            <div className="riq-metric-grid">
              <MetricCard
                label="Net revenue"
                value={money(report.current.net_revenue)}
                description={
                  report.comparison === 'comparable'
                    ? `${percent(report.net_change_ratio, true)} vs previous window`
                    : 'Previous comparison unavailable'
                }
                icon={Banknote}
              />
              <MetricCard
                label="Gross sales"
                value={money(report.current.gross_sales)}
                description={`${countText(report.current.sale_orders)} sale orders`}
                icon={ChartNoAxesCombined}
              />
              <MetricCard
                label="Return exposure"
                value={percent(report.return_ratio)}
                description={`${money(report.current.return_amount)} return amount; not matched-sale return rate`}
                icon={Receipt}
              />
              <MetricCard
                label="Repeat purchase"
                value={percent(report.repeat_ratio)}
                description={`${countText(report.repeat_customers)} of ${countText(report.identified_customers)} identified sale customers`}
                icon={Users}
              />
            </div>
            <Card className="riq-live-card">
              <div className="riq-live-toolbar">
                <div>
                  <h2>Recommended investigations</h2>
                  <p className="riq-analytics-muted">
                    Versioned heuristic rules and verified model evidence. Review, rather than
                    automatically execute, these actions.
                  </p>
                </div>
                <StatusBadge>{report.signals.length} triggered</StatusBadge>
              </div>
              {report.signals.length ? (
                <div className="riq-insight-grid">
                  {report.signals.map((code) => {
                    const item = actionFor(code, report)
                    const Icon = item.icon
                    return (
                      <article className="riq-insight-action" key={code}>
                        <div className="riq-insight-action-header">
                          <span className="icon-tile">
                            <Icon size={20} aria-hidden="true" />
                          </span>
                          <StatusBadge tone={code === 'revenue_growth' ? 'success' : 'warning'}>
                            {item.category}
                          </StatusBadge>
                        </div>
                        <h3>{item.title}</h3>
                        <p className="riq-insight-evidence">{item.evidence}</p>
                        <p>{item.action}</p>
                        <p className="riq-analytics-muted">Rule: {item.rule}</p>
                        <Link className="button button-outline" to={item.path}>
                          {item.link} <ArrowRight size={15} aria-hidden="true" />
                        </Link>
                      </article>
                    )
                  })}
                </div>
              ) : (
                <EmptyState
                  title={
                    report.current.transactions
                      ? 'No rules triggered'
                      : 'No matching transaction activity'
                  }
                  description="This does not establish that the business is healthy or that the data is complete. Review the evidence and choose another window if needed."
                />
              )}
            </Card>
            <div className="riq-insight-grid riq-insight-evidence-grid">
              <Card className="riq-live-card">
                <div>
                  <h2>Revenue evidence</h2>
                  <p className="riq-analytics-muted">
                    Current and preceding equal-length windows, UTC.
                  </p>
                </div>
                <Notice
                  title={
                    report.comparison === 'comparable'
                      ? 'Comparison available'
                      : 'Comparison unavailable'
                  }
                >
                  {comparisonMessages[report.comparison]} Recorded boundaries do not prove complete
                  ingestion.
                </Notice>
                <LiveTable title="Revenue evidence" headers={['Metric', 'Current', 'Previous']}>
                  <tr>
                    <th scope="row">Window start</th>
                    <td>{window.start}</td>
                    <td>{report.previous_start}</td>
                  </tr>
                  <tr>
                    <th scope="row">End (exclusive)</th>
                    <td>{window.end}</td>
                    <td>{window.start}</td>
                  </tr>
                  <tr>
                    <th scope="row">Gross sales</th>
                    <td>{money(report.current.gross_sales)}</td>
                    <td>{money(report.previous.gross_sales)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Returns</th>
                    <td>{money(report.current.return_amount)}</td>
                    <td>{money(report.previous.return_amount)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Net revenue</th>
                    <td>{money(report.current.net_revenue)}</td>
                    <td>{money(report.previous.net_revenue)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Sale orders</th>
                    <td>{countText(report.current.sale_orders)}</td>
                    <td>{countText(report.previous.sale_orders)}</td>
                  </tr>
                </LiveTable>
                <p className="riq-analytics-muted">
                  Recorded dataset range: {report.first_event_day || 'No recorded events'}
                  {report.latest_event_day ? ` to ${report.latest_event_day}` : ''}.
                </p>
                {report.leading_product && (
                  <dl className="riq-live-meta">
                    <div>
                      <dt>Leading net-revenue product</dt>
                      <dd>{report.leading_product.name ?? report.leading_product.product_id}</dd>
                    </div>
                    <div>
                      <dt>Share of gross sales</dt>
                      <dd>{percent(report.leading_product.gross_share)}</dd>
                    </div>
                  </dl>
                )}
              </Card>
              <ModelEvidence report={report} />
            </div>
            <p className="riq-analytics-muted">
              Method: business-insights-v1. Rules are transparent thresholds, not statistical
              anomaly detection or guaranteed business outcomes. No external AI service is used.
            </p>
          </>
        )
      )}
    </section>
  )
}

export default function BusinessInsights() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  const [draft, setDraft] = useState<Window>(initialWindow)
  const [applied, setApplied] = useState<Window | null>(null)
  const [error, setError] = useState<string | null>(null)
  function update(change: Partial<Window>) {
    setDraft((old) => ({ ...old, ...change }))
    setApplied(null)
    setError(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateInsightsWindow(draft)
    setError(problem)
    if (!problem) setApplied({ ...draft })
  }
  const validDraft = !validateInsightsWindow(draft)
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Business insights</h1>
          <p className="riq-analytics-muted">
            Turn sales evidence and customer risk into explainable next steps.
          </p>
        </div>
        <StatusBadge>Evidence-based decision support</StatusBadge>
      </header>
      <DatasetPicker
        selected={selected}
        onSelect={(dataset) => {
          setSelected(dataset)
          setApplied(null)
          setError(null)
        }}
      />
      {selected ? (
        <>
          <Card className="riq-live-card">
            <div className="riq-live-heading">
              <span className="icon-tile">
                <Lightbulb size={22} aria-hidden="true" />
              </span>
              <div>
                <h2>Build a decision brief</h2>
                <p className="riq-analytics-muted">
                  Select a period. Compare with the preceding equal-length period and evaluate
                  applicable churn risk.
                </p>
              </div>
            </div>
            <form noValidate onSubmit={apply} className="riq-live-form">
              <div className="riq-analytics-filters">
                <InputField
                  label="Start date (UTC)"
                  type="date"
                  required
                  value={draft.start}
                  onChange={(e) => update({ start: e.target.value })}
                />
                <InputField
                  label="End date (exclusive)"
                  type="date"
                  required
                  value={draft.end}
                  onChange={(e) => update({ end: e.target.value })}
                />
                <InputField
                  label="Country (optional)"
                  placeholder="Exact country name"
                  maxLength={100}
                  value={draft.country}
                  onChange={(e) => update({ country: e.target.value })}
                />
              </div>
              <p className="riq-analytics-muted">
                {validDraft
                  ? `Comparison period: ${previousStart(draft)} to ${draft.start} (exclusive).`
                  : 'Up to 366 days, with an equal-length preceding window.'}{' '}
                Country-specific reports do not include model scores.
              </p>
              {error && (
                <p role="alert" className="riq-error">
                  {error}
                </p>
              )}
              <div className="riq-live-actions">
                <Button type="submit">Generate brief</Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDraft(initialWindow)
                    setApplied(null)
                    setError(null)
                  }}
                >
                  Clear filters
                </Button>
              </div>
            </form>
          </Card>
          {applied && <Report selected={selected} window={applied} />}
        </>
      ) : (
        <EmptyState
          title="Choose a dataset"
          description="Select imported transactions to generate a grounded business brief."
          action={
            <Link className="button button-outline" to="/imports">
              Data imports
            </Link>
          }
        />
      )}
    </div>
  )
}
