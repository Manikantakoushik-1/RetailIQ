import { useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, Download, Megaphone, RefreshCw, Target, Users, Wallet } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MetricCard } from '@/components/analytics/metric-card'
import {
  DataError,
  DatasetPicker,
  LiveTable,
  PageControls,
  dataQueryOptions,
  useCursor,
} from '@/components/data/data-controls'
import {
  CustomerProfileAction,
  ScoreCode,
  SegmentLabel,
} from '@/components/customers/customer-profile'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState, LoadingState, Notice, StatusBadge } from '@/components/ui/feedback'
import { InputField, SelectField } from '@/components/ui/forms'
import { formatMoney, type Dataset } from '@/lib/data-client'
import {
  fetchSegmentPage,
  fetchSegmentSummary,
  segmentLabels,
  validateCustomerWindow,
  type CustomerWindow,
  type Segment,
  type SegmentSummary,
} from '@/lib/customer-client'
import {
  campaignCapacity,
  campaignChannels,
  campaignExport,
  campaignScope,
  channelLabels,
  createCampaign,
  editCampaign,
  estimateCampaign,
  initialCampaign,
  MAX_DRAFTS,
  removeCampaign,
  saveCampaign,
  strategies,
  type Audience,
  type CampaignChannel,
  type CampaignInput,
  type CampaignPlan,
} from '@/lib/campaign-planning'
import { API_BASE } from '@/lib/status-query'
import '../analytics.css'
import '../live-data.css'
import '../customers.css'
import '../campaigns.css'

const initialWindow: CustomerWindow = { start: '', end: '', country: '' }
const number = (n: number) => n.toLocaleString('en-GB')

function downloadPlan(plan: CampaignPlan) {
  const blob = new Blob([JSON.stringify(campaignExport(plan), null, 2) + '\n'], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `retailiq-campaign-${plan.id}.json`
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function AudiencePicker({
  summary,
  segment,
  onSelect,
  currency,
}: {
  summary: SegmentSummary
  segment: Segment
  onSelect: (s: Segment) => void
  currency: string
}) {
  return (
    <Card className="riq-live-card">
      <div>
        <h2>Retention audiences</h2>
        <p className="riq-analytics-muted">
          Select an RFM segment. Suggested goals are descriptive rules, not predicted campaign
          outcomes.
        </p>
      </div>
      <div className="riq-campaign-audiences">
        {summary.segments.map((bucket) => {
          const share = summary.cohort_size
            ? (100 * bucket.customer_count) / summary.cohort_size
            : 0
          return (
            <button
              type="button"
              className="riq-campaign-audience"
              key={bucket.segment}
              aria-pressed={segment === bucket.segment}
              onClick={() => onSelect(bucket.segment)}
            >
              <SegmentLabel segment={bucket.segment} />
              <span className="riq-campaign-count">
                {number(bucket.customer_count)} <small>eligible</small>
              </span>
              <span className="riq-segment-track" aria-hidden="true">
                <span data-segment={bucket.segment} style={{ width: `${share}%` }} />
              </span>
              <small className="riq-analytics-muted">{strategies[bucket.segment].goal}</small>
              <small className="riq-analytics-muted">
                Historical net: {formatMoney(bucket.net_revenue, currency)}
              </small>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

function AudiencePreview({
  selected,
  window,
  audience,
}: {
  selected: Dataset
  window: CustomerWindow
  audience: Audience
}) {
  const cursor = useCursor()
  const page = useQuery({
    ...dataQueryOptions,
    queryKey: [
      'data',
      API_BASE,
      'campaign-audience',
      campaignScope(selected, window),
      audience.segment,
      cursor.cursor,
    ],
    queryFn: ({ signal }) =>
      fetchSegmentPage(API_BASE, selected, window, audience.segment, cursor.cursor, signal),
    enabled: audience.customer_count > 0,
  })
  if (!audience.customer_count) return null
  return (
    <Card className="riq-live-card riq-data-table">
      <div className="riq-live-toolbar">
        <div>
          <h2>Audience preview</h2>
          <p className="riq-analytics-muted">
            {segmentLabels[audience.segment]} · Up to 25 rows per page in customer ID order. This is
            not a recipient list or priority ranking.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={page.isFetching}
          onClick={() => (cursor.page === 1 ? void page.refetch() : cursor.reset())}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh preview
        </Button>
      </div>
      {page.isFetching ? (
        <LoadingState label="Loading audience preview" />
      ) : page.isError ? (
        <DataError error={page.error} retry={() => void page.refetch()} />
      ) : (
        page.data && (
          <>
            {page.data.items.length ? (
              <LiveTable
                title="Campaign audience preview"
                headers={[
                  'Customer',
                  'Last sale',
                  'Recency',
                  'Orders',
                  'Historical net',
                  'RFM',
                  'Profile',
                ]}
              >
                {page.data.items.map((item) => (
                  <tr key={item.customer_id}>
                    <td>#{item.customer_id}</td>
                    <td>{item.last_sale_date}</td>
                    <td>{item.rfm.recency_days}d</td>
                    <td>{number(item.rfm.frequency)}</td>
                    <td className="riq-money-cell">
                      {formatMoney(item.rfm.monetary, selected.currency)}
                    </td>
                    <td>
                      <ScoreCode customer={item} />
                    </td>
                    <td>
                      <CustomerProfileAction
                        selected={selected}
                        window={window}
                        id={item.customer_id}
                      />
                    </td>
                  </tr>
                ))}
              </LiveTable>
            ) : (
              <EmptyState
                title="No customers on this page"
                description="The audience may have changed since the summary was read."
              />
            )}
            <PageControls cursor={cursor} next={page.data.next_cursor} busy={page.isFetching} />
          </>
        )
      )}
      {page.isError && cursor.page > 1 && (
        <Button variant="outline" onClick={cursor.reset}>
          First audience page
        </Button>
      )}
      <p className="riq-analytics-muted">
        Open a profile for independent churn and value insights when compatible models are active.
        Model scores are not used to infer consent or campaign uplift.
      </p>
    </Card>
  )
}

function DraftRegister({
  plans,
  total,
  onEdit,
  onRemove,
  editing,
}: {
  plans: CampaignPlan[]
  total: number
  onEdit: (plan: CampaignPlan) => void
  onRemove: (id: number) => void
  editing: number | null
}) {
  return (
    <Card className="riq-live-card">
      <div>
        <h2>Campaign drafts</h2>
        <p className="riq-analytics-muted">
          {total} of {MAX_DRAFTS} draft slots used across analysis scopes. Only drafts for this
          scope are shown. Saved estimates are snapshots, not live audiences.
        </p>
      </div>
      {plans.length ? (
        <div className="riq-campaign-drafts">
          {plans.map((plan) => (
            <div className="riq-campaign-draft" key={plan.id}>
              <div className="riq-live-toolbar">
                <div>
                  <h3>{plan.name}</h3>
                  <p className="riq-analytics-muted">
                    {segmentLabels[plan.segment]} · {channelLabels[plan.channel]}
                  </p>
                </div>
                <StatusBadge>Draft</StatusBadge>
              </div>
              <dl className="riq-live-meta">
                <div>
                  <dt>Eligible snapshot</dt>
                  <dd>{number(plan.audienceCount)}</dd>
                </div>
                <div>
                  <dt>Planned contacts</dt>
                  <dd>{number(plan.estimate.contacts)}</dd>
                </div>
                <div>
                  <dt>Estimated cost</dt>
                  <dd>{formatMoney(plan.estimate.budget, plan.dataset.currency)}</dd>
                </div>
              </dl>
              <div className="riq-live-actions">
                <Button
                  variant="outline"
                  aria-label={`Edit ${plan.name}`}
                  onClick={() => onEdit(plan)}
                  disabled={editing === plan.id}
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  aria-label={`Export JSON for ${plan.name}`}
                  onClick={() => downloadPlan(plan)}
                >
                  <Download size={16} aria-hidden="true" /> Export JSON
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Delete ${plan.name}`}
                  onClick={() => onRemove(plan.id)}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No campaign drafts"
          description="Choose an audience and configure a planning scenario to create a draft."
        />
      )}
    </Card>
  )
}

function CampaignResults({
  selected,
  window,
  plans,
  onSave,
  onRemove,
  nextId,
}: {
  selected: Dataset
  window: CustomerWindow
  plans: CampaignPlan[]
  onSave: (plan: CampaignPlan) => void
  onRemove: (id: number) => void
  nextId: () => number
}) {
  const [input, setInput] = useState<CampaignInput>(initialCampaign)
  const [editing, setEditing] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const scope = campaignScope(selected, window)
  const scopedPlans = plans.filter((p) => p.scope === scope)
  const summary = useQuery({
    ...dataQueryOptions,
    queryKey: ['data', API_BASE, 'campaign-summary', scope],
    queryFn: ({ signal }) => fetchSegmentSummary(API_BASE, selected, window, signal),
  })
  const update = (change: Partial<CampaignInput>) => {
    setInput((old) => ({ ...old, ...change }))
    setError(null)
    setMessage('')
  }
  function reset() {
    setInput(initialCampaign)
    setEditing(null)
    setError(null)
  }
  function edit(plan: CampaignPlan) {
    setInput(editCampaign(plan))
    setEditing(plan.id)
    setError(null)
    setMessage(`Editing ${plan.name}. Save to re-evaluate against the current audience.`)
  }
  function remove(id: number) {
    if (editing === id) reset()
    onRemove(id)
    setMessage('Draft deleted.')
  }
  const audience = summary.data?.segments.find((b) => b.segment === input.segment)
  const estimate = audience && estimateCampaign(input, audience)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!audience || summary.isFetching || summary.isError) return
    if (!editing && plans.length >= MAX_DRAFTS) {
      setError('Draft limit reached. Delete a draft before creating another.')
      return
    }
    const result = createCampaign(editing ?? nextId(), input, selected, window, audience)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onSave(result.value)
    setMessage(editing ? 'Draft updated.' : 'Draft created.')
    reset()
  }
  return (
    <section className="riq-live-results" aria-label="Campaign planning results">
      <div className="riq-live-toolbar">
        <div>
          <h2>Retention planning</h2>
          <p className="riq-analytics-muted">
            {selected.name} · {window.start} to {window.end} (exclusive) ·{' '}
            {window.country || 'All countries'}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={summary.isFetching}
          onClick={() => void summary.refetch()}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh audiences
        </Button>
      </div>
      {summary.isFetching ? (
        <LoadingState label="Loading retention audiences" />
      ) : summary.isError ? (
        <DataError error={summary.error} retry={() => void summary.refetch()} />
      ) : (
        summary.data &&
        audience && (
          <>
            <div className="riq-metric-grid">
              <MetricCard
                label="Eligible customers"
                value={number(summary.data.cohort_size)}
                description="Identified purchasers in this scope"
                icon={Users}
              />
              <MetricCard
                label="Selected segment"
                value={number(audience.customer_count)}
                description={segmentLabels[audience.segment]}
                icon={Target}
              />
              <MetricCard
                label="Segment historical net"
                value={formatMoney(audience.net_revenue, selected.currency)}
                description="Realized sales less returns"
                icon={Wallet}
              />
              <MetricCard
                label="Estimated campaign cost"
                value={estimate?.ok ? formatMoney(estimate.value.budget, selected.currency) : '—'}
                description="Planning assumptions only"
                icon={Banknote}
              />
            </div>
            <div className="riq-campaign-layout">
              <AudiencePicker
                summary={summary.data}
                segment={input.segment}
                onSelect={(segment) => update({ segment })}
                currency={selected.currency}
              />
              <Card className="riq-live-card">
                <div>
                  <h2>{editing ? 'Edit campaign draft' : 'Create campaign draft'}</h2>
                  <p className="riq-analytics-muted">
                    {segmentLabels[audience.segment]} · {strategies[audience.segment].goal}
                  </p>
                </div>
                <Notice title="Suggested approach">
                  {strategies[audience.segment].suggestion} Validate consent and business rules
                  before any outreach.
                </Notice>
                <form className="riq-live-form" noValidate onSubmit={save}>
                  <InputField
                    label="Campaign name"
                    value={input.name}
                    maxLength={80}
                    required
                    onChange={(e) => update({ name: e.target.value })}
                  />
                  <SelectField
                    label="Planned channel"
                    value={input.channel}
                    onChange={(e) => update({ channel: e.target.value as CampaignChannel })}
                  >
                    {campaignChannels.map((channel) => (
                      <option key={channel} value={channel}>
                        {channelLabels[channel]}
                      </option>
                    ))}
                  </SelectField>
                  <InputField
                    label="Planned contacts"
                    inputMode="numeric"
                    value={input.contacts}
                    maxLength={6}
                    required
                    hint={`Maximum ${number(campaignCapacity(audience))} for this segment (planning cap 100,000).`}
                    onChange={(e) => update({ contacts: e.target.value })}
                  />
                  <Button
                    variant="outline"
                    disabled={!audience.customer_count}
                    onClick={() => update({ contacts: String(campaignCapacity(audience)) })}
                  >
                    Use maximum eligible count
                  </Button>
                  <InputField
                    label={`Assumed cost per contact (${selected.currency})`}
                    inputMode="decimal"
                    value={input.cost}
                    maxLength={11}
                    required
                    hint="Nonnegative amount, up to four decimal places."
                    onChange={(e) => update({ cost: e.target.value })}
                  />
                  {estimate?.ok && (
                    <div className="riq-live-primary">
                      <strong>{formatMoney(estimate.value.budget, selected.currency)}</strong>
                      <span>
                        Estimated contact cost for {number(estimate.value.contacts)} planned
                        contacts
                      </span>
                    </div>
                  )}
                  {!audience.customer_count && (
                    <p className="riq-analytics-muted">
                      No eligible customers for this segment. Select another audience to create a
                      draft.
                    </p>
                  )}
                  {error && (
                    <p className="riq-error" role="alert">
                      {error}
                    </p>
                  )}
                  <div className="riq-live-actions">
                    <Button
                      type="submit"
                      disabled={
                        !audience.customer_count || (!editing && plans.length >= MAX_DRAFTS)
                      }
                    >
                      {editing ? 'Update draft' : 'Save draft'}
                    </Button>
                    {editing && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          reset()
                          setMessage('Editing cancelled.')
                        }}
                      >
                        Cancel edit
                      </Button>
                    )}
                  </div>
                </form>
              </Card>
            </div>
            <AudiencePreview
              key={JSON.stringify([scope, audience.segment])}
              selected={selected}
              window={window}
              audience={audience}
            />
          </>
        )
      )}
      <p role="status" className="riq-analytics-muted">
        {message}
      </p>
      <DraftRegister
        plans={scopedPlans}
        total={plans.length}
        onEdit={edit}
        onRemove={remove}
        editing={editing}
      />
    </section>
  )
}

export default function Campaigns() {
  const [selected, setSelected] = useState<Dataset | null>(null)
  const [draft, setDraft] = useState<CustomerWindow>(initialWindow)
  const [applied, setApplied] = useState<CustomerWindow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [plans, setPlans] = useState<CampaignPlan[]>([])
  const sequence = useRef(0)
  const update = (change: Partial<CustomerWindow>) => {
    setDraft((old) => ({ ...old, ...change }))
    setError(null)
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateCustomerWindow(draft)
    setError(problem)
    if (!problem) setApplied({ ...draft })
  }
  return (
    <div className="riq-analytics-page">
      <header className="riq-live-toolbar">
        <div>
          <h1>Campaigns</h1>
          <p className="riq-analytics-muted">
            Plan customer retention using real historical segments and transparent cost assumptions.
          </p>
        </div>
        <StatusBadge>Planning only</StatusBadge>
      </header>
      <Notice title="Read-only campaign workspace">
        <Megaphone size={16} aria-hidden="true" /> Drafts stay in memory while this page is open.
        Export aggregate plans to keep them. No messages are sent, no contact permissions are
        inferred, and no customer list is exported.
      </Notice>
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
          <form className="riq-live-form" noValidate onSubmit={apply}>
            <div className="riq-analytics-filters">
              <InputField
                label="Start date (UTC)"
                type="date"
                required
                value={draft.start}
                onChange={(e) => update({ start: e.target.value })}
              />
              <InputField
                label="End date (exclusive)"
                type="date"
                required
                value={draft.end}
                onChange={(e) => update({ end: e.target.value })}
              />
              <InputField
                label="Country (optional)"
                placeholder="Exact country name"
                value={draft.country}
                maxLength={100}
                onChange={(e) => update({ country: e.target.value })}
              />
            </div>
            <p className="riq-analytics-muted">
              Up to 366 days. RFM scores are relative to the eligible cohort, not a universal risk
              prediction. Drafts for other scopes remain in memory until you leave this page.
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
          description="Use imported transactions to identify and plan retention audiences."
          action={
            <Link to="/imports" className="button button-outline">
              Data imports
            </Link>
          }
        />
      )}
      {selected && applied && (
        <CampaignResults
          key={campaignScope(selected, applied)}
          selected={selected}
          window={applied}
          plans={plans}
          onSave={(plan) => setPlans((old) => saveCampaign(old, plan))}
          onRemove={(id) => setPlans((old) => removeCampaign(old, id))}
          nextId={() => ++sequence.current}
        />
      )}
    </div>
  )
}
