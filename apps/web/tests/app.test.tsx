import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from '../src/app'
import { ThemeProvider } from '../src/lib/theme-provider'
const response = () =>
  new Response(JSON.stringify({ service: 'RetailIQ', version: '0.1.0', status: 'ok' }), {
    headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'test-id' },
  })
let queryClient: QueryClient
beforeEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove('dark')
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => response()),
  )
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})
function mount(path = '/') {
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  )
}
describe('RetailIQ frontend foundation', () => {
  it('renders overview with live API result', async () => {
    mount()
    expect(screen.getByRole('heading', { name: 'Intelligence starts here.' })).toBeInTheDocument()
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('test-id')).toBeInTheDocument()
    expect(screen.getByText('Requires an active churn model')).toBeInTheDocument()
    expect(screen.getByText('Requires an active recommendation model')).toBeInTheDocument()
    expect(screen.queryByText('Not implemented yet')).not.toBeInTheDocument()
  })
  it('shows network error and recovers on refresh', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    mount()
    expect(await screen.findByText('Unavailable')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('Connected')).toBeInTheDocument()
  })
  it('opens the campaign planning route instead of a placeholder', async () => {
    mount('/campaigns')
    expect(await screen.findByRole('heading', { name: 'Campaigns' })).toBeInTheDocument()
    expect(screen.queryByText('Not available yet')).not.toBeInTheDocument()
  })
  it('navigates through the actual sidebar', async () => {
    mount('/customers')
    const nav = within(screen.getByRole('complementary'))
    fireEvent.click(nav.getByRole('link', { name: 'Analytics' }))
    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument()
  })
  it('switches theme and persists preference', () => {
    mount('/settings')
    const group = within(screen.getByRole('banner'))
    fireEvent.click(group.getByRole('button', { name: 'Dark theme' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('retailiq-theme')).toBe('dark')
    fireEvent.click(group.getByRole('button', { name: 'Light theme' }))
    expect(document.documentElement).not.toHaveClass('dark')
  })
  it('renders a not-found route with a way back', () => {
    mount('/unknown')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to overview' })).toBeInTheDocument()
  })
})
