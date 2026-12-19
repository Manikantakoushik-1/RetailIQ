export type Country = 'United Kingdom' | 'France' | 'Germany'
export type DemoOrder = {
  id: string
  customer: string
  country: Country
  month: string
  revenuePence: number
}
export type ChartPoint = { label: string; valuePence: number }
export const months = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06'] as const
export const countries: readonly Country[] = ['United Kingdom', 'France', 'Germany']

// Deterministic, fictional data. No imported records or ML predictions.
export const demoOrders: DemoOrder[] = months.flatMap((month, m) =>
  Array.from({ length: 6 }, (_, i) => {
    const customerIndex = (m * 6 + i) % 12
    return {
      id: `DEMO-${String(m * 6 + i + 1).padStart(3, '0')}`,
      customer: `C-${String(customerIndex + 1).padStart(3, '0')}`,
      country: countries[customerIndex % countries.length],
      month,
      revenuePence: 12500 + m * 2200 + i * 1700 + ((m + i) % 3) * 900,
    }
  }),
)

export function filterDemoOrders(orders: readonly DemoOrder[], month: string, country: string) {
  return orders.filter(
    (row) =>
      (month === 'all' || row.month === month) && (country === 'all' || row.country === country),
  )
}

export function summarizeOrders(orders: readonly DemoOrder[]) {
  const revenuePence = orders.reduce((sum, order) => sum + order.revenuePence, 0)
  return {
    revenuePence,
    orderCount: orders.length,
    customerCount: new Set(orders.map((order) => order.customer)).size,
    averageOrderPence: orders.length ? Math.round(revenuePence / orders.length) : null,
  }
}

export function aggregateRevenue(
  orders: readonly DemoOrder[],
  field: 'month' | 'country',
): ChartPoint[] {
  const totals = new Map<string, number>()
  for (const order of orders) {
    const key = order[field]
    totals.set(key, (totals.get(key) ?? 0) + order.revenuePence)
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, valuePence]) => ({ label, valuePence }))
}

const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })
export function formatGBP(pence: number) {
  return currency.format(pence / 100)
}
