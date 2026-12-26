import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import Products from '../src/pages/products'
import { demoDataset, demoWindow, fixture } from './fixtures/live-data'

let client: QueryClient
const reply = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'X-Request-ID': 'product-test' } })
function productFixture(url: URL) {
  if (!url.pathname.endsWith('/analytics/products')) return fixture(url)
  const original = fixture(url) as {
    items: {
      product_id: string
      name: string
      category: string
      metrics: Record<string, string | number>
    }[]
  }
  return {
    ...original,
    limit: Number(url.searchParams.get('limit')),
    truncated: false,
    items: original.items.length
      ? [
          ...original.items,
          {
            ...original.items[0],
            product_id: 'P002',
            name: 'Returned mug',
            category: 'Kitchen',
            metrics: {
              ...original.items[0].metrics,
              gross_sales: '0.0000',
              return_amount: '10.2500',
              net_revenue: '-10.2500',
              units_sold: '0',
              units_returned: '1',
              net_units: '-1',
              sale_orders: 0,
            },
          },
        ]
      : [],
  }
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => reply(productFixture(new URL(input)))),
  )
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
function mount() {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Products />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
async function choose() {
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function range() {
  fireEvent.change(screen.getByLabelText(/Start date/), { target: { value: demoWindow.start } })
  fireEvent.change(screen.getByLabelText(/End date/), { target: { value: demoWindow.end } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
}
const table = () => screen.getByRole('table', { name: 'Product performance' })
describe('Products workspace', () => {
  it('requires dataset and valid explicit date window before fetching products', async () => {
    mount()
    await choose()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter valid start and end dates')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
  it('shows signed exact values, subset KPIs and product detail', async () => {
    mount()
    await choose()
    range()
    expect(await screen.findByRole('table', { name: 'Product performance' })).toHaveTextContent(
      '−GBP 10.2500',
    )
    expect(screen.getByText('GBP 0.0000', { selector: '.riq-metric-value' })).toBeInTheDocument()
    fireEvent.click(within(table()).getByRole('button', { name: 'Returned mug' }))
    expect(screen.getByText('Net revenue: −GBP 10.2500')).toBeInTheDocument()
    expect(within(table()).getByRole('button', { name: 'Returned mug' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
  it('filters returned products locally and clears stale detail', async () => {
    mount()
    await choose()
    range()
    await screen.findByRole('table', { name: 'Product performance' })
    fireEvent.click(within(table()).getByRole('button', { name: 'Cotton tote' }))
    fireEvent.change(screen.getByLabelText('Search returned products'), {
      target: { value: 'mug' },
    })
    expect(table()).not.toHaveTextContent('Cotton tote')
    expect(screen.queryByRole('heading', { name: 'Product details' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Accessories' } })
    expect(screen.getByText('No matching products')).toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
  })
  it('applies limit and country only on submit, then handles empty scope', async () => {
    mount()
    await choose()
    range()
    await screen.findByRole('table', { name: 'Product performance' })
    fireEvent.change(screen.getByLabelText('Product limit'), { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: 'Nowhere' } })
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(await screen.findByText('No product activity')).toBeInTheDocument()
    const url = new URL(String(vi.mocked(fetch).mock.calls.at(-1)?.[0]))
    expect(url.searchParams.get('limit')).toBe('100')
    expect(url.searchParams.get('country')).toBe('Nowhere')
    expect(screen.queryByRole('table', { name: 'Product performance' })).not.toBeInTheDocument()
  })
  it('recovers from API failure without displaying fake data', async () => {
    let unavailable = true
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return unavailable && url.pathname.endsWith('/products')
        ? reply({}, 503)
        : reply(productFixture(url))
    })
    mount()
    await choose()
    range()
    expect(await screen.findByText('Request ID: product-test')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Product performance' })).not.toBeInTheDocument()
    unavailable = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('table', { name: 'Product performance' })).toBeInTheDocument()
  })
  it('clears results on dataset deselection', async () => {
    mount()
    await choose()
    range()
    await screen.findByRole('table', { name: 'Product performance' })
    fireEvent.change(screen.getByLabelText('Imported dataset'), { target: { value: '' } })
    expect(screen.queryByRole('region', { name: 'Product results' })).not.toBeInTheDocument()
    expect(screen.getByText('Choose a dataset', { selector: 'h3' })).toBeInTheDocument()
  })
  it('does not request products for another dataset before a new submit', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return reply(
        url.pathname.endsWith('/datasets')
          ? {
              items: [
                demoDataset,
                { ...demoDataset, id: '2', slug: 'other-demo', name: 'Other Demo' },
              ],
              next_cursor: null,
            }
          : productFixture(url),
      )
    })
    mount()
    await choose()
    range()
    await screen.findByRole('table', { name: 'Product performance' })
    fireEvent.change(screen.getByLabelText('Imported dataset'), { target: { value: 'other-demo' } })
    expect(screen.queryByRole('region', { name: 'Product results' })).not.toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
  })
})
