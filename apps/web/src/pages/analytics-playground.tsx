import { useMemo, useState } from 'react'
import { Banknote, ShoppingBag, Users, Receipt } from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import { MetricCard } from '@/components/analytics/metric-card'
import { RevenueChart } from '@/components/analytics/revenue-chart'
import { DataTable } from '@/components/analytics/data-table'
import { Button } from '@/components/ui/button'
import { SelectField } from '@/components/ui/forms'
import { Notice } from '@/components/ui/feedback'
import {
  aggregateRevenue,
  countries,
  demoOrders,
  filterDemoOrders,
  formatGBP,
  months,
  summarizeOrders,
  type DemoOrder,
} from '@/lib/analytics-demo'

const columns: ColumnDef<DemoOrder>[] = [
  { accessorKey: 'id', header: 'Order ID' },
  { accessorKey: 'customer', header: 'Customer' },
  { accessorKey: 'country', header: 'Country' },
  { accessorKey: 'month', header: 'Month' },
  {
    accessorKey: 'revenuePence',
    header: 'Revenue',
    cell: ({ row }) => formatGBP(row.original.revenuePence),
    enableGlobalFilter: false,
    sortDescFirst: true,
  },
]
const getOrderId = (row: DemoOrder) => row.id

export default function AnalyticsPlayground() {
  const [month, setMonth] = useState('all')
  const [country, setCountry] = useState('all')
  const rows = useMemo(() => filterDemoOrders(demoOrders, month, country), [month, country])
  const metrics = useMemo(() => summarizeOrders(rows), [rows])
  const trend = useMemo(() => aggregateRevenue(rows, 'month'), [rows])
  const distribution = useMemo(() => aggregateRevenue(rows, 'country'), [rows])
  return (
    <div className="riq-analytics-page">
      <header>
        <h1>Analytics playground</h1>
        <p className="riq-analytics-muted">
          Explore reusable analytics components with consistent data and filtering.
        </p>
      </header>
      <Notice title="Synthetic demo data" tone="warning">
        These 36 fictional orders are local fixtures, not imported transactions or customer
        predictions.
      </Notice>
      <div className="riq-analytics-filters">
        <SelectField label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="all">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </SelectField>
        <SelectField label="Country" value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="all">All countries</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </SelectField>
        <Button
          variant="outline"
          onClick={() => {
            setMonth('all')
            setCountry('all')
          }}
        >
          Reset filters
        </Button>
      </div>
      <div className="riq-metric-grid">
        <MetricCard
          label="Order revenue"
          value={formatGBP(metrics.revenuePence)}
          description="Sum of filtered fictional orders"
          icon={Banknote}
        />
        <MetricCard
          label="Orders"
          value={String(metrics.orderCount)}
          description="Filtered fictional orders"
          icon={ShoppingBag}
        />
        <MetricCard
          label="Customers"
          value={String(metrics.customerCount)}
          description="Distinct customer IDs"
          icon={Users}
        />
        <MetricCard
          label="Average order value"
          value={metrics.averageOrderPence === null ? '—' : formatGBP(metrics.averageOrderPence)}
          description="Revenue divided by orders"
          icon={Receipt}
        />
      </div>
      <div className="riq-chart-grid">
        <RevenueChart
          key={`month:${month}:${country}`}
          title="Monthly revenue"
          kind="line"
          points={trend}
        />
        <RevenueChart
          key={`country:${month}:${country}`}
          title="Revenue by country"
          kind="bar"
          points={distribution}
        />
      </div>
      <DataTable
        key={`${month}:${country}`}
        rows={rows}
        columns={columns}
        getRowId={getOrderId}
        title="Demo orders"
      />
    </div>
  )
}
