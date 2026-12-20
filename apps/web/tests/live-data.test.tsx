import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import LiveAnalytics from '../src/pages/live-analytics'
import DataImports from '../src/pages/data-imports'
import { demoWindow, fixture } from './fixtures/live-data'

let client: QueryClient
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'X-Request-ID': 'live-test' } })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => reply(fixture(new URL(input)))),
  )
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
function mount(page: 'analytics' | 'imports' = 'analytics') {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page === 'analytics' ? <LiveAnalytics /> : <DataImports />}</MemoryRouter>
    </QueryClientProvider>,
  )
}
async function choose() {
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function range(start = demoWindow.start, end = demoWindow.end) {
  fireEvent.change(screen.getByLabelText(/Start date/), { target: { value: start } })
  fireEvent.change(screen.getByLabelText(/End date/), { target: { value: end } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
}
const result = () => screen.getByRole('region', { name: 'Analytics results' })
describe('Live data workspace', () => {
  it('waits for an explicit valid date range before requesting analytics', async () => {
    mount()
    await choose()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter valid start and end dates')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
  it('renders real contract KPI values, negative returns and exact chart data', async () => {
    mount()
    await choose()
    range()
    expect((await within(result()).findAllByText('GBP 28.7500'))[0]).toBeInTheDocument()
    expect(within(result()).getByText('GBP 19.5000')).toBeInTheDocument()
    expect(within(result()).getAllByText('−GBP 10.2500')[0]).toBeInTheDocument()
    expect(
      within(result()).getByText('Top 10 products only; other products omitted.'),
    ).toBeInTheDocument()
    expect(within(result()).getByText('0.00%')).toBeInTheDocument()
  })
  it('applies filters only on submit and shows an explicit empty result', async () => {
    mount()
    await choose()
    range()
    await within(result()).findAllByText('GBP 28.7500')
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: 'Nowhere' } })
    expect(within(result()).getAllByText('GBP 28.7500')[0]).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(await within(result()).findByText('No transactions in this window')).toBeInTheDocument()
    expect(within(result()).queryByText('GBP 28.7500')).not.toBeInTheDocument()
  })
  it('hides failed data and recovers using Retry', async () => {
    let unavailable = true
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return unavailable && url.pathname.endsWith('/summary') ? reply({}, 503) : reply(fixture(url))
    })
    mount()
    await choose()
    range()
    expect(await within(result()).findByText('Data unavailable')).toBeInTheDocument()
    expect(within(result()).getByText('Request ID: live-test')).toBeInTheDocument()
    expect(within(result()).queryByText('GBP 28.7500')).not.toBeInTheDocument()
    unavailable = false
    fireEvent.click(within(result()).getByRole('button', { name: 'Retry' }))
    expect((await within(result()).findAllByText('GBP 28.7500'))[0]).toBeInTheDocument()
  })
  it('clears result when filters are cleared', async () => {
    mount()
    await choose()
    range()
    await within(result()).findAllByText('GBP 28.7500')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.queryByRole('region', { name: 'Analytics results' })).not.toBeInTheDocument()
  })
  it('shows an empty catalog rather than substituting demo data', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(reply({ items: [], next_cursor: null }))
    mount()
    expect(await screen.findByText('No datasets on this page')).toBeInTheDocument()
    expect(screen.queryByLabelText('Imported dataset')).not.toBeInTheDocument()
  })
  it('reads batch history and uses opaque server pagination for transactions', async () => {
    mount('imports')
    await choose()
    expect(await screen.findByText('succeeded')).toBeInTheDocument()
    expect(await screen.findByText('O001')).toBeInTheDocument()
    const tableCard = screen.getByRole('region', {
      name: 'Imported transactions scroll area',
    }).parentElement!
    fireEvent.click(within(tableCard).getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('O002')).toBeInTheDocument()
    expect(screen.queryByText('O001')).not.toBeInTheDocument()
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(
          ([url]) => new URL(String(url)).searchParams.get('cursor') === 'opaque+/=',
        ),
    ).toBe(true)
    fireEvent.change(screen.getByLabelText('Order type'), { target: { value: 'return' } })
    expect(await screen.findByText('R001')).toBeInTheDocument()
    expect(screen.getByText('−GBP 10.2500')).toBeInTheDocument()
    const last = new URL(String(vi.mocked(fetch).mock.calls.at(-1)?.[0]))
    expect(last.searchParams.get('cursor')).toBeNull()
    expect(last.searchParams.get('kind')).toBe('return')
  })
})
