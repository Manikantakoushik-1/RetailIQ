import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, ShoppingBag, Receipt, Users, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MetricCard } from '@/components/analytics/metric-card'
import {
  DataError,
  DatasetPicker,
  LiveTable,
  dataQueryOptions,
} from '@/components/data/data-controls'
import { LiveRevenueChart } from '@/components/data/live-charts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { InputField, SelectField } from '@/components/ui/forms'
import { EmptyState, LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import {
  fetchAnalytics,
  formatMoney,
  validateWindow,
  type Dataset,
  type Window,
} from '@/lib/data-client'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'

const initialWindow: Window = { start: '', end: '', country: '', granularity: 'day' }

function AnalyticsResults({ selected, window }: { selected: Dataset; window: Window }) {
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'analytics', selected.slug, selected.currency, window],
    queryFn: ({ signal }) => fetchAnalytics(API_BASE, selected, window, signal),
  })
  const money = (value: string | null) => formatMoney(value, selected.currency)
  return (
    <section className="riq-live-results" aria-label="Analytics results">
      <div className="riq-live-toolbar">
        <div>
          <h2>Revenue and customer activity</h2>
          <p className="riq-analytics-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'} · {window.granularity}
          </p>
        </div>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh analytics
        </Button>
      </div>
      {query.isFetching ? (
        <LoadingState label="Loading analytics" />
      ) : query.isError ? (
        <DataError error={query.error} retry={() => void query.refetch()} />
      ) : (
        query.data &&
        (() => {
          const { summary, series, customers, countries, products } = query.data
          const m = summary.metrics
          return (
            <>
              {m.transactions === 0 && (
                <Notice title="No transactions in this window">
                  Change the date range or country to explore other activity.
                </Notice>
              )}
              <div className="riq-metric-grid">
                <MetricCard
                  label="Net revenue"
                  value={money(m.net_revenue)}
                  description="Gross sales less returns"
                  icon={Banknote}
                />
                <MetricCard
                  label="Gross sales"
                  value={money(m.gross_sales)}
                  description={`Returns: ${money(m.return_amount)}`}
                  icon={Receipt}
                />
                <MetricCard
                  label="Sale orders"
                  value={m.sale_orders.toLocaleString('en-GB')}
                  description={`${m.return_orders} return ${m.return_orders === 1 ? 'order' : 'orders'}`}
                  icon={ShoppingBag}
                />
                <MetricCard
                  label="Average sale order"
                  value={money(summary.average_sale_order_value)}
                  description="Gross sales per sale order"
                  icon={Banknote}
                />
              </div>
              <div className="riq-live-chart-layout">
                <LiveRevenueChart points={series} currency={selected.currency} />
                <Card className="riq-live-card">
                  <div className="riq-live-heading">
                    <div className="icon-tile">
                      <Users size={20} aria-hidden="true" />
                    </div>
                    <div>
                      <h2>Customer activity</h2>
                      <p className="riq-analytics-muted">Within the selected window</p>
                    </div>
                  </div>
                  <div className="riq-live-primary">
                    <strong>
                      {customers.repeat_customer_rate === null
                        ? '—'
                        : (Number(customers.repeat_customer_rate) * 100).toFixed(2) + '%'}
                    </strong>
                    <span>Repeat customer rate</span>
                  </div>
                  <dl className="riq-live-stat-list">
                    <div>
                      <dt>Identified sale customers</dt>
                      <dd>{customers.identified_sale_customers}</dd>
                    </div>
                    <div>
                      <dt>Repeat sale customers</dt>
                      <dd>{customers.repeat_sale_customers}</dd>
                    </div>
                    <div>
                      <dt>Identified sale orders</dt>
                      <dd>{customers.sale_orders_with_customer}</dd>
                    </div>
                    <div>
                      <dt>Anonymous sale orders</dt>
                      <dd>{customers.anonymous_sale_orders}</dd>
                    </div>
                    <div>
                      <dt>Net units</dt>
                      <dd>{m.net_units}</dd>
                    </div>
                  </dl>
                  <p className="riq-analytics-muted">
                    Repeat means at least two sale orders by an identified customer during this
                    window.
                  </p>
                </Card>
              </div>
              <div className="riq-live-breakdowns">
                <Card className="riq-live-card riq-data-table">
                  <h2>Countries by net revenue</h2>
                  <p className="riq-analytics-muted">
                    {countries.truncated
                      ? 'Top 10 countries only; other countries omitted.'
                      : 'All matching countries (up to 10).'}
                  </p>
                  {countries.items.length ? (
                    <LiveTable title="Country revenue" headers={['Country', 'Net revenue']}>
                      {countries.items.map((item, i) => (
                        <tr key={i}>
                          <td>{item.country ?? 'Unknown'}</td>
                          <td>{money(item.metrics.net_revenue)}</td>
                        </tr>
                      ))}
                    </LiveTable>
                  ) : (
                    <EmptyState
                      title="No countries"
                      description="No matching country-level activity."
                    />
                  )}
                </Card>
                <Card className="riq-live-card riq-data-table">
                  <h2>Products by net revenue</h2>
                  <p className="riq-analytics-muted">
                    {products.truncated
                      ? 'Top 10 products only; other products omitted.'
                      : 'All matching products (up to 10).'}
                  </p>
                  {products.items.length ? (
                    <LiveTable title="Product revenue" headers={['Product', 'Net revenue']}>
                      {products.items.map((item) => (
                        <tr key={item.product_id}>
                          <td>
                            <strong>{item.name ?? item.product_id}</strong>
                            <small className="riq-analytics-muted riq-live-secondary">
                              {item.product_id}
                              {item.category && ` · ${item.category}`}
                            </small>
                          </td>
                          <td>{money(item.metrics.net_revenue)}</td>
                        </tr>
                      ))}
                    </LiveTable>
                  ) : (
                    <EmptyState
                      title="No products"
                      description="No matching product-level activity."
                    />
                  )}
                </Card>
              </div>
              <p className="riq-analytics-muted">
                Each panel is read from its own database snapshot; concurrent imports may produce
                temporary differences. Refresh after imports finish.
              </p>
            </>
          )
        })()
      )}
    </section>
  )
}

export default function LiveAnalytics() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  const [draft, setDraft] = useState<Window>(initialWindow)
  const [applied, setApplied] = useState<Window | null>(null)
  const [error, setError] = useState<string | null>(null)
  const update = (value: Partial<Window>) => {
    setDraft((old) => ({ ...old, ...value }))
    setError(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateWindow(draft)
    setError(problem)
    if (!problem) setApplied({ ...draft })
  }
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Analytics</h1>
          <p className="riq-analytics-muted">
            Revenue, returns and customer behavior from imported transactions.
          </p>
        </div>
        <StatusBadge>Local data API</StatusBadge>
      </header>
      <DatasetPicker
        selected={selected}
        onSelect={(value) => {
          setSelected(value)
          setApplied(null)
          setError(null)
        }}
      />
      {selected ? (
        <Card className="riq-live-card">
          <h2>Analysis window</h2>
          <form onSubmit={apply} noValidate className="riq-live-form">
            <div className="riq-analytics-filters">
              <InputField
                label="Start date (UTC)"
                type="date"
                value={draft.start}
                onChange={(e) => update({ start: e.target.value })}
                required
              />
              <InputField
                label="End date (exclusive)"
                type="date"
                value={draft.end}
                onChange={(e) => update({ end: e.target.value })}
                required
              />
              <InputField
                label="Country (optional)"
                placeholder="Exact country name"
                value={draft.country}
                onChange={(e) => update({ country: e.target.value })}
                maxLength={100}
              />
              <SelectField
                label="Interval"
                value={draft.granularity}
                onChange={(e) => update({ granularity: e.target.value as Window['granularity'] })}
              >
                <option value="day">Daily</option>
                <option value="week">Weekly</option>
                <option value="month">Monthly</option>
              </SelectField>
            </div>
            <p className="riq-analytics-muted">
              Up to 366 days. Dates use UTC, not the source time zone.
            </p>
            {error && (
              <p role="alert" className="riq-error">
                {error}
              </p>
            )}
            <div className="riq-live-actions">
              <Button type="submit">Apply filters</Button>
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
          description="Use Data imports to inspect ingestion history and available transactions."
          action={
            <Link className="button button-outline" to="/imports">
              Data imports
            </Link>
          }
        />
      )}
      {selected && applied && <AnalyticsResults selected={selected} window={applied} />}
    </div>
  )
}
