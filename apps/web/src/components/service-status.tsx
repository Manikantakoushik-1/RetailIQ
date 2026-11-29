import { Activity, CircleAlert, RefreshCw } from 'lucide-react'
import { useServiceStatus } from '@/lib/status-query'
import { ApiError } from '@/lib/api'
import { Button } from './ui/button'
import { Card } from './ui/card'
export function ServiceStatus() {
  const query = useServiceStatus()
  const state = query.isPending ? 'Checking' : query.isError ? 'Unavailable' : 'Connected'
  const requestId =
    query.isError && query.error instanceof ApiError ? query.error.requestId : query.data?.requestId
  return (
    <Card aria-labelledby="service-heading" className="service-panel">
      <div className="panel-heading">
        <div className="icon-tile">
          <Activity size={21} aria-hidden="true" />
        </div>
        <div>
          <h2 id="service-heading">API connectivity</h2>
          <p>Live check · RetailIQ backend</p>
        </div>
        <span role="status" className={`status status-${state.toLowerCase()}`}>
          <i />
          {state}
        </span>
      </div>
      {query.isError ? (
        <div className="notice error-notice">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{query.error.message}</span>
        </div>
      ) : query.isPending ? (
        <div className="skeleton" aria-label="Loading service status" />
      ) : (
        <dl className="service-details">
          <div>
            <dt>Service</dt>
            <dd>{query.data.data.service}</dd>
          </div>
          <div>
            <dt>API version</dt>
            <dd>{query.data.data.version}</dd>
          </div>
          <div>
            <dt>Last successful check</dt>
            <dd>{new Date(query.dataUpdatedAt).toLocaleTimeString()}</dd>
          </div>
        </dl>
      )}
      {requestId && (
        <p className="request-id">
          Request ID: <code>{requestId}</code>
        </p>
      )}
      <div className="panel-footer">
        <span>Refreshes every 30 seconds while visible.</span>
        <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
          <RefreshCw size={15} aria-hidden="true" className={query.isFetching ? 'spin' : ''} />
          {query.isFetching ? 'Checking…' : 'Refresh'}
        </Button>
      </div>
    </Card>
  )
}
