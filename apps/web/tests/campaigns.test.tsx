import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import Campaigns from '../src/pages/campaigns'
import { customerFixture, firstId, customerWindow } from './fixtures/customers'
import { demoDataset } from './fixtures/live-data'

let client: QueryClient
const reply = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'X-Request-ID': 'campaign-test' } })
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
        <Campaigns />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
async function choose() {
  fireEvent.change(await screen.findByLabelText('Imported dataset'), {
    target: { value: 'retail-demo' },
  })
}
function range() {
  fireEvent.change(screen.getByLabelText(/Start date/), { target: { value: customerWindow.start } })
  fireEvent.change(screen.getByLabelText(/End date/), { target: { value: customerWindow.end } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
}
async function loaded() {
  await screen.findByRole('table', { name: 'Campaign audience preview' })
}
function configure(name = 'Win-back test', contacts = '5', cost = '0.1250') {
  fireEvent.change(screen.getByLabelText(/Campaign name/), { target: { value: name } })
  fireEvent.change(screen.getByLabelText(/Planned contacts/), { target: { value: contacts } })
  fireEvent.change(screen.getByLabelText(/Assumed cost per contact/), { target: { value: cost } })
}
function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
}
describe('Campaign planning workspace', () => {
  it('requires an explicit valid historical scope before requesting segments', async () => {
    mount()
    await choose()
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter valid start and end dates')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
  it('renders exact RFM audience and budget; creates, edits and deletes local drafts', async () => {
    mount()
    await choose()
    range()
    await loaded()
    expect(screen.getByRole('table', { name: 'Campaign audience preview' })).toHaveTextContent(
      firstId,
    )
    expect(screen.getByText('GBP 198.2500', { selector: '.riq-metric-value' })).toBeInTheDocument()
    configure()
    expect(screen.getByText('GBP 0.6250', { selector: '.riq-metric-value' })).toBeInTheDocument()
    save()
    expect(screen.getByRole('heading', { name: 'Win-back test' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Win-back test' }))
    expect(screen.getByLabelText(/Planned contacts/)).toHaveValue('5')
    configure('Updated win-back', '6', '0.1250')
    fireEvent.click(screen.getByRole('button', { name: 'Update draft' }))
    expect(screen.getByRole('heading', { name: 'Updated win-back' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Win-back test' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Updated win-back' }))
    expect(screen.getByText('No campaign drafts')).toBeInTheDocument()
    // No campaign writes leave the browser.
    expect(
      vi.mocked(fetch).mock.calls.every(([, opts]) => !opts?.method || opts.method === 'GET'),
    ).toBe(true)
  })
  it('rejects planned contacts outside audience and invalid costs', async () => {
    mount()
    await choose()
    range()
    await loaded()
    configure('Bad', '14', '0.20')
    save()
    expect(screen.getByRole('alert')).toHaveTextContent('between 1 and 13')
    configure('Bad', '13', '-1')
    save()
    expect(screen.getByRole('alert')).toHaveTextContent('nonnegative cost')
    expect(screen.getByText('No campaign drafts')).toBeInTheDocument()
  })
  it('changes audience without carrying old customer rows, and behaves on an empty segment', async () => {
    mount()
    await choose()
    range()
    await loaded()
    fireEvent.click(screen.getByRole('button', { name: /Recent repeat.*13/ }))
    await loaded()
    expect(screen.getByRole('table', { name: 'Campaign audience preview' })).not.toHaveTextContent(
      firstId,
    )
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(
          ([url]) => new URL(String(url)).searchParams.get('segment') === 'recent_repeat',
        ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Champions.*0/ }))
    expect(
      screen.queryByRole('table', { name: 'Campaign audience preview' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled()
  })
  it('keeps scoped draft snapshots separate from other windows', async () => {
    mount()
    await choose()
    range()
    await loaded()
    configure()
    save()
    expect(screen.getByRole('heading', { name: 'Win-back test' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: 'Nowhere' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    await screen.findByText(
      'No eligible customers for this segment. Select another audience to create a draft.',
    )
    expect(screen.queryByRole('heading', { name: 'Win-back test' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Country (optional)'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
    await screen.findByRole('heading', { name: 'Win-back test' })
  })
  it('recovers from summary failure without presenting fabricated audience counts', async () => {
    let unavailable = true
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return unavailable && url.pathname.endsWith('/summary')
        ? reply({}, 503)
        : reply(customerFixture(url))
    })
    mount()
    await choose()
    range()
    expect(await screen.findByText('Request ID: campaign-test')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Eligible customers' })).not.toBeInTheDocument()
    unavailable = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await loaded()
  })
  it('switching dataset clears applied scope and makes no request until submit', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return reply(
        url.pathname.endsWith('/datasets')
          ? {
              items: [
                demoDataset,
                { ...demoDataset, id: '2', slug: 'other-demo', name: 'Other dataset' },
              ],
              next_cursor: null,
            }
          : customerFixture(url),
      )
    })
    mount()
    await choose()
    range()
    await loaded()
    fireEvent.change(screen.getByLabelText('Imported dataset'), { target: { value: 'other-demo' } })
    expect(
      screen.queryByRole('region', { name: 'Campaign planning results' }),
    ).not.toBeInTheDocument()
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => String(url).includes('/datasets/other-demo/customer-segments')),
    ).toBe(false)
  })
  it('a preview failure is isolated from aggregate draft planning', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = new URL(String(input))
      return url.pathname.endsWith('/customer-segments')
        ? reply({}, 503)
        : reply(customerFixture(url))
    })
    mount()
    await choose()
    range()
    expect(await screen.findByText('Request ID: campaign-test')).toBeInTheDocument()
    expect(screen.getByText('GBP 198.2500', { selector: '.riq-metric-value' })).toBeInTheDocument()
    configure()
    save()
    expect(
      within(screen.getByRole('region', { name: 'Campaign planning results' })).getByRole(
        'heading',
        { name: 'Win-back test' },
      ),
    ).toBeInTheDocument()
  })
})
