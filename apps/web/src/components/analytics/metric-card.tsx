import { Card } from '@/components/ui/card'
import type { LucideIcon } from 'lucide-react'

export function MetricCard({
  label,
  value,
  description,
  icon: Icon,
}: {
  label: string
  value: string
  description: string
  icon: LucideIcon
}) {
  return (
    <Card className="riq-metric">
      <div className="riq-metric-label">
        <h2>{label}</h2>
        <Icon size={19} aria-hidden="true" />
      </div>
      <p className="riq-metric-value">{value}</p>
      <p className="riq-analytics-muted">{description}</p>
    </Card>
  )
}
