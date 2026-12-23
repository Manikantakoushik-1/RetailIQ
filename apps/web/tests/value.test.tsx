import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Value from '../src/pages/value'
import { valueFixture, firstId } from './fixtures/value'

let client: QueryClient
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'X-Request-ID': 'value-test' } })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => reply(valueFixture(new URL(input)))),
  )
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
async function mount() {
  render(
    <QueryClientProvider client={client}>
      <Value />
    </QueryClientProvider>,
  )
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
async function score() {
  fireEvent.change(await screen.findByLabelText('Prediction cutoff (UTC)'), {
    target: { value: '2025-12-01' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Forecast customers' }))
}
describe('value workspace', () => {
  it('shows the honest no-model state', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      reply(
        String(input).endsWith('/value/model')
          ? { model: null }
          : valueFixture(new URL(String(input))),
      ),
    )
    await mount()
    expect(await screen.findByText('No active model')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Forecast customers' })).not.toBeInTheDocument()
  })
  it('shows synthetic provenance, test metrics, explicit paginated predictions', async () => {
    await mount()
    expect(await screen.findByText(/Synthetic demonstration/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Test MAE' })).toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/predictions'))).toBe(
      false,
    )
    await score()
    const table = await screen.findByRole('table', { name: 'Customer spending forecasts' })
    expect(within(table).getAllByRole('row')).toHaveLength(26)
    expect(table).toHaveTextContent(firstId)
    expect(table).toHaveTextContent('−GBP 1.1000')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('#' + (BigInt(firstId) + 25n))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear results' }))
    expect(
      screen.queryByRole('table', { name: 'Customer spending forecasts' }),
    ).not.toBeInTheDocument()
  })
  it('handles model swap without mixing versions', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/predictions')
        ? reply({}, 409)
        : reply(valueFixture(new URL(String(input)))),
    )
    await mount()
    await score()
    expect(await screen.findByText('Active model changed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload model' })).toBeInTheDocument()
  })
  it('rejects a pre-observation cutoff before network request', async () => {
    await mount()
    fireEvent.change(await screen.findByLabelText('Prediction cutoff (UTC)'), {
      target: { value: '2025-09-30' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Forecast customers' }))
    expect(screen.getByRole('alert')).toHaveTextContent('on or after')
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/predictions'))).toBe(
      false,
    )
  })
})
