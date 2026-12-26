import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import BusinessInsights from '../src/pages/business-insights'
import { insightFixture, businessFixture, insightWindow } from './fixtures/business-insights'

let queryClient: QueryClient
const reply = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'X-Request-ID': 'insight-test' } })
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => reply(businessFixture(new URL(url)))),
  )
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})
async function mount() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <BusinessInsights />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function setDates() {
  fireEvent.change(screen.getByLabelText(/Start date/), {
    target: { value: insightWindow.start },
  })
  fireEvent.change(screen.getByLabelText(/End date/), {
    target: { value: insightWindow.end },
  })
}
function generate() {
  fireEvent.click(screen.getByRole('button', { name: 'Generate brief' }))
}
const requests = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/business-insights'))

describe('business insights', () => {
  it('generates one scoped decision brief on demand and renders explainable evidence', async () => {
    await mount()
    setDates()
    expect(requests()).toHaveLength(0)
    generate()
    const evidence = await screen.findByRole('table', { name: 'Revenue evidence' })
    expect(within(evidence).getByText('GBP 80.0000')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Investigate revenue decline' })).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Review customers flagged by the model' }),
    ).toBeVisible()
    expect(screen.getByText('Synthetic demonstration')).toBeVisible()
    expect(requests()).toHaveLength(1)
  })
  it('does not fetch on invalid comparison boundary', async () => {
    await mount()
    fireEvent.change(screen.getByLabelText(/Start date/), { target: { value: '1900-01-01' } })
    fireEvent.change(screen.getByLabelText(/End date/), {
      target: { value: '1900-01-02' },
    })
    generate()
    expect(screen.getByRole('alert')).toHaveTextContent('preceding equal-length window')
    expect(requests()).toHaveLength(0)
  })
  it('clears stale brief on filter change; missing data is explicit', async () => {
    await mount()
    setDates()
    generate()
    await screen.findByRole('table', { name: 'Revenue evidence' })
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: 'Nowhere' } })
    expect(screen.queryByRole('table', { name: 'Revenue evidence' })).not.toBeInTheDocument()
    generate()
    expect(await screen.findByText('No matching transaction activity')).toBeVisible()
    expect(screen.getByText('Country-filtered report')).toBeVisible()
    expect(screen.queryByText('Synthetic demonstration')).not.toBeInTheDocument()
  })
  it('shows business evidence if model inspection failed', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      reply(
        String(url).endsWith('end=2025-12-01')
          ? {
              ...insightFixture,
              churn: { state: 'unavailable', cohort_size: null, evidence: null },
              signals: insightFixture.signals.filter((c) => c !== 'review_model_risk'),
            }
          : businessFixture(new URL(String(url))),
      ),
    )
    await mount()
    setDates()
    generate()
    expect(await screen.findByText('Artifact inspection failed')).toBeVisible()
    expect(screen.getByRole('table', { name: 'Revenue evidence' })).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Review customers flagged by the model' }),
    ).not.toBeInTheDocument()
  })
  it('reports safe errors and recovers using retry', async () => {
    let fail = true
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).includes('/business-insights') && fail)
        return reply({ error: 'unavailable' }, 503)
      return reply(businessFixture(new URL(String(url))))
    })
    await mount()
    setDates()
    generate()
    expect(await screen.findByRole('alert')).toHaveTextContent('database is unavailable')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('table', { name: 'Revenue evidence' })).toBeVisible()
  })
})
