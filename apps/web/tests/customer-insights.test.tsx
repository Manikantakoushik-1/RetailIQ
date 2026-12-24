import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CustomerInsights } from '../src/components/customers/customer-insights'
import { demoDataset } from './fixtures/live-data'
import { firstId } from './fixtures/customers'
import { insightFixture } from './fixtures/customer-insights'

let client: QueryClient
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'X-Request-ID': 'insight-test' } })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => response(insightFixture(new URL(input)))),
  )
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
function mount(cutoff = '2025-12-04') {
  render(
    <QueryClientProvider client={client}>
      <CustomerInsights dataset={demoDataset} id={firstId} cutoff={cutoff} />
    </QueryClientProvider>,
  )
}
describe('customer model insights', () => {
  it('does not query before explicit activation; loads independent models and direct results', async () => {
    mount()
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Load intelligence' }))
    expect(await screen.findByText('70.0%')).toBeInTheDocument()
    expect(await screen.findByText('£40.50')).toBeInTheDocument()
    expect(
      await screen.findByRole('table', { name: 'Recommended products for this customer' }),
    ).toBeInTheDocument()
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).includes('/customers/' + firstId + '/')),
    ).toHaveLength(3)
  })
  it('handles a missing model without hiding other panels', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      response(
        String(input).endsWith('/value/model')
          ? { model: null }
          : insightFixture(new URL(String(input))),
      ),
    )
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Load intelligence' }))
    expect(
      await screen.findByText('No active customer value model for this dataset.'),
    ).toBeInTheDocument()
    expect(await screen.findByText('70.0%')).toBeInTheDocument()
  })
  it('prevents temporal leakage for an earlier profile', async () => {
    mount('2025-01-04')
    fireEvent.click(screen.getByRole('button', { name: 'Load intelligence' }))
    expect(await screen.findByText(/Recommendation snapshot is later/)).toBeInTheDocument()
    expect(await screen.findByText(/predates the active churn model/)).toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/customers/'))).toBe(
      false,
    )
  })
  it('handles model conflict independently and refreshes model', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/customers/') && String(input).includes('/churn?')
        ? response({}, 409)
        : response(insightFixture(new URL(String(input)))),
    )
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Load intelligence' }))
    expect(await screen.findByText(/active model changed/)).toBeInTheDocument()
    expect(await screen.findByText('£40.50')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh churn risk' })).toBeEnabled()
  })
})
