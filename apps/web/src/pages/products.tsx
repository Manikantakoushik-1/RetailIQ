import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, Package, Receipt, RefreshCw, ShoppingBag } from 'lucide-react'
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
import { InputField, SelectField } from '@/components/ui/forms'
import { formatMoney, validateWindow, type Dataset, type Window } from '@/lib/data-client'
import {
  fetchProducts,
  productLimits,
  productTotals,
  rankingBars,
  selectProducts,
  type Product,
  type ProductLimit,
  type ProductSort,
} from '@/lib/product-client'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'
import '../products.css'

const initialWindow: Window = { start: '', end: '', country: '', granularity: 'day' }
type Filters = { window: Window; limit: ProductLimit }
const whole = (value: string) => BigInt(value).toLocaleString('en-GB')

function ProductRanking({ items, currency }: { items: Product[]; currency: string }) {
  return (
    <Card className="riq-live-card">
      <div>
        <h2>Net revenue ranking</h2>
        <p className="riq-analytics-muted">
          First eight products in server rank order. Center line is zero.
        </p>
      </div>
      <div className="riq-product-ranking">
        {rankingBars(items).map(({ product, width, negative }) => (
          <div className="riq-product-rank-row" key={product.product_id}>
            <div className="riq-product-rank-label">
              <strong>{product.name ?? product.product_id}</strong>
              <span>{formatMoney(product.metrics.net_revenue, currency)}</span>
            </div>
            <div className="riq-product-track" aria-hidden="true">
              <div className="riq-product-half riq-product-loss">
                {negative && <span style={{ width: `${width}%` }} />}
              </div>
              <div className="riq-product-half riq-product-gain">
                {!negative && <span style={{ width: `${width}%` }} />}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function ProductDetail({ product, currency }: { product: Product; currency: string }) {
  const m = product.metrics
  return (
    <Card className="riq-live-card">
      <div>
        <h2>Product details</h2>
        <p className="riq-analytics-muted">
          {product.product_id} · {product.category ?? 'Uncategorized'}
        </p>
      </div>
      <div className="riq-live-primary">
        <strong>{product.name ?? product.product_id}</strong>
        <span>Net revenue: {formatMoney(m.net_revenue, currency)}</span>
      </div>
      <dl className="riq-live-stat-list">
        <div>
          <dt>Gross sales</dt>
          <dd>{formatMoney(m.gross_sales, currency)}</dd>
        </div>
        <div>
          <dt>Return amount</dt>
          <dd>{formatMoney(m.return_amount, currency)}</dd>
        </div>
        <div>
          <dt>Units sold</dt>
          <dd>{whole(m.units_sold)}</dd>
        </div>
        <div>
          <dt>Units returned</dt>
          <dd>{whole(m.units_returned)}</dd>
        </div>
        <div>
          <dt>Net units</dt>
          <dd>{whole(m.net_units)}</dd>
        </div>
        <div>
          <dt>Sale orders containing product</dt>
          <dd>{m.sale_orders}</dd>
        </div>
        <div>
          <dt>Return orders containing product</dt>
          <dd>{m.return_orders}</dd>
        </div>
      </dl>
    </Card>
  )
}

function ProductResults({ selected, filters }: { selected: Dataset; filters: Filters }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<ProductSort>('net_revenue')
  const [active, setActive] = useState<string | null>(null)
  const { window, limit } = filters
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'products', selected.slug, selected.currency, window, limit],
    queryFn: ({ signal }) => fetchProducts(API_BASE, selected, window, limit, signal),
  })
  const items = query.data?.items ?? []
  const totals = productTotals(items)
  const categories = [...new Set(items.flatMap((p) => (p.category ? [p.category] : [])))].sort()
  const visible = selectProducts(items, search, category, sort)
  const detail = visible.find((p) => p.product_id === active)
  const money = (v: string) => formatMoney(v, selected.currency)
  return (
    <section className="riq-live-results" aria-label="Product results">
      <div className="riq-live-toolbar">
        <div>
          <h2>Product performance</h2>
          <p className="riq-analytics-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'}
          </p>
        </div>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh products
        </Button>
      </div>
      {query.isFetching ? (
        <LoadingState label="Loading products" />
      ) : query.isError ? (
        <DataError error={query.error} retry={() => void query.refetch()} />
      ) : query.data && items.length ? (
        <>
          <Notice
            title={
              query.data.truncated
                ? `Top ${limit} products by net revenue`
                : 'All products with matching activity'
            }
          >
            KPIs and charts describe the returned products only. Table filters refine these rows
            locally; they do not search the entire catalog. Order counts are per product and must
            not be summed.
          </Notice>
          <div className="riq-metric-grid">
            <MetricCard
              label="Products returned"
              value={String(items.length)}
              description="With matching transaction activity"
              icon={Package}
            />
            <MetricCard
              label="Net revenue"
              value={money(totals.net)}
              description="Returned rows only"
              icon={Banknote}
            />
            <MetricCard
              label="Return amount"
              value={money(totals.returns)}
              description={`Gross sales: ${money(totals.gross)}`}
              icon={Receipt}
            />
            <MetricCard
              label="Net units"
              value={whole(totals.units)}
              description="Units sold less units returned"
              icon={ShoppingBag}
            />
          </div>
          <div className="riq-live-chart-layout">
            <ProductRanking items={items} currency={selected.currency} />
            {detail ? (
              <ProductDetail product={detail} currency={selected.currency} />
            ) : (
              <Card className="riq-live-card">
                <h2>Product drill-down</h2>
                <p className="riq-analytics-muted">
                  Select a product in the table to inspect its sales, returns, units and order
                  counts.
                </p>
                <Link className="button button-outline" to="/recommendations">
                  Explore product recommendations
                </Link>
                <p className="riq-analytics-muted">
                  Cross-sell rankings require a separately activated recommendation model for the
                  dataset.
                </p>
              </Card>
            )}
          </div>
          <Card className="riq-live-card riq-data-table">
            <h2>Product performance table</h2>
            <div className="riq-table-tools">
              <InputField
                label="Search returned products"
                value={search}
                maxLength={120}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setActive(null)
                }}
              />
              <SelectField
                label="Category"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value)
                  setActive(null)
                }}
              >
                <option value="">All returned categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Sort returned products"
                value={sort}
                onChange={(e) => setSort(e.target.value as ProductSort)}
              >
                <option value="net_revenue">Net revenue (highest first)</option>
                <option value="gross_sales">Gross sales (highest first)</option>
                <option value="return_amount">Return amount (highest first)</option>
                <option value="units_sold">Units sold (highest first)</option>
              </SelectField>
            </div>
            <p role="status" className="riq-analytics-muted">
              {visible.length} of {items.length} returned products
            </p>
            {visible.length ? (
              <LiveTable
                title="Product performance"
                headers={[
                  'Product',
                  'Gross sales',
                  'Returns',
                  'Net revenue',
                  'Units sold',
                  'Net units',
                ]}
              >
                {visible.map((p) => (
                  <tr key={p.product_id}>
                    <td>
                      <Button
                        variant="outline"
                        aria-pressed={active === p.product_id}
                        onClick={() => setActive(active === p.product_id ? null : p.product_id)}
                      >
                        {p.name ?? p.product_id}
                      </Button>
                      <small className="riq-live-secondary">
                        {p.product_id} · {p.category ?? 'Uncategorized'}
                      </small>
                    </td>
                    <td>{money(p.metrics.gross_sales)}</td>
                    <td>{money(p.metrics.return_amount)}</td>
                    <td>{money(p.metrics.net_revenue)}</td>
                    <td>{whole(p.metrics.units_sold)}</td>
                    <td>{whole(p.metrics.net_units)}</td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No matching products"
                description="Change the local search or category."
              />
            )}
          </Card>
        </>
      ) : (
        <EmptyState
          title="No product activity"
          description="Choose another date range or country. No synthetic values have been substituted."
        />
      )}
    </section>
  )
}

export default function Products() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  const [draft, setDraft] = useState<Window>(initialWindow)
  const [limit, setLimit] = useState<ProductLimit>(25)
  const [applied, setApplied] = useState<Filters | null>(null)
  const [error, setError] = useState<string | null>(null)
  const update = (value: Partial<Window>) => {
    setDraft((old) => ({ ...old, ...value }))
    setError(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateWindow(draft)
    setError(problem)
    if (!problem) setApplied({ window: { ...draft }, limit })
  }
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Products</h1>
          <p className="riq-analytics-muted">
            Measure product sales, returns and merchandising performance.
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
                maxLength={100}
                onChange={(e) => update({ country: e.target.value })}
              />
              <SelectField
                label="Product limit"
                value={String(limit)}
                onChange={(e) => setLimit(Number(e.target.value) as ProductLimit)}
              >
                {productLimits.map((n) => (
                  <option key={n} value={n}>
                    Top {n} products
                  </option>
                ))}
              </SelectField>
            </div>
            <p className="riq-analytics-muted">
              Up to 366 days. The API ranks products by net revenue before returning the selected
              limit.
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
                  setLimit(25)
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
          description="Import transactions before exploring product performance."
          action={
            <Link className="button button-outline" to="/imports">
              Data imports
            </Link>
          }
        />
      )}
      {selected && applied && (
        <ProductResults
          key={JSON.stringify([selected.slug, selected.currency, applied])}
          selected={selected}
          filters={applied}
        />
      )}
    </div>
  )
}
