import {
  segmentLabels,
  type CustomerWindow,
  type Segment,
  type SegmentSummary,
} from './customer-client.ts'
import type { Dataset } from './data-client.ts'

export const MAX_DRAFTS = 20
export const MAX_CONTACTS = 100_000
export const campaignChannels = ['email', 'sms', 'in_app'] as const
export type CampaignChannel = (typeof campaignChannels)[number]
export const channelLabels: Record<CampaignChannel, string> = {
  email: 'Email',
  sms: 'SMS',
  in_app: 'In-app',
}

export const strategies: Record<Segment, { goal: string; suggestion: string }> = {
  champions: { goal: 'Reward loyalty', suggestion: 'Review recognition or loyalty offers.' },
  recent_repeat: { goal: 'Build loyalty', suggestion: 'Review repeat-purchase benefits.' },
  recent_buyers: {
    goal: 'Encourage a second purchase',
    suggestion: 'Review onboarding and product education.',
  },
  less_recent_high_value: {
    goal: 'Win back high-value customers',
    suggestion: 'Consider a tailored win-back offer.',
  },
  less_recent_repeat: {
    goal: 'Re-engage repeat buyers',
    suggestion: 'Review reactivation offers.',
  },
  less_recent_buyers: {
    goal: 'Reconnect with buyers',
    suggestion: 'Review a re-engagement message.',
  },
  mid_recency_repeat: {
    goal: 'Maintain repeat engagement',
    suggestion: 'Review replenishment reminders.',
  },
  mid_recency: { goal: 'Maintain engagement', suggestion: 'Review relevant product updates.' },
}
export type Audience = SegmentSummary['segments'][number]
export type CampaignInput = {
  name: string
  segment: Segment
  channel: CampaignChannel
  contacts: string
  cost: string
}
export const initialCampaign: CampaignInput = {
  name: '',
  segment: 'less_recent_high_value',
  channel: 'email',
  contacts: '',
  cost: '',
}

export function campaignCapacity(audience: Audience) {
  return Math.min(audience.customer_count, MAX_CONTACTS)
}

type Estimate = { contacts: number; unitCost: string; budget: string }
type Result<T> = { ok: true; value: T } | { ok: false; message: string }
const failure = (message: string): Result<never> => ({ ok: false, message })
function exactAmount(scaled: bigint) {
  return `${scaled / 10000n}.${String(scaled % 10000n).padStart(4, '0')}`
}
export function estimateCampaign(input: CampaignInput, audience: Audience): Result<Estimate> {
  if (input.segment !== audience.segment)
    return failure('Audience does not match the selected segment.')
  if (!audience.customer_count) return failure('Choose a segment with eligible customers.')
  if (
    !/^[1-9][0-9]{0,5}$/.test(input.contacts) ||
    Number(input.contacts) > campaignCapacity(audience)
  ) {
    return failure(`Enter a planned contact count between 1 and ${campaignCapacity(audience)}.`)
  }
  if (!/^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,4})?$/.test(input.cost))
    return failure('Enter a nonnegative cost per contact (up to four decimal places).')
  const [whole, fraction = ''] = input.cost.split('.')
  const cost = BigInt(whole + fraction.padEnd(4, '0'))
  const contacts = Number(input.contacts)
  return {
    ok: true,
    value: { contacts, unitCost: exactAmount(cost), budget: exactAmount(cost * BigInt(contacts)) },
  }
}

export function campaignScope(dataset: Dataset, window: CustomerWindow) {
  return JSON.stringify([
    dataset.id,
    dataset.slug,
    dataset.currency,
    window.start,
    window.end,
    window.country,
  ])
}
export type CampaignPlan = {
  id: number
  scope: string
  name: string
  segment: Segment
  goal: string
  channel: CampaignChannel
  dataset: { slug: string; currency: string }
  window: CustomerWindow
  audienceCount: number
  historicalNetRevenue: string
  estimate: Estimate
}
export function createCampaign(
  id: number,
  input: CampaignInput,
  dataset: Dataset,
  window: CustomerWindow,
  audience: Audience,
): Result<CampaignPlan> {
  const name = input.name.trim()
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(input.name))
    return failure('Enter a campaign name of 1–80 characters without control characters.')
  if (!campaignChannels.includes(input.channel)) return failure('Choose a valid channel.')
  const result = estimateCampaign(input, audience)
  if (!result.ok) return result
  return {
    ok: true,
    value: {
      id,
      scope: campaignScope(dataset, window),
      name,
      segment: input.segment,
      goal: strategies[input.segment].goal,
      channel: input.channel,
      dataset: { slug: dataset.slug, currency: dataset.currency },
      window: { ...window },
      audienceCount: audience.customer_count,
      historicalNetRevenue: audience.net_revenue,
      estimate: result.value,
    },
  }
}
export function editCampaign(plan: CampaignPlan): CampaignInput {
  return {
    name: plan.name,
    segment: plan.segment,
    channel: plan.channel,
    contacts: String(plan.estimate.contacts),
    cost: plan.estimate.unitCost,
  }
}
export function saveCampaign(plans: readonly CampaignPlan[], plan: CampaignPlan): CampaignPlan[] {
  const existing = plans.find((p) => p.id === plan.id)
  if (existing) {
    if (existing.scope !== plan.scope) throw new Error('Cannot move a draft between scopes.')
    return plans.map((p) => (p.id === plan.id ? plan : p))
  }
  if (plans.length >= MAX_DRAFTS) throw new Error('Draft limit reached.')
  return [...plans, plan]
}
export function removeCampaign(plans: readonly CampaignPlan[], id: number) {
  return plans.filter((p) => p.id !== id)
}

// Export only aggregate planning assumptions: never customer IDs, credentials or contact lists.
export function campaignExport(plan: CampaignPlan) {
  return {
    version: 'retailiq-campaign-draft-v1',
    status: 'draft',
    name: plan.name,
    dataset: { ...plan.dataset },
    window: { ...plan.window },
    segment: plan.segment,
    segment_label: segmentLabels[plan.segment],
    scoring_version: 'rfm-midrank-v1',
    goal: plan.goal,
    channel: plan.channel,
    eligible_customers_snapshot: plan.audienceCount,
    historical_net_revenue_snapshot: plan.historicalNetRevenue,
    planned_contacts: plan.estimate.contacts,
    assumed_cost_per_contact: plan.estimate.unitCost,
    estimated_cost: plan.estimate.budget,
    disclaimer:
      'Planning only. Eligibility is not contact consent; no recipients are selected or messages sent.',
  }
}
