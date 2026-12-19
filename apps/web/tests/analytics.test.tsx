import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from '../src/app'
import { ThemeProvider } from '../src/lib/theme-provider'
import AnalyticsPlayground from '../src/pages/analytics-playground'
import {
  demoOrders,
  filterDemoOrders,
  formatGBP,
  summarizeOrders,
  type ChartPoint,
} from '../src/lib/analytics-demo'

// The browser renderer is verified manually; JSDOM does not implement real layout.
vi.mock('@/components/analytics/revenue-chart', () => ({
  RevenueChart: ({ title, points }: { title: string; points: ChartPoint[] }) => (
    <section>
      <h2>{title}</h2>
      <p>{points.length} chart values</p>
    </section>
  ),
}))
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function orderTable() {
  return within(screen.getByRole('table', { name: 'Demo orders — fictional demo records' }))
}
function orderIds() {
  return orderTable()
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent)
}

describe('Analytics playground', () => {
  it('renders the synthetic data warning and reconciled KPIs', () => {
    render(<AnalyticsPlayground />)
    expect(screen.getByText('Synthetic demo data')).toBeInTheDocument()
    expect(screen.getByText('£8,334.00')).toBeInTheDocument()
    expect(screen.getByText('£231.50')).toBeInTheDocument()
    expect(screen.getByText('36 matching orders · Page 1 of 8')).toBeInTheDocument()
  })
  it('applies month and country filters to KPIs, chart inputs and table', () => {
    render(<AnalyticsPlayground />)
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2025-01' } })
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'France' } })
    const rows = filterDemoOrders(demoOrders, '2025-01', 'France')
    expect(screen.getByText(formatGBP(summarizeOrders(rows).revenuePence))).toBeInTheDocument()
    expect(screen.getAllByText('1 chart values')).toHaveLength(2)
    expect(orderIds()).toEqual(rows.map((row) => row.id))
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getByText('£8,334.00')).toBeInTheDocument()
  })
  it('sorts revenue numerically in both directions', () => {
    render(<AnalyticsPlayground />)
    const revenue = orderTable().getByRole('button', { name: 'Revenue' })
    fireEvent.click(revenue)
    expect(orderTable().getByRole('columnheader', { name: 'Revenue' })).toHaveAttribute(
      'aria-sort',
      'descending',
    )
    expect(orderIds()[0]).toBe(
      [...demoOrders].sort((a, b) => b.revenuePence - a.revenuePence)[0].id,
    )
    fireEvent.click(revenue)
    expect(orderIds()[0]).toBe(
      [...demoOrders].sort((a, b) => a.revenuePence - b.revenuePence)[0].id,
    )
  })
  it('paginates and changes page size', () => {
    render(<AnalyticsPlayground />)
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(orderIds()).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(orderIds()[0]).toBe('DEMO-006')
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '10' } })
    expect(orderIds()).toHaveLength(10)
    expect(orderIds()[0]).toBe('DEMO-001')
  })
  it('searches case-insensitively and leaves dashboard totals unchanged', () => {
    render(<AnalyticsPlayground />)
    fireEvent.change(screen.getByLabelText('Search orders'), { target: { value: 'demo-036' } })
    expect(orderIds()).toEqual(['DEMO-036'])
    expect(screen.getByText('£8,334.00')).toBeInTheDocument()
  })
  it('shows an empty search state and allows recovery', () => {
    render(<AnalyticsPlayground />)
    fireEvent.change(screen.getByLabelText('Search orders'), { target: { value: 'zzzz' } })
    expect(screen.getByRole('heading', { name: 'No matching orders' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Clear table search' }))
    expect(orderIds()).toHaveLength(5)
  })
  it('opens the new route through the existing sidebar', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const mounted = render(
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/customers']}>
            <App />
          </MemoryRouter>
        </QueryClientProvider>
      </ThemeProvider>,
    )
    try {
      fireEvent.click(
        within(screen.getByRole('complementary')).getByRole('link', {
          name: 'Analytics playground',
        }),
      )
      expect(
        await screen.findByRole('heading', { name: 'Analytics playground' }),
      ).toBeInTheDocument()
    } finally {
      mounted.unmount()
      client.clear()
    }
  })
})
