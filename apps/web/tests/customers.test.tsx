import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import Customers from '../src/pages/customers'
import { customerFixture, firstId, secondPageId } from './fixtures/customers'

let client: QueryClient
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'X-Request-ID': 'customer-test' } })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => reply(customerFixture(new URL(input)))),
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
        <Customers />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
async function select() {
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function apply() {
  fireEvent.change(screen.getByLabelText(/Start date/), { target: { value: '2025-01-01' } })
  fireEvent.change(screen.getByLabelText(/End date/), {
    target: { value: '2025-01-04' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
}
const results = () => screen.getByRole('region', { name: 'Customer intelligence results' })
describe('Customer intelligence workspace', () => {
  it('requires valid explicit scope before data reads', async () => {
    mount()
    await select()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter valid start and end dates')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('renders whole-cohort metrics, exact amounts, and 25 customer rows', async () => {
    mount()
    await select()
    apply()
    expect(await within(results()).findByText('GBP 183.9500')).toBeInTheDocument()
    const table = await screen.findByRole('table', { name: 'Scored customers' })
    expect(within(table).getAllByRole('row')).toHaveLength(26)
    expect(table).toHaveTextContent(firstId)
    expect(table).toHaveTextContent('−GBP 1.1000')
  })
  it('filters by segment from chart and resets page cursor', async () => {
    mount()
    await select()
    apply()
    await screen.findByRole('table', { name: 'Scored customers' })
    const region = within(results())
    fireEvent.click(region.getByRole('button', { name: 'Next' }))
    expect(await region.findByText('#' + secondPageId)).toBeInTheDocument()
    expect(region.getByText('Page 2')).toBeInTheDocument()
    const button = await region.findByRole('button', { name: /Recent repeat.*13/ })
    fireEvent.click(button)
    expect(region.getByLabelText('Segment filter')).toHaveValue('recent_repeat')
    expect(region.getByText('Page 1')).toBeInTheDocument()
    expect(
      (await region.findByRole('table', { name: 'Scored customers' })).querySelectorAll('tbody tr'),
    ).toHaveLength(13)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/summary')),
    ).toHaveLength(1)
  })
  it('opens a profile on demand with exact data and closes it', async () => {
    mount()
    await select()
    apply()
    const trigger = await screen.findByRole('button', {
      name: 'View profile for customer ' + firstId,
    })
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('/profile'))).toBe(false)
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Customer #' + firstId })
    expect(await within(dialog).findByText('Cotton tote')).toBeInTheDocument()
    expect(within(dialog).getByText('First sale (UTC)')).toBeInTheDocument()
    expect(within(dialog).getByText('−GBP 10.2500')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close customer profile' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('empty filter and empty scope stay explicit', async () => {
    mount()
    await select()
    apply()
    await screen.findByRole('table', { name: 'Scored customers' })
    fireEvent.change(screen.getByLabelText('Segment filter'), { target: { value: 'champions' } })
    expect(await screen.findByText('No customers on this page')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: 'Nowhere' } })
    expect(screen.queryByText('No eligible customers')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(await screen.findByText('No eligible customers')).toBeInTheDocument()
    expect(screen.getByLabelText('Segment filter')).toHaveValue('')
  })
  it('recovers from a failed profile without replacing the table', async () => {
    let fail = true
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return fail && url.pathname.endsWith('/profile')
        ? reply({}, 503)
        : reply(customerFixture(url))
    })
    mount()
    await select()
    apply()
    fireEvent.click(
      await screen.findByRole('button', { name: 'View profile for customer ' + firstId }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Request ID: customer-test')).toBeInTheDocument()
    fail = false
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    expect(await within(dialog).findByText('Cotton tote')).toBeInTheDocument()
  })
  it('clears all applied results when user clears filters', async () => {
    mount()
    await select()
    apply()
    await screen.findByRole('table', { name: 'Scored customers' })
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(
      screen.queryByRole('region', { name: 'Customer intelligence results' }),
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Start date/)).toHaveValue('')
  })
})
