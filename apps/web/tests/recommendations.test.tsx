import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Recommendations from '../src/pages/recommendations'
import { recFixture } from './fixtures/recommendations'

let client: QueryClient
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => reply(recFixture(new URL(input)))),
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
      <Recommendations />
    </QueryClientProvider>,
  )
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
describe('recommendation workspace', () => {
  it('shows evaluation and navigates from popular to affinity', async () => {
    await mount()
    expect(await screen.findByText(/Synthetic demonstration/)).toBeInTheDocument()
    expect(await screen.findByText('Pour-over brewer')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Explore related products for Pour-over brewer' }),
    )
    expect(await screen.findByText('Coffee filters')).toBeInTheDocument()
    expect(screen.getByText('1.25×')).toBeInTheDocument()
  })
  it('uses exact internal customer identifiers', async () => {
    await mount()
    await screen.findByText('Pour-over brewer')
    fireEvent.change(screen.getByLabelText('Recommendation mode'), {
      target: { value: 'customer' },
    })
    fireEvent.change(screen.getByLabelText('Internal customer ID'), {
      target: { value: '9007199254740993' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Show recommendations' }))
    expect(await screen.findByText('Personalized ranking')).toBeInTheDocument()
    expect(
      vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('customer_id=9007199254740993')),
    ).toBe(true)
  })
  it('does not fabricate a missing model', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      reply(
        String(input).endsWith('/recommendations/model')
          ? { model: null }
          : recFixture(new URL(String(input))),
      ),
    )
    await mount()
    expect(await screen.findByText('No active model')).toBeInTheDocument()
    expect(screen.queryByText('Product discovery')).not.toBeInTheDocument()
  })
  it('handles version conflict', async () => {
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).includes('/rank?') ? reply({}, 409) : reply(recFixture(new URL(String(input)))),
    )
    await mount()
    expect(await screen.findByText('Active model changed')).toBeInTheDocument()
  })
  it('rejects invalid customer context', async () => {
    await mount()
    await screen.findByText('Pour-over brewer')
    fireEvent.change(screen.getByLabelText('Recommendation mode'), {
      target: { value: 'customer' },
    })
    fireEvent.change(screen.getByLabelText('Internal customer ID'), { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Show recommendations' }))
    expect(screen.getByRole('alert')).toHaveTextContent('valid internal ID')
  })
})
