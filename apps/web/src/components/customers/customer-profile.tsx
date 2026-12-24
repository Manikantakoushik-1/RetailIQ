import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowUpRight, CalendarDays, ShoppingBag, Wallet, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { LoadingState } from '@/components/ui/feedback'
import { DataError, LiveTable, dataQueryOptions } from '@/components/data/data-controls'
import { LiveRevenueChart } from '@/components/data/live-charts'
import { MetricCard } from '@/components/analytics/metric-card'
import { CustomerInsights } from '@/components/customers/customer-insights'
import { API_BASE } from '@/lib/status-query'
import { formatMoney, type Dataset } from '@/lib/data-client'
import {
  fetchCustomerProfile,
  segmentLabels,
  type CustomerWindow,
  type ScoredCustomer,
  type Segment,
} from '@/lib/customer-client'

export function SegmentLabel({ segment }: { segment: Segment }) {
  return (
    <span className="riq-segment-label" data-segment={segment}>
      <span aria-hidden="true" />
      {segmentLabels[segment]}
    </span>
  )
}
export function ScoreCode({ customer }: { customer: ScoredCustomer }) {
  const { recency, frequency, monetary } = customer.scores
  return (
    <span
      className="riq-score-code"
      role="img"
      aria-label={`RFM score ${recency}, ${frequency}, ${monetary}`}
    >
      {[recency, frequency, monetary].map((value, index) => (
        <span key={index} data-score={value}>
          {value}
        </span>
      ))}
    </span>
  )
}

function ProfileBody({
  selected,
  window,
  id,
}: {
  selected: Dataset
  window: CustomerWindow
  id: string
}) {
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'customer-profile', selected.slug, selected.currency, window, id],
    queryFn: ({ signal }) => fetchCustomerProfile(API_BASE, selected, window, id, signal),
  })
  if (query.isFetching) return <LoadingState label="Loading customer profile" />
  if (query.isError) return <DataError error={query.error} retry={() => void query.refetch()} />
  if (!query.data) return null
  const { customer, activity, products, products_truncated } = query.data
  const money = (value: string) => formatMoney(value, selected.currency)
  const { rfm, metrics: m, scores } = customer
  return (
    <div className="riq-profile-body">
      <div className="riq-profile-context">
        <SegmentLabel segment={customer.segment} />
        <span>
          RFM <ScoreCode customer={customer} /> · {scores.total}/15
        </span>
        <span>Compared with {customer.cohort_size.toLocaleString('en-GB')} eligible customers</span>
      </div>
      <div className="riq-profile-kpis">
        <MetricCard
          label="Recency"
          value={`${rfm.recency_days}d`}
          description={`Score ${scores.recency}/5 · since last sale`}
          icon={CalendarDays}
        />
        <MetricCard
          label="Frequency"
          value={rfm.frequency.toLocaleString('en-GB')}
          description={`Score ${scores.frequency}/5 · sale orders`}
          icon={ShoppingBag}
        />
        <MetricCard
          label="Monetary"
          value={money(rfm.monetary)}
          description={`Score ${scores.monetary}/5 · net revenue`}
          icon={Wallet}
        />
      </div>
      <Card className="riq-live-card">
        <h2>Purchase behavior</h2>
        <dl className="riq-profile-facts">
          {[
            ['First sale (UTC)', customer.first_sale_date],
            ['Last sale (UTC)', customer.last_sale_date],
            ['Gross sales', money(m.gross_sales)],
            ['Returns', money(m.return_amount)],
            ['Average sale order', money(customer.average_sale_order_value)],
            ['Return orders', m.return_orders.toLocaleString('en-GB')],
            ['Net units', m.net_units],
            ['Line items', m.line_items.toLocaleString('en-GB')],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <LiveRevenueChart points={activity} currency={selected.currency} />
      <Card className="riq-live-card riq-data-table">
        <div>
          <h2>Products by net revenue</h2>
          <p className="riq-analytics-muted">
            {products_truncated
              ? 'Top 10 products; other products omitted.'
              : 'All matching products (up to 10).'}{' '}
            Includes returns in this window.
          </p>
        </div>
        <LiveTable title="Customer products" headers={['Product', 'Sale orders', 'Net revenue']}>
          {products.map((p) => (
            <tr key={p.product_id}>
              <td>
                <strong>{p.name ?? p.product_id}</strong>
                <small className="riq-live-secondary">
                  {p.product_id}
                  {p.category && ` · ${p.category}`}
                </small>
              </td>
              <td>{p.metrics.sale_orders}</td>
              <td>{money(p.metrics.net_revenue)}</td>
            </tr>
          ))}
        </LiveTable>
      </Card>
      <CustomerInsights
        key={selected.id + ':' + id + ':' + window.end}
        dataset={selected}
        id={id}
        cutoff={window.end}
      />
      <p className="riq-analytics-muted">
        Historical profile data and RFM scores share one database snapshot. Optional model insights
        are fetched independently.
      </p>
    </div>
  )
}

export function CustomerProfileAction({
  selected,
  window,
  id,
}: {
  selected: Dataset
  window: CustomerWindow
  id: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="outline" aria-label={`View profile for customer ${id}`}>
          View <ArrowUpRight size={15} aria-hidden="true" />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="riq-overlay" />
        <Dialog.Content className="riq-dialog riq-customer-dialog">
          <div className="riq-dialog-heading">
            <Dialog.Title>Customer #{id}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Close customer profile">
                <X size={20} aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="riq-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'}
          </Dialog.Description>
          {open && <ProfileBody selected={selected} window={window} id={id} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
