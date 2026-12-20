import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  DataError,
  DatasetPicker,
  LiveTable,
  PageControls,
  dataQueryOptions,
  useCursor,
} from '@/components/data/data-controls'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { SelectField } from '@/components/ui/forms'
import { EmptyState, LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import { fetchBatches, fetchTransactions, formatMoney, type Dataset } from '@/lib/data-client'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'

function BatchHistory({ selected }: { selected: Dataset }) {
  const cursor = useCursor()
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, selected.slug, 'batches', cursor.cursor],
    queryFn: ({ signal }) => fetchBatches(API_BASE, selected, cursor.cursor, signal),
  })
  return (
    <Card className="riq-live-card riq-data-table">
      <div className="riq-live-toolbar">
        <div>
          <h2>Import history</h2>
          <p className="riq-analytics-muted">Server-paginated import batches, newest first.</p>
        </div>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh imports
        </Button>
      </div>
      {query.isFetching ? (
        <LoadingState label="Loading imports" />
      ) : query.isError ? (
        <DataError error={query.error} retry={() => void query.refetch()} />
      ) : (
        query.data && (
          <>
            {query.data.items.length ? (
              <LiveTable
                title="Import batches"
                headers={[
                  'Batch ID',
                  'Status',
                  'Rows',
                  'Accepted',
                  'Rejected',
                  'Duplicates',
                  'Created (UTC)',
                ]}
              >
                {query.data.items.map((batch) => (
                  <tr key={batch.id}>
                    <td>{batch.id}</td>
                    <td>
                      <StatusBadge
                        tone={
                          batch.status === 'succeeded'
                            ? 'success'
                            : batch.status === 'failed'
                              ? 'error'
                              : 'neutral'
                        }
                      >
                        {batch.status}
                      </StatusBadge>
                    </td>
                    <td>{batch.row_count}</td>
                    <td>{batch.accepted_rows}</td>
                    <td>{batch.rejected_rows}</td>
                    <td>{batch.duplicate_rows}</td>
                    <td>{new Date(batch.created_at).toISOString()}</td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No import batches"
                description="This dataset has no recorded imports on this page."
              />
            )}
            <PageControls cursor={cursor} next={query.data.next_cursor} busy={query.isFetching} />
          </>
        )
      )}
      {query.isError && cursor.page > 1 && (
        <Button variant="outline" onClick={cursor.reset}>
          First import page
        </Button>
      )}
    </Card>
  )
}
function Transactions({ selected }: { selected: Dataset }) {
  const cursor = useCursor()
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest')
  const [kind, setKind] = useState<'' | 'sale' | 'return'>('')
  const query = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      selected.slug,
      selected.currency,
      'transactions',
      sort,
      kind,
      cursor.cursor,
    ],
    queryFn: ({ signal }) =>
      fetchTransactions(API_BASE, selected, cursor.cursor, sort, kind, signal),
  })
  return (
    <Card className="riq-live-card riq-data-table">
      <div className="riq-live-toolbar">
        <div>
          <h2>Transactions</h2>
          <p className="riq-analytics-muted">
            25 orders per server page. No customer identifiers are shown.
          </p>
        </div>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh transactions
        </Button>
      </div>
      <div className="riq-analytics-filters">
        <SelectField
          label="Order type"
          value={kind}
          onChange={(e) => {
            cursor.reset()
            setKind(e.target.value as typeof kind)
          }}
        >
          <option value="">All types</option>
          <option value="sale">Sales</option>
          <option value="return">Returns</option>
        </SelectField>
        <SelectField
          label="Sort transactions"
          value={sort}
          onChange={(e) => {
            cursor.reset()
            setSort(e.target.value as typeof sort)
          }}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </SelectField>
      </div>
      {query.isFetching ? (
        <LoadingState label="Loading transactions" />
      ) : query.isError ? (
        <DataError error={query.error} retry={() => void query.refetch()} />
      ) : (
        query.data && (
          <>
            {query.data.items.length ? (
              <LiveTable
                title="Imported transactions"
                headers={[
                  'Order ID',
                  'UTC timestamp',
                  'Type',
                  'Country',
                  'Customer',
                  'Items',
                  'Net amount',
                ]}
              >
                {query.data.items.map((order) => (
                  <tr key={order.id}>
                    <td>{order.order_id}</td>
                    <td>{new Date(order.ordered_at).toISOString()}</td>
                    <td>
                      <StatusBadge tone={order.kind === 'return' ? 'warning' : 'neutral'}>
                        {order.kind}
                      </StatusBadge>
                    </td>
                    <td>{order.country ?? 'Unknown'}</td>
                    <td>{order.anonymous ? 'Anonymous' : 'Identified'}</td>
                    <td>{order.item_count}</td>
                    <td>{formatMoney(order.net_amount, selected.currency)}</td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No transactions"
                description="No orders match this page or order type."
              />
            )}
            <PageControls cursor={cursor} next={query.data.next_cursor} busy={query.isFetching} />
          </>
        )
      )}
      {query.isError && cursor.page > 1 && (
        <Button variant="outline" onClick={cursor.reset}>
          First transaction page
        </Button>
      )}
    </Card>
  )
}
export default function DataImports() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Data imports</h1>
          <p className="riq-analytics-muted">
            Inspect imported datasets, validation outcomes and orders.
          </p>
        </div>
        <Link className="button button-outline" to="/analytics">
          Open analytics
        </Link>
      </header>
      <Notice title="Read-only data workspace">
        Import files with the local ingestion CLI. Browser uploads and public data access are not
        enabled.
      </Notice>
      <DatasetPicker selected={selected} onSelect={setSelected} />
      {selected && (
        <div className="riq-live-results" key={selected.slug}>
          <BatchHistory selected={selected} />
          <Transactions selected={selected} />
        </div>
      )}
    </div>
  )
}
