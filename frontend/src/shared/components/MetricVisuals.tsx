import ReactEChartsCore from 'echarts-for-react/esm/core'
import * as echarts from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { ArrowDown, ArrowRight, ArrowUp, CircleCheck, CircleMinus, Info, TriangleAlert } from '@/shared/icons/Icons8'
import { chartColors } from '@/shared/theme/palette'
import { useChartDomain } from '@/shared/charts/use-chart-domain'

echarts.use([BarChart, LineChart, GridComponent, TooltipComponent, CanvasRenderer])

function chartCss() {
  const styles = getComputedStyle(document.documentElement)
  return {
    text: styles.getPropertyValue('--text').trim(),
    muted: styles.getPropertyValue('--text-muted').trim(),
    panel: styles.getPropertyValue('--panel-2').trim(),
    border: styles.getPropertyValue('--border').trim(),
  }
}

function tooltipStyle(css: ReturnType<typeof chartCss>) {
  return {
    confine: false,
    appendToBody: true,
    backgroundColor: css.panel,
    borderColor: css.border,
    borderWidth: 1,
    padding: [9, 11],
    textStyle: { color: css.text, fontSize: 11 },
    extraCssText: 'border-radius:4px;box-shadow:0 3px 12px rgba(0,0,0,.28);',
  }
}

export function Sparkline({ values, times, label, color = chartColors.accent, height = 38 }: { values: (number | null)[]; times?: (string | number)[]; label: string; color?: string; height?: number }) {
  const available = values.filter((value): value is number => value != null && Number.isFinite(value))
  const timed = Boolean(times?.length && times.length === values.length)
  const domain = useChartDomain(values)
  if (!available.length) return <div className="metric-sparkline-empty" style={{ height }} role="img" aria-label={`${label}: no data`}>No data</div>
  const minimum = Math.min(...available)
  const maximum = Math.max(...available)
  const span = maximum - minimum || Math.max(1, Math.abs(maximum) * .1)
  const css = chartCss()
  const option = {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      ...tooltipStyle(css),
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: css.muted, opacity: .5 } },
      formatter: (rows: { dataIndex: number }[]) => {
        const index = rows[0]?.dataIndex
        if (index == null) return ''
        const value = values[index]
        return `<div class="viz-tooltip"><strong>${label}</strong><div class="viz-tooltip-row"><span>Point ${index + 1}</span><strong>${value == null ? 'No data' : value.toFixed(2)}</strong></div><div class="viz-tooltip-row"><span>Scale</span><strong>${minimum.toFixed(2)} to ${maximum.toFixed(2)}</strong></div></div>`
      },
    },
    grid: { left: 0, right: 0, top: 2, bottom: 2 },
    xAxis: timed ? { type: 'time', show: false, min: times![0], max: times![times!.length - 1] } : { type: 'category', show: false, boundaryGap: false, data: values.map((_, index) => String(index + 1)) },
    yAxis: { type: 'value', show: false, min: timed ? domain.min : minimum - span * .12, max: timed ? domain.max : maximum + span * .12 },
    series: [{ id: label, name: label, type: 'line', data: timed ? values.map((value, index) => [times![index], value]) : values, showSymbol: false, smooth: timed ? false : .08, connectNulls: false, lineStyle: { color, width: 2 }, itemStyle: { color } }],
  }
  return <div className="metric-sparkline" style={{ height }} role="img" aria-label={`${label}: ${available.length} of ${values.length} readings, range ${minimum.toFixed(2)} to ${maximum.toFixed(2)}. Hover for point values.`}><ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%', width: '100%' }} lazyUpdate /></div>
}

export function MetricBar({ value, max = 100, label, color = chartColors.accent, valueText }: { value: number | null | undefined; max?: number; label: string; color?: string; valueText?: string }) {
  const missing = value == null || !Number.isFinite(value) || max <= 0
  const width = missing ? 0 : Math.max(0, Math.min(100, value / max * 100))
  const description = `${label}: ${missing ? 'no data' : valueText ?? `${value} of ${max}`}`
  return <div className={`metric-bar ${missing ? 'is-missing' : ''}`} role="img" aria-label={description} title={description}>
    <span className="metric-bar-track" aria-hidden="true"><span style={{ width: `${width}%`, background: color }} /></span>
    {missing && <small>No data</small>}
  </div>
}

export function StatusMark({ label, tone = 'info' }: { label: string; tone?: 'good' | 'warn' | 'error' | 'info' | 'neutral' }) {
  const Icon = tone === 'good' ? CircleCheck : tone === 'warn' ? TriangleAlert : tone === 'error' ? TriangleAlert : tone === 'neutral' ? CircleMinus : Info
  return <span className={`metric-status ${tone}`} role="img" aria-label={label}><Icon size={15} aria-hidden="true" /><span>{label}</span></span>
}

export function DeltaMark({ value, label = 'No prior frame' }: { value: number | null | undefined; label?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className="metric-delta neutral" role="img" aria-label={label}><ArrowRight size={15} aria-hidden="true" />No prior</span>
  const Icon = value > 0 ? ArrowUp : value < 0 ? ArrowDown : ArrowRight
  return <span className={`metric-delta ${value > 0 ? 'up' : value < 0 ? 'down' : 'neutral'}`} role="img" aria-label={`${value >= 0 ? 'Increase' : 'Decrease'} ${Math.abs(value)}`}><Icon size={15} aria-hidden="true" />{value > 0 ? 'Up' : value < 0 ? 'Down' : 'Flat'}</span>
}

export function DeltaBar({ value, max, label }: { value: number; max: number; label: string }) {
  const css = chartCss()
  const scale = Math.max(max, 0.000001)
  const option = {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: { ...tooltipStyle(css), trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: () => `<div class="viz-tooltip"><strong>${label}</strong><div class="viz-tooltip-row"><span>B − A</span><strong>${value >= 0 ? '+' : ''}${value.toFixed(2)}</strong></div><div class="viz-tooltip-row"><span>Scale</span><strong>±${scale.toFixed(2)}</strong></div></div>` },
    grid: { left: 0, right: 0, top: 0, bottom: 0 },
    xAxis: { type: 'value', show: false, min: -scale, max: scale },
    yAxis: { type: 'category', show: false, data: [label] },
    series: [{ name: label, type: 'bar', data: [value], barWidth: 8, itemStyle: { color: value < 0 ? chartColors.battery : chartColors.accent } }],
  }
  return <div className="delta-bar" role="img" aria-label={`${label}: ${value >= 0 ? '+' : ''}${value}, scale plus or minus ${scale}. Hover for details.`}><span className="delta-bar-axis" aria-hidden="true" /><ReactEChartsCore echarts={echarts} option={option} style={{ height: 8, width: '100%' }} lazyUpdate /></div>
}

export function DistributionBar({ items, label }: { items: { name: string; value: number; color: string }[]; label: string }) {
  const total = items.reduce((sum, item) => sum + Math.max(0, item.value), 0)
  const css = chartCss()
  const option = {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      ...tooltipStyle(css),
      trigger: 'item',
      formatter: (params: { seriesName: string; value: number; marker: string }) => `<div class="viz-tooltip"><strong>${label}</strong><div class="viz-tooltip-row">${params.marker}<span>${params.seriesName}</span><strong>${params.value.toLocaleString()} · ${total ? (params.value / total * 100).toFixed(1) : '0.0'}%</strong></div></div>`,
    },
    grid: { left: 0, right: 0, top: 0, bottom: 0 },
    xAxis: { type: 'value', show: false, min: 0, max: total || 1 },
    yAxis: { type: 'category', show: false, data: [label] },
    series: items.map(item => ({ name: item.name, type: 'bar', stack: 'total', data: [item.value], barWidth: 10, itemStyle: { color: item.color }, emphasis: { focus: 'series' } })),
  }
  return <div className="distribution" role="img" aria-label={`${label}. ${items.map(item => `${item.name}: ${item.value}`).join(', ')}. Hover for shares.`}>
    <div className="distribution-track">{total === 0 ? <span className="distribution-zero">All zero</span> : <ReactEChartsCore echarts={echarts} option={option} style={{ height: 10, width: '100%' }} lazyUpdate />}</div>
    <div className="distribution-legend">{items.map(item => <span key={item.name}><i style={{ background: item.color }} />{item.name}<strong>{item.value}</strong></span>)}</div>
  </div>
}
