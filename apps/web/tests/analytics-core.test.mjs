import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateRevenue,
  demoOrders,
  filterDemoOrders,
  formatGBP,
  summarizeOrders,
} from '../src/lib/analytics-demo.ts'

test('demo orders have unique IDs and positive integer pence', () => {
  assert.equal(demoOrders.length, 36)
  assert.equal(new Set(demoOrders.map((r) => r.id)).size, 36)
  assert.ok(demoOrders.every((r) => Number.isSafeInteger(r.revenuePence) && r.revenuePence > 0))
})
test('summary reconciles exact pence, order and distinct customer counts', () => {
  assert.deepEqual(summarizeOrders(demoOrders), {
    revenuePence: 833400,
    orderCount: 36,
    customerCount: 12,
    averageOrderPence: 23150,
  })
})
test('month and country filters intersect without changing the fixture', () => {
  const rows = filterDemoOrders(demoOrders, '2025-01', 'France')
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => r.month === '2025-01' && r.country === 'France'))
  assert.equal(demoOrders.length, 36)
})
test('monthly and country totals reconcile with the same filtered rows', () => {
  const rows = filterDemoOrders(demoOrders, 'all', 'Germany')
  for (const field of ['month', 'country']) {
    assert.equal(
      aggregateRevenue(rows, field).reduce((sum, p) => sum + p.valuePence, 0),
      summarizeOrders(rows).revenuePence,
    )
  }
  assert.equal(aggregateRevenue(rows, 'month').length, 6)
})
test('empty input never invents an average or chart values', () => {
  assert.deepEqual(summarizeOrders([]), {
    revenuePence: 0,
    orderCount: 0,
    customerCount: 0,
    averageOrderPence: null,
  })
  assert.deepEqual(aggregateRevenue([], 'month'), [])
})
test('currency formatting uses GBP with two decimal places', () => {
  assert.equal(formatGBP(123456), '£1,234.56')
})
