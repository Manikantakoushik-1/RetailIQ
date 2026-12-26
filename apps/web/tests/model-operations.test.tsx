import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import ModelOperations from '../src/pages/model-operations'
import { inventoryFixture, monitoringFixture, shiftFixture } from './fixtures/model-operations'

let client: QueryClient
const reply = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'X-Request-ID': 'monitoring-test' } })
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => reply(monitoringFixture(new URL(url)))),
  )
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
async function mount() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ModelOperations />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function diagnosticRequests() {
  return vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/feature-shift'))
}
async function compare() {
  fireEvent.click(await screen.findByRole('button', { name: 'Compare features' }))
}
describe('model operations', () => {
  it('renders baseline comparison and synthetic provenance without scoring automatically', async () => {
    await mount()
    const table = await screen.findByRole('table', {
      name: 'Churn intelligence baseline comparison',
    })
    expect(within(table).getByText('0.190')).toBeInTheDocument()
    expect(screen.getAllByText('Verified artifact')).toHaveLength(3)
    expect(screen.getAllByText(/Synthetic demonstration/)).toHaveLength(3)
    expect(diagnosticRequests()).toHaveLength(0)
  })
  it('runs version-pinned diagnostic on demand and clears it on changed cutoff', async () => {
    await mount()
    await compare()
    const table = await screen.findByRole('table', { name: 'Feature mean shift' })
    expect(table).toHaveTextContent('Recency (days)')
    expect(table).toHaveTextContent('+1.000')
    expect(diagnosticRequests()).toHaveLength(1)
    fireEvent.change(screen.getByLabelText(/Diagnostic cutoff/), {
      target: { value: '2025-12-02' },
    })
    expect(screen.queryByRole('table', { name: 'Feature mean shift' })).not.toBeInTheDocument()
    await compare()
    expect(screen.getByRole('alert')).toHaveTextContent('latest recorded event boundary')
    expect(diagnosticRequests()).toHaveLength(1)
  })
  it('isolates corrupt artifact and unavailable models', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      reply(
        String(url).endsWith('/model-monitoring')
          ? {
              ...inventoryFixture,
              churn: { state: 'unavailable', model: null },
              recommendations: { state: 'not_active', model: null },
            }
          : monitoringFixture(new URL(String(url))),
      ),
    )
    await mount()
    expect(await screen.findByText('Artifact inspection failed')).toBeInTheDocument()
    expect(screen.getByText('Not activated for this dataset')).toBeInTheDocument()
    expect(screen.getByLabelText('Diagnostic model')).toHaveValue('value')
  })
  it('reports cohort refusal without showing fabricated drift', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      reply(
        String(url).includes('/feature-shift')
          ? {
              ...shiftFixture,
              status: 'cohort_limit_exceeded',
              cohort_size: 20001,
              features: [],
            }
          : monitoringFixture(new URL(String(url))),
      ),
    )
    await mount()
    await compare()
    expect(await screen.findByText('Cohort exceeds diagnostic budget')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Feature mean shift' })).not.toBeInTheDocument()
  })
  it('detects active-model swap', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes('/feature-shift')
        ? reply({}, 409)
        : reply(monitoringFixture(new URL(String(url)))),
    )
    await mount()
    await compare()
    expect(await screen.findByText('Active model changed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload inventory' })).toBeInTheDocument()
  })
  it('handles failed inventory and retry', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith('/model-monitoring')
        ? reply({}, 503)
        : reply(monitoringFixture(new URL(String(url)))),
    )
    await mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('Request ID: monitoring-test')
    vi.mocked(fetch).mockImplementation(async (url) =>
      reply(monitoringFixture(new URL(String(url)))),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(
      await screen.findByRole('table', { name: 'Churn intelligence baseline comparison' }),
    ).toBeInTheDocument()
  })
})
