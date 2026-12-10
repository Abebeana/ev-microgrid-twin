import { useState, type ReactNode } from 'react'
import ReactEChartsCore from 'echarts-for-react/esm/core'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { visualColors } from '@/shared/theme/palette'
import { useChartDomain } from '@/shared/charts/use-chart-domain'
import './Visuals.css'

echarts.use([BarChart, LineChart, PieChart, DataZoomComponent, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])

export function VizPanel({ title, eyebrow, action, children, className = '' }: { title: string; eyebrow?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`viz-panel ${className}`}><header className="viz-panel-head"><div>{eyebrow && <span>{eyebrow}</span>}<h2>{title}</h2></div>{action}</header><div className="viz-panel-body">{children}</div></section>
}

export function Gauge({ value, max = 100, label, displayValue, caption, color = '#73bf69', size = 150 }: { value: number | null | undefined; max?: number; label: string; displayValue?: string; caption?: string; color?: string; size?: number }) {
  const progress = value == null ? 0 : Math.max(0, Math.min(100, value / max * 100))
  return <div className="viz-gauge" style={{ width: size }} role="img" aria-label={`${label}: ${displayValue ?? (value == null ? 'Unavailable' : value)}`}>
    <div className="viz-gauge-dial"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="51" pathLength="100" className="viz-gauge-track" /><circle cx="60" cy="60" r="51" pathLength="100" className="viz-gauge-value" style={{ stroke: color, strokeDashoffset: 100 - progress }} /></svg><div><strong>{displayValue ?? (value == null ? '—' : value.toFixed(0))}</strong><span>{label}</span></div></div>
    {caption && <small>{caption}</small>}
  </div>
}

export type VisualSeries = {
  name: string
  values: (number | null)[]
  color?: string
  type?: 'line' | 'bar'
  area?: boolean
  dashed?: boolean
  yAxisIndex?: number
  stack?: string
}

export function TimeSeries({ labels, times, series, unit = 'kW', secondaryUnit, height = 280, zoom = false, secondaryMin, secondaryMax }: { labels: string[]; times?: (string | number)[]; series: VisualSeries[]; unit?: string; secondaryUnit?: string; height?: number; zoom?: boolean; secondaryMin?: number; secondaryMax?: number }) {
  const styles = getComputedStyle(document.documentElement)
  const muted = styles.getPropertyValue('--text-muted').trim()
  const text = styles.getPropertyValue('--text').trim()
  const grid = styles.getPropertyValue('--chart-grid').trim()
  const border = styles.getPropertyValue('--border').trim()
  const panel = styles.getPropertyValue('--panel-2').trim()
  const accent = styles.getPropertyValue('--accent').trim()
  const fontFamily = styles.getPropertyValue('font-family').trim() || 'Geist Variable, sans-serif'
  const hasSecondary = series.some(item => item.yAxisIndex === 1)
  const timed = Boolean(times?.length && times.length === labels.length)
  const sequenceTimes = timed && typeof times![0] === 'number'
  const timeSpanHours = timed ? sequenceTimes ? labels.length : Math.round((new Date(times![times!.length - 1]).getTime() - new Date(times![0]).getTime()) / 3_600_000) : 'category'
  const [zoomState, setZoomState] = useState({ key: timeSpanHours, start: 0, end: 100 })
  const zoomRange = zoomState.key === timeSpanHours ? zoomState : { start: 0, end: 100 }
  const domain = useChartDomain(series.filter(item => !item.yAxisIndex).flatMap(item => item.values))
  const formatTime = (value: string | number) => {
    if (sequenceTimes && typeof value === 'number') {
      const index = times!.indexOf(value)
      return labels[index] ?? String(value)
    }
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
  }
  const hasData = series.some(item => item.values.some(value => typeof value === 'number' && Number.isFinite(value)))
  if (!hasData) return <div className="viz-empty" style={{ minHeight: height }} role="img" aria-label={`${series.map(item => item.name).join(', ')}: no data`}><strong>No data</strong><p>No readings are available in this range.</p></div>
  const option = {
    animation: !timed,
    animationDuration: timed ? 0 : 250,
    animationDurationUpdate: timed ? 0 : 180,
    backgroundColor: 'transparent',
    textStyle: { fontFamily, color: text },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: panel,
      borderColor: border,
      borderWidth: 1,
      padding: [10, 12],
      textStyle: { color: text, fontFamily, fontSize: 12 },
      extraCssText: 'border-radius:4px;box-shadow:0 3px 12px rgba(0,0,0,.28);',
      axisPointer: { type: 'cross', lineStyle: { color: muted, opacity: .45 }, crossStyle: { color: muted, opacity: .45 }, label: { backgroundColor: accent, color: '#ffffff', fontFamily, fontSize: 10, formatter: (params: { value: string | number }) => timed ? formatTime(params.value) : String(params.value) } },
      formatter: (rows: { axisValue: string | number; marker: string; seriesName: string; value: number | null | [string | number, number | null] }[]) => {
        const content = rows.map(row => {
          const target = series.find(item => item.name === row.seriesName)
          const suffix = target?.yAxisIndex === 1 ? secondaryUnit : unit
          const value = Array.isArray(row.value) ? row.value[1] : row.value
          return `<div class="viz-tooltip-row">${row.marker}<span>${row.seriesName}</span><strong>${typeof value === 'number' ? `${value.toFixed(2)} ${suffix || ''}` : 'No data'}</strong></div>`
        }).join('')
        return `<div class="viz-tooltip"><strong>${rows[0] ? timed ? formatTime(rows[0].axisValue) : rows[0].axisValue : ''}</strong>${content}</div>`
      },
    },
    legend: { type: 'scroll', top: 0, left: 0, right: 0, icon: 'roundRect', itemWidth: 14, itemHeight: 4, itemGap: 15, textStyle: { color: muted, fontFamily, fontSize: 11 }, pageTextStyle: { color: muted, fontFamily }, pageIconColor: accent, pageIconInactiveColor: grid },
    grid: { left: 52, right: hasSecondary ? 52 : 20, top: 43, bottom: zoom ? 54 : 30, containLabel: false },
    xAxis: timed ? {
      type: 'time', min: times![0], max: times![times!.length - 1], axisTick: { show: false }, axisLine: { lineStyle: { color: border } },
      axisLabel: { color: muted, hideOverlap: true, fontSize: 10, fontFamily, margin: 12, formatter: (value: number) => formatTime(value) },
    } : { type: 'category', boundaryGap: series.some(item => item.type === 'bar'), data: labels, axisTick: { show: false }, axisLine: { lineStyle: { color: border } }, axisLabel: { color: muted, hideOverlap: true, fontSize: 10, fontFamily, margin: 12 } },
    yAxis: [
      { type: 'value', name: unit, scale: true, min: timed ? domain.min : undefined, max: timed ? domain.max : undefined, splitNumber: 4, nameGap: 12, nameTextStyle: { color: muted, fontSize: 10, fontFamily }, axisLabel: { color: muted, fontSize: 10, fontFamily }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: grid, width: 1 } } },
      ...(hasSecondary ? [{ type: 'value', name: secondaryUnit, min: secondaryMin, max: secondaryMax, nameTextStyle: { color: muted, fontSize: 10, fontFamily }, axisLabel: { color: muted, fontSize: 10, fontFamily }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } }] : []),
    ],
    dataZoom: zoom ? [
      { type: 'inside', start: timed ? zoomRange.start : 0, end: timed ? zoomRange.end : 100, zoomOnMouseWheel: true, moveOnMouseMove: true },
      { type: 'slider', start: timed ? zoomRange.start : 0, end: timed ? zoomRange.end : 100, height: 16, bottom: 2, borderColor: 'transparent', backgroundColor: panel, fillerColor: 'rgba(87,148,242,.16)', handleStyle: { color: accent, borderColor: accent }, moveHandleStyle: { color: accent }, emphasis: { handleStyle: { color: accent } }, dataBackground: { lineStyle: { color: grid }, areaStyle: { color: panel } }, selectedDataBackground: { lineStyle: { color: accent }, areaStyle: { color: panel } }, textStyle: { color: muted, fontSize: 9, fontFamily } },
    ] : undefined,
    series: series.map((item, index) => {
      const color = item.color || visualColors[index % visualColors.length]
      return {
        id: item.name,
        name: item.name,
        type: item.type || 'line',
        data: timed ? item.values.map((value, valueIndex) => [times![valueIndex], value]) : item.values,
        stack: item.stack,
        yAxisIndex: item.yAxisIndex || 0,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: 6,
        smooth: timed ? false : item.type === 'bar' ? undefined : 0.08,
        connectNulls: false,
        barMaxWidth: 18,
        lineStyle: { color, width: 2, type: item.dashed ? 'dashed' : 'solid' },
        itemStyle: { color, borderRadius: 0 },
        emphasis: { focus: 'series', scale: true },
        areaStyle: item.area ? { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: `${color}38` }, { offset: 1, color: `${color}05` }]) } : undefined,
      }
    }),
  }
  return <div role="img" aria-label={`${series.map(item => item.name).join(', ')} chart`}><ReactEChartsCore echarts={echarts} option={option} style={{ height }} lazyUpdate notMerge onEvents={{ dataZoom: (event: { batch?: { start?: number; end?: number }[]; start?: number; end?: number }) => {
    if (!timed) return
    const range = event.batch?.[0] ?? event
    const start = range.start, end = range.end
    if (typeof start === 'number' && typeof end === 'number') setZoomState(current => current.key === timeSpanHours && current.start === start && current.end === end ? current : { key: timeSpanHours, start, end })
  } }} /></div>
}

export function Donut({ data, centerValue, centerLabel, height = 210 }: { data: { name: string; value: number; color?: string }[]; centerValue: string; centerLabel: string; height?: number }) {
  const styles = getComputedStyle(document.documentElement)
  const css = (name: string) => styles.getPropertyValue(name).trim()
  const option = {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      appendToBody: true,
      backgroundColor: css('--panel-2'),
      borderColor: css('--border'),
      borderWidth: 1,
      padding: [9, 11],
      textStyle: { color: css('--text'), fontSize: 11 },
      extraCssText: 'border-radius:4px;box-shadow:0 3px 12px rgba(0,0,0,.28);',
      formatter: (params: { name: string; value: number; percent: number; marker: string }) => `<div class="viz-tooltip"><div class="viz-tooltip-row">${params.marker}<span>${params.name}</span><strong>${params.value.toLocaleString()} · ${params.percent.toFixed(1)}%</strong></div></div>`,
    },
    series: [{
      type: 'pie',
      radius: ['61%', '82%'],
      center: ['50%', '50%'],
      label: { show: false },
      labelLine: { show: false },
      itemStyle: { borderColor: css('--panel'), borderWidth: 2 },
      emphasis: { scaleSize: 5 },
      data: data.filter(item => item.value > 0).map(item => ({ name: item.name, value: item.value, itemStyle: { color: item.color || visualColors[data.indexOf(item) % visualColors.length] } })),
    }],
  }
  return <div className="viz-donut" style={{ height }} role="img" aria-label={`${centerValue} ${centerLabel}. ${data.map(item => `${item.name}: ${item.value}`).join(', ')}. Hover for shares.`}>
    <div className="viz-donut-chart"><ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%', minHeight: 120, width: '100%' }} lazyUpdate /><div className="viz-donut-center"><strong>{centerValue}</strong><span>{centerLabel}</span></div></div>
    <div className="viz-donut-legend">{data.map((item, index) => <span key={item.name}><i style={{ background: item.color || visualColors[index % visualColors.length] }} />{item.name}<b>{item.value.toLocaleString()}</b></span>)}</div>
  </div>
}

export function MicroBar({ value, max, color = '#73bf69', label }: { value: number; max: number; color?: string; label: string }) {
  return <div className="viz-micro-bar" role="img" aria-label={`${label}: ${value.toFixed(2)} of ${max.toFixed(2)}`}><span style={{ width: `${Math.max(0, Math.min(100, value / Math.max(max, 0.0001) * 100))}%`, background: color }} /></div>
}

export function VisualDetails({ label, children }: { label: string; children: ReactNode }) {
  return <details className="viz-details"><summary>{label}</summary><div className="viz-details-body">{children}</div></details>
}
