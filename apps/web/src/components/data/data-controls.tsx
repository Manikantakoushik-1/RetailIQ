import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Database, RefreshCw } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { API_BASE } from '@/lib/status-query'
import { fetchDatasets, type Dataset } from '@/lib/data-client'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { SelectField } from '@/components/ui/forms'
import { EmptyState, LoadingState, Notice } from '@/components/ui/feedback'

export const dataQueryOptions = {
  retry: false,
  staleTime: 0,
  gcTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const

export function DataError({ error, retry }: { error: unknown; retry: () => void }) {
  const api = error instanceof ApiError ? error : null
  const message =
    api?.status === 503
      ? 'The database is unavailable. Start the data services and try again.'
      : api?.status === 403 || api?.status === 404
        ? 'The local data endpoint or dataset is unavailable. Check the local API configuration and dataset.'
        : api?.status === 400
          ? 'The continuation cursor is no longer valid. Return to the first page.'
          : (api?.message ?? 'Could not load data.')
  return (
    <div role="alert">
      <Notice title="Data unavailable" tone="error">
        <p>{message}</p>
        {api?.requestId && <p className="riq-request-id">Request ID: {api.requestId}</p>}
        <Button variant="outline" onClick={retry}>
          <RefreshCw size={15} aria-hidden="true" /> Retry
        </Button>
      </Notice>
    </div>
  )
}

export function useCursor() {
  const [history, setHistory] = useState<(string | null)[]>([null])
  return {
    cursor: history[history.length - 1],
    page: history.length,
    previous: () => setHistory((old) => (old.length > 1 ? old.slice(0, -1) : old)),
    next: (cursor: string) =>
      setHistory((old) => (old[old.length - 1] === cursor ? old : [...old, cursor])),
    reset: () => setHistory([null]),
  }
}
export function PageControls({
  cursor,
  next,
  busy,
}: {
  cursor: ReturnType<typeof useCursor>
  next: string | null
  busy: boolean
}) {
  return (
    <div className="riq-table-footer">
      <span role="status">Page {cursor.page}</span>
      <div>
        <Button variant="outline" disabled={busy || cursor.page === 1} onClick={cursor.reset}>
          First
        </Button>
        <Button variant="outline" disabled={busy || cursor.page === 1} onClick={cursor.previous}>
          Previous
        </Button>
        <Button
          variant="outline"
          disabled={busy || !next || next === cursor.cursor}
          onClick={() => next && cursor.next(next)}
        >
          Next
        </Button>
      </div>
    </div>
  )
}

export function DatasetPicker({
  selected,
  onSelect,
  compact = false,
}: {
  selected: Dataset | null
  compact?: boolean
  onSelect: (value: Dataset | null) => void
}) {
  const cursor = useCursor()
  const data = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'datasets', cursor.cursor],
    queryFn: ({ signal }) => fetchDatasets(API_BASE, cursor.cursor, signal),
  })
  return (
    <Card className="riq-live-card">
      <div className="riq-live-heading">
        <div className="icon-tile">
          <Database size={20} aria-hidden="true" />
        </div>
        <div>
          <h2>Dataset</h2>
          <p className="riq-analytics-muted">Select an imported dataset to scope every request.</p>
        </div>
        <Button variant="outline" disabled={data.isFetching} onClick={() => void data.refetch()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh datasets
        </Button>
      </div>
      {data.isFetching ? (
        <LoadingState label="Loading datasets" />
      ) : data.isError ? (
        <DataError error={data.error} retry={() => void data.refetch()} />
      ) : (
        data.data && (
          <>
            {data.data.items.length ? (
              <SelectField
                label="Imported dataset"
                value={selected?.slug ?? ''}
                onChange={(event) =>
                  onSelect(
                    data.data.items.find((d) => d.slug === event.target.value) ??
                      (event.target.value === selected?.slug ? selected : null),
                  )
                }
              >
                <option value="">Choose a dataset</option>
                {selected && !data.data.items.some((d) => d.slug === selected.slug) && (
                  <option value={selected.slug}>
                    {selected.name} ({selected.slug}) — selected on another page
                  </option>
                )}
                {data.data.items.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.name} ({d.slug})
                  </option>
                ))}
              </SelectField>
            ) : (
              <EmptyState
                title="No datasets on this page"
                description="Import transactions using the local ingestion CLI, then refresh."
              />
            )}
            {(cursor.page > 1 || data.data.next_cursor) && (
              <PageControls cursor={cursor} next={data.data.next_cursor} busy={data.isFetching} />
            )}
          </>
        )
      )}
      {data.isError && cursor.page > 1 && (
        <Button variant="outline" onClick={cursor.reset}>
          First dataset page
        </Button>
      )}
      {selected && (
        <dl className="riq-live-meta">
          {!compact && (
            <div>
              <dt>Selected dataset</dt>
              <dd>{selected.name}</dd>
            </div>
          )}
          <div>
            <dt>Currency</dt>
            <dd>{selected.currency}</dd>
          </div>
          <div>
            <dt>Source time zone</dt>
            <dd>{selected.source_timezone}</dd>
          </div>
        </dl>
      )}
    </Card>
  )
}

export function LiveTable({
  title,
  headers,
  children,
}: {
  title: string
  headers: string[]
  children: ReactNode
}) {
  return (
    <div
      className="riq-table-scroll"
      role="region"
      aria-label={`${title} scroll area`}
      tabIndex={0}
    >
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}
