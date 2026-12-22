import { segments } from '../../src/lib/customer-client.ts'
import { demoDataset, demoWindow, fixture } from './live-data.ts'

export const customerWindow = { start: demoWindow.start, end: demoWindow.end, country: '' }
const m = (
  gross: string,
  returns: string,
  net: string,
  sales: number,
  refunds: number,
  lines: number,
  sold: string,
  returned: string,
  units: string,
) => ({
  gross_sales: gross,
  return_amount: returns,
  net_revenue: net,
  sale_orders: sales,
  return_orders: refunds,
  transactions: sales + refunds,
  line_items: lines,
  units_sold: sold,
  units_returned: returned,
  net_units: units,
})
const zero = m('0.0000', '0.0000', '0.0000', 0, 0, 0, '0', '0', '0')
export const firstId = '9007199254740993'
export const secondPageId = (BigInt(firstId) + 25n).toString()
const item = (i: number) => {
  const older = i < 13
  return {
    customer_id: (BigInt(firstId) + BigInt(i)).toString(),
    first_sale_date: older ? '2025-01-01' : '2025-01-02',
    last_sale_date: older ? '2025-01-01' : '2025-01-03',
    rfm: {
      recency_days: older ? 3 : 1,
      frequency: older ? 1 : 2,
      monetary: older ? '15.2500' : '-1.1000',
    },
    metrics: older
      ? m('25.5000', '10.2500', '15.2500', 1, 1, 3, '3', '1', '2')
      : m('3.4000', '4.5000', '-1.1000', 2, 1, 3, '2', '1', '1'),
    average_sale_order_value: older ? '25.5000' : '1.7000',
    scores: older
      ? { recency: 2, frequency: 2, monetary: 4, total: 8, code: '224' }
      : { recency: 4, frequency: 4, monetary: 2, total: 10, code: '442' },
    segment: older ? 'less_recent_high_value' : 'recent_repeat',
    cohort_size: 26,
  }
}
export function customerFixture(url: URL): unknown {
  if (!url.pathname.includes('/customer-segments')) return fixture(url)
  const params = url.searchParams
  const empty = params.get('country') === 'Nowhere'
  const scope = {
    dataset_slug: demoDataset.slug,
    currency: 'GBP',
    start: params.get('start'),
    end: params.get('end'),
    country: params.get('country'),
    timezone: 'UTC',
    feature_version: 'rfm-v1',
    scoring_version: 'rfm-midrank-v1',
  }
  if (url.pathname.endsWith('/summary'))
    return {
      ...scope,
      cohort_size: empty ? 0 : 26,
      sale_orders: empty ? 0 : 39,
      net_revenue: empty ? '0.0000' : '183.9500',
      segments: segments.map((segment) => ({
        segment,
        customer_count:
          !empty && ['less_recent_high_value', 'recent_repeat'].includes(segment) ? 13 : 0,
        sale_orders: empty
          ? 0
          : segment === 'less_recent_high_value'
            ? 13
            : segment === 'recent_repeat'
              ? 26
              : 0,
        net_revenue: empty
          ? '0.0000'
          : segment === 'less_recent_high_value'
            ? '198.2500'
            : segment === 'recent_repeat'
              ? '-14.3000'
              : '0.0000',
      })),
    }
  if (url.pathname.endsWith('/profile')) {
    const id = url.pathname.split('/').at(-2)!
    const i = Number(BigInt(id) - BigInt(firstId))
    const customer = item(i)
    const daily =
      i < 13
        ? [
            m('25.5000', '0.0000', '25.5000', 1, 0, 2, '3', '0', '3'),
            zero,
            m('0.0000', '10.2500', '-10.2500', 0, 1, 1, '0', '1', '-1'),
          ]
        : [
            zero,
            m('0.4000', '0.0000', '0.4000', 1, 0, 1, '1', '0', '1'),
            m('3.0000', '4.5000', '-1.5000', 1, 1, 2, '1', '1', '0'),
          ]
    return {
      ...scope,
      customer,
      activity: daily.map((metrics, index) => ({ bucket_start: `2025-01-0${index + 1}`, metrics })),
      products:
        i < 13
          ? [
              {
                product_id: 'P001',
                name: 'Cotton tote',
                category: 'Accessories',
                metrics: m('20.5000', '10.2500', '10.2500', 1, 1, 2, '2', '1', '1'),
              },
              {
                product_id: 'P002',
                name: 'Notebook',
                category: 'Stationery',
                metrics: m('5.0000', '0.0000', '5.0000', 1, 0, 1, '1', '0', '1'),
              },
            ]
          : [
              {
                product_id: 'P003',
                name: 'Pen set',
                category: 'Stationery',
                metrics: customer.metrics,
              },
            ],
      products_truncated: false,
    }
  }
  const segment = params.get('segment')
  const rows = empty
    ? []
    : Array.from({ length: 26 }, (_, i) => item(i)).filter(
        (row) => !segment || row.segment === segment,
      )
  const offset = params.get('cursor') ? 25 : 0
  return {
    ...scope,
    segment,
    limit: 25,
    items: rows.slice(offset, offset + 25),
    next_cursor: rows.length > offset + 25 ? 'phase3_cursor_2' : null,
  }
}
