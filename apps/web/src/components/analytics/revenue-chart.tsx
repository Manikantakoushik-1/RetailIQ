import { useEffect, useRef, useState } from 'react'
import { init, use as registerCharts, type ComposeOption } from 'echarts/core'
import { LineChart, BarChart, type LineSeriesOption, type BarSeriesOption } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  type GridComponentOption,
  type TooltipComponentOption,
} from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { Card } from '@/components/ui/card'
import { formatGBP, type ChartPoint } from '@/lib/analytics-demo'

registerCharts([LineChart, BarChart, GridComponent, TooltipComponent, SVGRenderer])
type ChartOption = ComposeOption<
  LineSeriesOption | BarSeriesOption | GridComponentOption | TooltipComponentOption
>

function chartOptions(
  element: HTMLDivElement,
  kind: 'line' | 'bar',
  points: ChartPoint[],
): ChartOption {
  const css = getComputedStyle(element)
  const color = (token: string) => css.getPropertyValue(token).trim()
  const data = points.map((p) => p.valuePence / 100)
  const series: LineSeriesOption | BarSeriesOption =
    kind === 'line'
      ? {
          type: 'line',
          data,
          symbolSize: 7,
          lineStyle: { width: 3 },
          itemStyle: { color: color('--chart-1') },
        }
      : {
          type: 'bar',
          data,
          barMaxWidth: 42,
          itemStyle: { color: color('--chart-2'), borderRadius: [4, 4, 0, 0] },
        }
  const option: ChartOption = {
    animation: false,
    textStyle: { color: color('--foreground'), fontFamily: color('--font-sans') },
    grid: { left: 12, right: 16, top: 22, bottom: 12, containLabel: true },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      valueFormatter: (value) =>
        typeof value === 'number' ? formatGBP(Math.round(value * 100)) : '—',
    },
    xAxis: {
      type: 'category',
      data: points.map((p) => p.label),
      axisLabel: { color: color('--muted-foreground'), hideOverlap: true },
      axisLine: { lineStyle: { color: color('--border') } },
    },
    yAxis: {
      type: 'value',
      min: 0,
      axisLabel: { color: color('--muted-foreground'), formatter: '£{value}' },
      splitLine: { lineStyle: { color: color('--border') } },
    },
    series: [series],
  }
  return option
}

export function RevenueChart({
  title,
  kind,
  points,
}: {
  title: string
  kind: 'line' | 'bar'
  points: ChartPoint[]
}) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ReturnType<typeof init> | null>(null)
  const update = useRef<(() => void) | null>(null)
  const [failed, setFailed] = useState(false)
  const hasPoints = points.length > 0

  // Keep the renderer and observers alive when data or theme changes.
  useEffect(() => {
    const element = host.current
    if (!element || !hasPoints) return
    let instance: ReturnType<typeof init> | undefined
    let resize: ResizeObserver | undefined
    let theme: MutationObserver | undefined
    const cleanup = () => {
      resize?.disconnect()
      theme?.disconnect()
      instance?.dispose()
      chart.current = null
    }
    setFailed(false)
    try {
      instance = init(element, undefined, { renderer: 'svg' })
      chart.current = instance
      resize = new ResizeObserver(() => instance?.resize())
      resize.observe(element)
      theme = new MutationObserver(() => update.current?.())
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    } catch {
      cleanup()
      setFailed(true)
      return
    }
    return cleanup
  }, [hasPoints])

  useEffect(() => {
    const element = host.current
    const instance = chart.current
    if (!element || !instance) return
    const apply = () => {
      try {
        instance.setOption(chartOptions(element, kind, points), true)
        setFailed(false)
      } catch {
        setFailed(true)
      }
    }
    update.current = apply
    apply()
    return () => {
      update.current = null
    }
  }, [kind, points])

  return (
    <Card className="riq-revenue-chart">
      <h2>{title}</h2>
      <p className="riq-analytics-muted">Synthetic order revenue · GBP</p>
      {points.length ? (
        <>
          <div className="riq-chart-host" ref={host} aria-hidden="true" />
          {failed && <p role="status">Chart unavailable. The values below are still available.</p>}
        </>
      ) : (
        <p role="status">No chart data for these filters.</p>
      )}
      <details open={failed || undefined}>
        <summary>View chart values</summary>
        <table className="riq-chart-values">
          <caption>{title} values</caption>
          <thead>
            <tr>
              <th scope="col">{kind === 'line' ? 'Month' : 'Country'}</th>
              <th scope="col">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.label}>
                <td>{p.label}</td>
                <td>{formatGBP(p.valuePence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Card>
  )
}
