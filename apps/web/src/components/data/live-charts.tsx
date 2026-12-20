import { Card } from '@/components/ui/card'
import { LiveTable } from './data-controls'
import { formatMoney, type Analytics } from '@/lib/data-client'

export function LiveRevenueChart({
  points,
  currency,
}: {
  points: Analytics['series']
  currency: string
}) {
  // Approximate scale for visualization only. The accessible table keeps exact decimals.
  const values = points.map((point) => Number(point.metrics.net_revenue))
  const maximum = Math.max(1, ...values.map(Math.abs))
  const valid = Number.isFinite(maximum)
  return (
    <Card className="riq-live-card riq-data-table">
      <div>
        <h2>Net revenue over time</h2>
        <p className="riq-analytics-muted">UTC buckets · {currency} · returns reduce revenue</p>
      </div>
      {points.length && valid ? (
        <>
          <div className="riq-live-plot" aria-hidden="true">
            <div className="riq-live-plot-scale">
              <span>{maximum.toLocaleString('en-GB', { maximumFractionDigits: 2 })}</span>
              <span>0</span>
              <span>−{maximum.toLocaleString('en-GB', { maximumFractionDigits: 2 })}</span>
            </div>
            <div className="riq-live-plot-bars">
              {points.map((point, index) => {
                const value = values[index]
                return (
                  <div
                    className="riq-live-plot-column"
                    key={point.bucket_start}
                    title={`${point.bucket_start}: ${formatMoney(point.metrics.net_revenue, currency)}`}
                  >
                    <div className="riq-live-positive">
                      <span style={{ height: `${(Math.max(0, value) / maximum) * 100}%` }} />
                    </div>
                    <div className="riq-live-negative">
                      <span style={{ height: `${(Math.max(0, -value) / maximum) * 100}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="riq-live-axis" aria-hidden="true">
            <span>{points[0].bucket_start}</span>
            <span>{points[points.length - 1].bucket_start}</span>
          </div>
        </>
      ) : (
        <p role="status">No chart available for this range.</p>
      )}
      <details className="riq-live-details">
        <summary>View exact chart values</summary>
        <LiveTable
          title="Net revenue series"
          headers={['UTC bucket', 'Sales', 'Returns', 'Net revenue']}
        >
          {points.map((point) => (
            <tr key={point.bucket_start}>
              <td>{point.bucket_start}</td>
              <td>{formatMoney(point.metrics.gross_sales, currency)}</td>
              <td>{formatMoney(point.metrics.return_amount, currency)}</td>
              <td>{formatMoney(point.metrics.net_revenue, currency)}</td>
            </tr>
          ))}
        </LiveTable>
      </details>
    </Card>
  )
}
