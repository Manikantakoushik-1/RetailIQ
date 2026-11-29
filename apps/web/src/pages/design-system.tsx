import { useState, type FormEvent } from 'react'
import { CircleHelp, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { InputField, SelectField, CheckboxField } from '@/components/ui/forms'
import { EmptyState, LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import { ActionMenu, HelpTooltip, Modal } from '@/components/ui/overlays'

export function DesignSystemPage() {
  const [name, setName] = useState('')
  const [segment, setSegment] = useState('all')
  const [includeReturns, setIncludeReturns] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [open, setOpen] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim()) {
      setError('Enter a display name.')
      return
    }
    setError('')
    setMessage(
      `Demo saved: ${name.trim()} · ${segment} · returns ${includeReturns ? 'included' : 'excluded'}`,
    )
  }

  return (
    <div className="riq-showcase">
      <div className="page-heading">
        <div>
          <p className="eyebrow">ENGINEERING / DESIGN SYSTEM</p>
          <h1>Component library</h1>
          <p>Reusable, accessible building blocks for the RetailIQ workspace.</p>
        </div>
        <StatusBadge tone="neutral">Local showcase</StatusBadge>
      </div>
      <div className="riq-showcase-grid">
        <Card>
          <h2>Actions &amp; overlays</h2>
          <p className="riq-muted">Keyboard-friendly controls built on Radix primitives.</p>
          <div className="riq-actions">
            <Modal
              trigger={
                <Button>
                  <Plus size={16} aria-hidden="true" /> Open dialog
                </Button>
              }
              title="Preview confirmation"
              description="This demonstration does not change any business data."
              open={open}
              onOpenChange={setOpen}
            >
              <div className="riq-actions riq-dialog-actions">
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    setOpen(false)
                    setMessage('Demo confirmation completed.')
                  }}
                >
                  Confirm demo
                </Button>
              </div>
            </Modal>
            <ActionMenu
              label="More actions"
              actions={[
                {
                  id: 'preview',
                  label: 'Preview selection',
                  onSelect: () => setMessage('Demo menu action selected.'),
                },
                { id: 'disabled', label: 'Export unavailable', disabled: true, onSelect: () => {} },
              ]}
            />
            <HelpTooltip label="This is a local component demonstration.">
              <Button variant="ghost" aria-label="About this showcase">
                <CircleHelp size={18} aria-hidden="true" />
              </Button>
            </HelpTooltip>
            <Button disabled>Unavailable</Button>
          </div>
        </Card>
        <Card>
          <h2>Semantic feedback</h2>
          <p className="riq-muted">Labels and icons communicate status alongside color.</p>
          <div className="riq-actions">
            <StatusBadge>Pending</StatusBadge>
            <StatusBadge tone="success">Ready</StatusBadge>
            <StatusBadge tone="warning">Review</StatusBadge>
            <StatusBadge tone="error">Failed</StatusBadge>
          </div>
          <Notice tone="warning" title="Example warning">
            No customer data has been uploaded.
          </Notice>
        </Card>
        <Card>
          <h2>Form controls</h2>
          <p className="riq-muted">Local-only validation and accessible field descriptions.</p>
          <form className="riq-form" noValidate onSubmit={submit}>
            <InputField
              label="Display name"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError('')
              }}
              required
              maxLength={80}
              hint="Use a short label for this example."
              error={error || undefined}
            />
            <SelectField
              label="Customer segment"
              value={segment}
              onChange={(event) => setSegment(event.target.value)}
            >
              <option value="all">All customers</option>
              <option value="loyal">Loyal customers</option>
              <option value="at-risk">At risk</option>
            </SelectField>
            <CheckboxField
              label="Include returns"
              checked={includeReturns}
              onChange={(event) => setIncludeReturns(event.target.checked)}
            />
            <Button type="submit">Save demo</Button>
          </form>
        </Card>
        <Card>
          <h2>Data states</h2>
          <p className="riq-muted">Consistent states for future analytics and ML screens.</p>
          <LoadingState label="Example loading state" />
          <EmptyState
            title="No results yet"
            description="Connect a dataset in a future module to see business insights."
            action={
              <Button
                variant="outline"
                onClick={() => setMessage('Demo empty-state action selected.')}
              >
                Explore example
              </Button>
            }
          />
        </Card>
      </div>
      <div role="status" aria-live="polite" aria-atomic="true" className="riq-live">
        {message && <Notice tone="success" title={message} onDismiss={() => setMessage('')} />}
      </div>
    </div>
  )
}
