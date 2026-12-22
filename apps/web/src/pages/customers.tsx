import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Users, Wallet, ShoppingBag, Crown, RefreshCw, Filter, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MetricCard } from '@/components/analytics/metric-card'
import { InputField, SelectField } from '@/components/ui/forms'
import { EmptyState, LoadingState, StatusBadge } from '@/components/ui/feedback'
import {
  DatasetPicker,
  DataError,
  LiveTable,
  PageControls,
  dataQueryOptions,
  useCursor,
} from '@/components/data/data-controls'
import {
  CustomerProfileAction,
  SegmentLabel,
  ScoreCode,
} from '@/components/customers/customer-profile'
import { API_BASE } from '@/lib/status-query'
import { formatMoney, type Dataset } from '@/lib/data-client'
import {
  fetchSegmentSummary,
  fetchSegmentPage,
  segmentLabels,
  segments,
  validateCustomerWindow,
  type CustomerWindow,
  type Segment,
  type SegmentSummary,
} from '@/lib/customer-client'
import '../analytics.css'
import '../live-data.css'
import '../customers.css'

const initialWindow: CustomerWindow = { start: '', end: '', country: '' }
const number = (value: number) => value.toLocaleString('en-GB')

function SegmentDistribution({
  summary,
  currency,
  selected,
  onSelect,
}: {
  summary: SegmentSummary
  currency: string
  selected: Segment | ''
  onSelect: (value: Segment | '') => void
}) {
  return (
    <Card className="riq-live-card riq-segments">
      <div className="riq-live-toolbar">
        <div>
          <h2>Segment distribution</h2>
          <p className="riq-analytics-muted">
            Share of all eligible customers. Select a segment to filter the customer table.
          </p>
        </div>
        <Button variant="outline" disabled={!selected} onClick={() => onSelect('')}>
          All segments
        </Button>
      </div>
      <div className="riq-segment-head" aria-hidden="true">
        <span>Segment</span>
        <span>Customers</span>
        <span>Net revenue</span>
      </div>
      <div className="riq-segment-rows">
        {summary.segments.map((bucket) => {
          const share = summary.cohort_size
            ? (bucket.customer_count / summary.cohort_size) * 100
            : 0
          return (
            <button
              key={bucket.segment}
              type="button"
              className="riq-segment-row"
              aria-pressed={selected === bucket.segment}
              onClick={() => onSelect(selected === bucket.segment ? '' : bucket.segment)}
            >
              <SegmentLabel segment={bucket.segment} />
              <span className="riq-segment-measure">
                <span className="riq-segment-count">
                  {number(bucket.customer_count)} <small>({share.toFixed(1)}%)</small>
                </span>
                <span className="riq-segment-track" aria-hidden="true">
                  <span style={{ width: `${share}%` }} data-segment={bucket.segment} />
                </span>
              </span>
              <span className="riq-segment-revenue">
                {formatMoney(bucket.net_revenue, currency)}
              </span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

function Results({ selected, window }: { selected: Dataset; window: CustomerWindow }) {
  const [segment, setSegment] = useState<Segment | ''>('')
  const cursor = useCursor()
  const scope = [
    'data',
    API_BASE,
    'customer-intelligence',
    selected.slug,
    selected.currency,
    window,
  ]
  const summary = useQuery({
    ...dataQueryOptions,
    queryKey: [...scope, 'summary'],
    queryFn: ({ signal }) => fetchSegmentSummary(API_BASE, selected, window, signal),
  })
  const page = useQuery({
    ...dataQueryOptions,
    queryKey: [...scope, 'page', segment, cursor.cursor],
    queryFn: ({ signal }) =>
      fetchSegmentPage(API_BASE, selected, window, segment, cursor.cursor, signal),
  })
  const choose = (value: Segment | '') => {
    if (value !== segment) {
      setSegment(value)
      cursor.reset()
    }
  }
  const busy = summary.isFetching || page.isFetching
  function refresh() {
    void summary.refetch()
    if (cursor.page === 1) void page.refetch()
    else cursor.reset()
  }
  return (
    <section className="riq-live-results" aria-label="Customer intelligence results">
      <div className="riq-live-toolbar">
        <div>
          <h2>Customer intelligence</h2>
          <p className="riq-analytics-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'}
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh customers
        </Button>
      </div>
      {summary.isFetching ? (
        <LoadingState label="Loading segment distribution" />
      ) : summary.isError ? (
        <DataError error={summary.error} retry={() => void summary.refetch()} />
      ) : (
        summary.data && (
          <>
            <div className="riq-metric-grid">
              <MetricCard
                label="Eligible customers"
                value={number(summary.data.cohort_size)}
                description="Identified purchasers in scope"
                icon={Users}
              />
              <MetricCard
                label="Customer net revenue"
                value={formatMoney(summary.data.net_revenue, selected.currency)}
                description="Eligible cohort · sales less returns"
                icon={Wallet}
              />
              <MetricCard
                label="Customer sale orders"
                value={number(summary.data.sale_orders)}
                description="Distinct line-backed sales"
                icon={ShoppingBag}
              />
              <MetricCard
                label="Champions"
                value={number(summary.data.segments[0].customer_count)}
                description="R, F and M scores ≥ 4"
                icon={Crown}
              />
            </div>
            <SegmentDistribution
              summary={summary.data}
              currency={selected.currency}
              selected={segment}
              onSelect={choose}
            />
            {summary.data.cohort_size === 0 && (
              <EmptyState
                title="No eligible customers"
                description="No identified customer with a sale order in this window. Try a different scope."
              />
            )}
          </>
        )
      )}
      <Card className="riq-live-card riq-data-table">
        <div className="riq-live-toolbar">
          <div>
            <h2>Customer explorer</h2>
            <p className="riq-analytics-muted">
              Scores are relative to the full cohort, never to this page.
            </p>
          </div>
          <SelectField
            label="Segment filter"
            value={segment}
            onChange={(e) => choose(e.target.value as Segment | '')}
          >
            <option value="">All segments</option>
            {segments.map((key) => (
              <option key={key} value={key}>
                {segmentLabels[key]}
              </option>
            ))}
          </SelectField>
        </div>
        {page.isFetching ? (
          <LoadingState label="Loading customer page" />
        ) : page.isError ? (
          <DataError error={page.error} retry={() => void page.refetch()} />
        ) : (
          page.data &&
          (page.data.items.length ? (
            <LiveTable
              title="Scored customers"
              headers={[
                'Customer',
                'Segment',
                'Recency',
                'Frequency',
                'Net revenue',
                'RFM',
                'Profile',
              ]}
            >
              {page.data.items.map((item) => (
                <tr key={item.customer_id}>
                  <td>
                    <strong>#{item.customer_id}</strong>
                    <small className="riq-live-secondary">Last sale {item.last_sale_date}</small>
                  </td>
                  <td>
                    <SegmentLabel segment={item.segment} />
                  </td>
                  <td>{item.rfm.recency_days}d</td>
                  <td>{number(item.rfm.frequency)}</td>
                  <td className="riq-money-cell">
                    {formatMoney(item.rfm.monetary, selected.currency)}
                  </td>
                  <td>
                    <ScoreCode customer={item} />
                  </td>
                  <td>
                    <CustomerProfileAction
                      selected={selected}
                      window={window}
                      id={item.customer_id}
                    />
                  </td>
                </tr>
              ))}
            </LiveTable>
          ) : (
            <EmptyState
              title="No customers on this page"
              description="Change the segment filter or return to the first page."
            />
          ))
        )}
        <PageControls
          cursor={cursor}
          next={page.data?.next_cursor ?? null}
          busy={page.isFetching}
        />
      </Card>
      <p className="riq-analytics-muted">
        Summary and pages use separate read snapshots. Refresh after imports finish. Recency,
        frequency and monetary are observed features, not churn predictions; score 3 is neutral for
        a tied cohort.
      </p>
    </section>
  )
}

export default function Customers() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  const [draft, setDraft] = useState<CustomerWindow>(initialWindow)
  const [applied, setApplied] = useState<{ window: CustomerWindow; version: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const update = (value: Partial<CustomerWindow>) => {
    setDraft((old) => ({ ...old, ...value }))
    setError(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateCustomerWindow(draft)
    setError(problem)
    if (!problem) setApplied((old) => ({ window: { ...draft }, version: (old?.version ?? 0) + 1 }))
  }
  return (
    <div className="riq-analytics-page riq-customers-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Customers</h1>
          <p className="riq-analytics-muted">
            Understand customer purchasing patterns, relative value and segments.
          </p>
        </div>
        <StatusBadge>Local data API</StatusBadge>
      </header>
      <div className="riq-customer-controls">
        <DatasetPicker
          compact
          selected={selected}
          onSelect={(value) => {
            setSelected(value)
            setApplied(null)
            setError(null)
          }}
        />
        {selected ? (
          <Card className="riq-live-card">
            <div className="riq-live-heading">
              <div className="icon-tile">
                <Filter size={20} aria-hidden="true" />
              </div>
              <div>
                <h2>Analysis window</h2>
                <p className="riq-analytics-muted">Choose a UTC date range, up to 366 days.</p>
              </div>
            </div>
            <form onSubmit={apply} noValidate className="riq-live-form">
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
                  value={draft.country}
                  placeholder="Exact country name"
                  maxLength={100}
                  onChange={(e) => update({ country: e.target.value })}
                />
              </div>
              {error && (
                <p role="alert" className="riq-error">
                  {error}
                </p>
              )}
              <div className="riq-live-actions">
                <Button type="submit">
                  Apply filters <ArrowRight size={16} aria-hidden="true" />
                </Button>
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
        ) : (
          <EmptyState
            title="Choose a dataset"
            description="Select an imported dataset to explore real customer behavior."
            action={
              <Link className="button button-outline" to="/imports">
                Data imports
              </Link>
            }
          />
        )}
      </div>
      {selected && applied && (
        <Results key={applied.version} selected={selected} window={applied.window} />
      )}
    </div>
  )
}
