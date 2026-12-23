import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from '../src/app'
import { ThemeProvider } from '../src/lib/theme-provider'
import { SIDEBAR_KEY } from '../src/lib/shell-preferences'

let client: QueryClient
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
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})
function mount() {
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/customers']}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  )
}

async function openPalette() {
  fireEvent.click(screen.getByRole('button', { name: 'Search navigation Ctrl K' }))
  return screen.findByRole('combobox', { name: 'Find a page' })
}

describe('Advanced application shell', () => {
  it('opens via the keyboard shortcut and focuses search', async () => {
    mount()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const field = await screen.findByRole('combobox', { name: 'Find a page' })
    await waitFor(() => expect(field).toHaveFocus())
  })
  it('filters pages and shows a truthful no-results state', async () => {
    mount()
    const field = await openPalette()
    fireEvent.change(field, { target: { value: 'CHURN' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.getByRole('option')).toHaveTextContent('Churn intelligence')
    fireEvent.change(field, { target: { value: 'zzzz-no-page' } })
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByText('No matching pages. Try a different search.')).toBeInTheDocument()
  })
  it('supports keyboard selection and real navigation', async () => {
    mount()
    const field = await openPalette()
    fireEvent.change(field, { target: { value: 'workspace' } })
    // Clear the filter so ordering follows the real navigation array.
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Analytics')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
  it('closes with Escape and restores focus to the trigger', async () => {
    mount()
    const trigger = screen.getByRole('button', { name: 'Search navigation Ctrl K' })
    trigger.focus()
    const field = await openPalette()
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
  })
  it('navigates by pointer selection', async () => {
    mount()
    const field = await openPalette()
    fireEvent.change(field, { target: { value: 'recommendations' } })
    fireEvent.click(screen.getByRole('option'))
    expect(await screen.findByRole('heading', { name: 'Recommendations' })).toBeInTheDocument()
  })
  it('opens real workspace settings through the menu', async () => {
    mount()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Workspace controls' }), { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Workspace settings' }))
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  })
  it('persists the desktop sidebar preference', () => {
    const first = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe('true')
    first.unmount()
    mount()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
  it('shows notification setup status and blocks a second modal shortcut', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' })
    expect(within(dialog).getByText('No notification service connected')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('combobox', { name: 'Find a page' })).not.toBeInTheDocument()
  })
})
