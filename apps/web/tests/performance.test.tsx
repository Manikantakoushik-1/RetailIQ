import { act, cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { lazy, type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeferredPage } from '../src/components/deferred-page'
import { RevenueChart } from '../src/components/analytics/revenue-chart'

const chart = vi.hoisted(() => ({
  init: vi.fn(),
  setOption: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  register: vi.fn(),
  disconnect: vi.fn(),
}))
vi.mock('echarts/core', () => ({ init: chart.init, use: chart.register }))
vi.mock('echarts/charts', () => ({ LineChart: vi.fn(), BarChart: vi.fn() }))
vi.mock('echarts/components', () => ({ GridComponent: vi.fn(), TooltipComponent: vi.fn() }))
vi.mock('echarts/renderers', () => ({ SVGRenderer: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  chart.init.mockReturnValue({
    setOption: chart.setOption,
    resize: chart.resize,
    dispose: chart.dispose,
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {
        chart.disconnect()
      }
    },
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('performance and accessible fallback primitives', () => {
  it('announces a lazy page while it loads and displays its content after resolution', async () => {
    let finish!: (value: { default: ComponentType }) => void
    const Page = lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          finish = resolve
        }),
    )
    render(
      <DeferredPage title="Analytics playground">
        <Page />
      </DeferredPage>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Loading analytics playground')
    await act(async () => finish({ default: () => <h1>Analytics ready</h1> }))
    expect(await screen.findByRole('heading', { name: 'Analytics ready' })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('contains a route failure without removing the surrounding workspace', () => {
    function BrokenPage(): never {
      throw new Error('Chunk unavailable')
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <>
        <nav aria-label="Workspace navigation" />
        <DeferredPage title="Analytics playground">
          <BrokenPage />
        </DeferredPage>
      </>,
    )
    expect(screen.getByRole('navigation', { name: 'Workspace navigation' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('This page could not load')
    expect(screen.getByRole('button', { name: 'Reload application' })).toBeInTheDocument()
    log.mockRestore()
  })

  it('updates an existing chart instance and disposes it and its resize observer on removal', () => {
    const mounted = render(
      <RevenueChart title="Revenue" kind="line" points={[{ label: 'Jan', valuePence: 100 }]} />,
    )
    expect(chart.init).toHaveBeenCalledTimes(1)
    expect(chart.setOption).toHaveBeenLastCalledWith(
      expect.objectContaining({ series: [expect.objectContaining({ data: [1] })] }),
      true,
    )
    mounted.rerender(
      <RevenueChart title="Revenue" kind="line" points={[{ label: 'Feb', valuePence: 200 }]} />,
    )
    expect(chart.init).toHaveBeenCalledTimes(1)
    expect(chart.setOption).toHaveBeenLastCalledWith(
      expect.objectContaining({ series: [expect.objectContaining({ data: [2] })] }),
      true,
    )
    expect(chart.dispose).not.toHaveBeenCalled()
    mounted.unmount()
    expect(chart.dispose).toHaveBeenCalledTimes(1)
    expect(chart.disconnect).toHaveBeenCalledTimes(1)
  })
})
