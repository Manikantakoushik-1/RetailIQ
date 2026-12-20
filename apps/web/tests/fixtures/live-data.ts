export const demoDataset = {
  id: '1',
  slug: 'retail-demo',
  name: 'Fictional Retail Demo',
  currency: 'GBP',
  source_timezone: 'Europe/London',
  created_at: '2025-01-01T00:00:00Z',
}
export const demoWindow = {
  start: '2025-01-01',
  end: '2025-01-04',
  country: '',
  granularity: 'day' as const,
}
const metric = (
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
export const totals = metric('39.0000', '10.2500', '28.7500', 2, 1, 4, '6', '1', '5')
const empty = metric('0.0000', '0.0000', '0.0000', 0, 0, 0, '0', '0', '0')
export function fixture(url: URL): unknown {
  const path = url.pathname
  const params = url.searchParams
  if (path.endsWith('/status')) return { service: 'RetailIQ', version: '0.1.0', status: 'ok' }
  if (path.endsWith('/datasets')) return { items: [demoDataset], next_cursor: null }
  if (path.endsWith('/import-batches'))
    return {
      items: [
        {
          id: '1',
          status: 'succeeded',
          row_count: 5,
          accepted_rows: 4,
          rejected_rows: 0,
          duplicate_rows: 1,
          created_at: '2025-01-03T00:00:00Z',
          completed_at: '2025-01-03T00:01:00Z',
        },
      ],
      next_cursor: null,
    }
  if (path.endsWith('/transactions')) {
    const order = (id: string, kind: 'sale' | 'return', net: string) => ({
      id,
      order_id: kind === 'sale' ? 'O' + id : 'R' + id,
      ordered_at: '2025-01-03T00:00:00Z',
      kind,
      country: 'United Kingdom',
      anonymous: false,
      item_count: 1,
      total_quantity: '1',
      gross_amount: net.replace('-', ''),
      net_amount: net,
      currency: 'GBP',
    })
    const kind = params.get('kind')
    if (kind === 'return') return { items: [order('001', 'return', '-10.2500')], next_cursor: null }
    if (params.get('cursor')) return { items: [order('002', 'sale', '13.5000')], next_cursor: null }
    return { items: [order('001', 'sale', '25.5000')], next_cursor: 'opaque+/=' }
  }
  const country = params.get('country')
  const noData = country === 'Nowhere'
  const scope = {
    dataset_slug: demoDataset.slug,
    currency: 'GBP',
    start: params.get('start'),
    end: params.get('end'),
    country,
    timezone: 'UTC',
  }
  if (path.endsWith('/summary'))
    return {
      ...scope,
      metrics: noData ? empty : totals,
      average_sale_order_value: noData ? null : '19.5000',
    }
  if (path.endsWith('/series'))
    return {
      ...scope,
      granularity: params.get('granularity'),
      points: noData
        ? []
        : [
            {
              bucket_start: '2025-01-01',
              metrics: metric('25.5000', '0.0000', '25.5000', 1, 0, 2, '3', '0', '3'),
            },
            {
              bucket_start: '2025-01-02',
              metrics: metric('13.5000', '0.0000', '13.5000', 1, 0, 1, '3', '0', '3'),
            },
            {
              bucket_start: '2025-01-03',
              metrics: metric('0.0000', '10.2500', '-10.2500', 0, 1, 1, '0', '1', '-1'),
            },
          ],
    }
  if (path.endsWith('/countries'))
    return {
      ...scope,
      limit: 10,
      truncated: false,
      items: noData ? [] : [{ country: 'United Kingdom', metrics: totals }],
    }
  if (path.endsWith('/products'))
    return {
      ...scope,
      limit: 10,
      truncated: true,
      items: noData
        ? []
        : [
            {
              product_id: 'P001',
              name: 'Cotton tote',
              category: 'Accessories',
              metrics: metric('20.5000', '10.2500', '10.2500', 1, 1, 2, '2', '1', '1'),
            },
          ],
    }
  if (path.endsWith('/customers'))
    return {
      ...scope,
      identified_sale_customers: noData ? 0 : 1,
      repeat_sale_customers: 0,
      sale_orders_with_customer: noData ? 0 : 1,
      anonymous_sale_orders: noData ? 0 : 1,
      repeat_customer_rate: noData ? null : '0.0000',
    }
  throw new Error('Unexpected fixture URL')
}
