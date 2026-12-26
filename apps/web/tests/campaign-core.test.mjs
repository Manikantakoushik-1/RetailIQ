import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoDataset } from './fixtures/live-data.ts'
import { customerWindow } from './fixtures/customers.ts'
import {
  campaignCapacity,
  campaignScope,
  createCampaign,
  editCampaign,
  estimateCampaign,
  campaignExport,
  initialCampaign,
  MAX_DRAFTS,
  MAX_CONTACTS,
  saveCampaign,
  removeCampaign,
  strategies,
} from '../src/lib/campaign-planning.ts'
import { segments } from '../src/lib/customer-client.ts'

const audience = {
  segment: 'less_recent_high_value',
  customer_count: 13,
  sale_orders: 13,
  net_revenue: '198.2500',
}
const input = { ...initialCampaign, name: 'Win back', contacts: '13', cost: '0.0123' }
function plan(id = 1, changes = {}) {
  const result = createCampaign(id, { ...input, ...changes }, demoDataset, customerWindow, audience)
  assert.equal(result.ok, true)
  return result.value
}
test('all RFM segments have explicit descriptive retention strategies', () => {
  assert.deepEqual(Object.keys(strategies).sort(), [...segments].sort())
  assert.equal(strategies.less_recent_high_value.goal, 'Win back high-value customers')
})
test('contact cost arithmetic retains four decimal precision', () => {
  assert.deepEqual(estimateCampaign(input, audience), {
    ok: true,
    value: { contacts: 13, unitCost: '0.0123', budget: '0.1599' },
  })
  const large = { ...audience, customer_count: 1_000_000 }
  assert.equal(campaignCapacity(large), MAX_CONTACTS)
  assert.deepEqual(estimateCampaign({ ...input, contacts: '100000', cost: '999999.9999' }, large), {
    ok: true,
    value: { contacts: 100000, unitCost: '999999.9999', budget: '99999999990.0000' },
  })
  assert.equal(estimateCampaign({ ...input, cost: '0' }, audience).value.budget, '0.0000')
})
test('rejects invalid contact count, cost and mismatched audience', () => {
  for (const contacts of ['', '0', '-1', '14', '1.1', '2e0', ' 2', '01', '100001'])
    assert.equal(estimateCampaign({ ...input, contacts }, audience).ok, false)
  for (const cost of ['', '-0.1', '1.00001', '1e2', 'NaN', '1,000', ' 1', '1000000'])
    assert.equal(estimateCampaign({ ...input, cost }, audience).ok, false)
  assert.equal(estimateCampaign(input, { ...audience, customer_count: 0 }).ok, false)
  assert.equal(estimateCampaign({ ...input, segment: 'champions' }, audience).ok, false)
})
test('validates campaign names and channels without storing customer records', () => {
  for (const name of ['', '   ', 'a'.repeat(81), 'a\nb'])
    assert.equal(
      createCampaign(1, { ...input, name }, demoDataset, customerWindow, audience).ok,
      false,
    )
  assert.equal(
    createCampaign(1, { ...input, channel: 'unknown' }, demoDataset, customerWindow, audience).ok,
    false,
  )
  const saved = plan(1, { name: ' Campaign ' })
  assert.equal(saved.name, 'Campaign')
  assert.deepEqual(editCampaign(saved), { ...input, name: 'Campaign' })
  assert.equal(saved.audienceCount, 13)
})
test('scope keys isolate dataset identity, currency and date/country filters', () => {
  const base = campaignScope(demoDataset, customerWindow)
  for (const dataset of [
    { ...demoDataset, id: '2' },
    { ...demoDataset, slug: 'other' },
    { ...demoDataset, currency: 'USD' },
  ])
    assert.notEqual(campaignScope(dataset, customerWindow), base)
  for (const window of [
    { ...customerWindow, end: '2025-01-05' },
    { ...customerWindow, country: 'United Kingdom' },
  ])
    assert.notEqual(campaignScope(demoDataset, window), base)
})
test('draft register supports insert, immutable update and deletion', () => {
  const original = plan()
  const updated = plan(1, { name: 'Updated' })
  const state = saveCampaign([], original)
  const next = saveCampaign(state, updated)
  assert.equal(state[0].name, 'Win back')
  assert.deepEqual(next, [updated])
  assert.deepEqual(removeCampaign(next, 1), [])
})
test('draft limit and cross-scope mutation fail closed', () => {
  const full = Array.from({ length: MAX_DRAFTS }, (_, i) => plan(i + 1))
  assert.throws(() => saveCampaign(full, plan(MAX_DRAFTS + 1)), /Draft limit/)
  assert.equal(saveCampaign(full, plan(1, { name: 'Updated' })).length, MAX_DRAFTS)
  assert.throws(() => saveCampaign(full, { ...plan(), scope: 'other' }), /between scopes/)
})
test('export is a versioned aggregate draft, never a contact or customer list', () => {
  const result = campaignExport(plan())
  assert.equal(result.status, 'draft')
  assert.equal(result.estimated_cost, '0.1599')
  assert.equal(result.planned_contacts, 13)
  assert.equal(result.dataset.slug, 'retail-demo')
  assert.match(result.disclaimer, /no recipients are selected/)
  assert.ok(!('id' in result) && !('scope' in result) && !('customer_ids' in result))
})
