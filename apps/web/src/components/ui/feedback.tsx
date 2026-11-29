import { CheckCircle2, AlertTriangle, CircleAlert, Info, Inbox, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'

export type Tone = 'neutral' | 'success' | 'warning' | 'error'
const icons = { neutral: Info, success: CheckCircle2, warning: AlertTriangle, error: CircleAlert }

export function StatusBadge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const Icon = icons[tone]
  return (
    <span className={`riq-badge riq-tone-${tone}`}>
      <Icon size={14} aria-hidden="true" />
      {children}
    </span>
  )
}

export function Notice({
  tone = 'neutral',
  title,
  children,
  onDismiss,
}: {
  tone?: Tone
  title: string
  children?: ReactNode
  onDismiss?: () => void
}) {
  const Icon = icons[tone]
  return (
    <div className={`riq-notice riq-tone-${tone}`}>
      <Icon size={19} aria-hidden="true" />
      <div className="riq-notice-copy">
        <strong>{title}</strong>
        {children && <div>{children}</div>}
      </div>
      {onDismiss && (
        <Button variant="ghost" aria-label="Dismiss notification" onClick={onDismiss}>
          <X size={16} aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="riq-loading" role="status">
      <span>{label}</span>
      <div aria-hidden="true" className="riq-skeletons">
        <span />
        <span />
        <span />
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="riq-empty">
      <Inbox size={26} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  )
}
