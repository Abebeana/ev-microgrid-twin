import ReactEChartsCore from 'echarts-for-react/esm/core'
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { Wallbox } from '@/shared/api/contracts'
import { chartColors } from '@/shared/theme/palette'
import './WallboxPowerMap.css'

echarts.use([BarChart, GridComponent, TooltipComponent, CanvasRenderer])

function wallboxState(box: Wallbox) {
  const fault = box.status === 'Faulted' || Boolean(box.error_code && box.error_code !== 'NoError')
  return {
    fault,
    state: fault ? 'fault' : box.power_kw == null ? 'missing' : box.power_kw > 0.25 ? 'charging' : 'idle',
    label: fault ? 'Fault' : box.power_kw == null ? 'No data' : box.power_kw > 0.25 ? 'Charging' : 'Idle',
    color: fault ? chartColors.error : box.power_kw == null ? chartColors.neutral : box.power_kw > 0.25 ? chartColors.ev : chartColors.accent,
  }
}

export function WallboxPowerMap({ boxes, onSelect }: { boxes: Wallbox[]; onSelect?: (id: string) => void }) {
  const reporting = boxes.filter(box => box.power_kw != null)
  const total = reporting.reduce((sum, box) => sum + (box.power_kw ?? 0), 0)
  const peak = Math.max(0, ...reporting.map(box => box.power_kw ?? 0))
  const scaleMax = Math.max(22.2, Math.ceil(peak * 1.1))
  const styles = getComputedStyle(document.documentElement)
  const css = (name: string) => styles.getPropertyValue(name).trim()
  const option = {
    animationDuration: 250,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: css('--panel-2'),
      borderColor: css('--border'),
      borderWidth: 1,
      padding: [10, 12],
      textStyle: { color: css('--text'), fontSize: 12 },
      extraCssText: 'border-radius:4px;box-shadow:0 3px 12px rgba(0,0,0,.28);',
      axisPointer: { type: 'shadow', shadowStyle: { color: css('--panel-2'), opacity: .65 } },
      formatter: (rows: { dataIndex: number }[]) => {
        const index = rows[0]?.dataIndex
        if (index == null) return ''
        const box = boxes[index]
        if (!box) return ''
        const state = wallboxState(box)
        const power = box.power_kw == null ? 'No data' : `${box.power_kw.toFixed(2)} kW`
        const samples = box.power_sample_count == null ? 'No sample count' : `${box.power_sample_count} samples`
        return `<div class="viz-tooltip"><strong>${box.id} · ${state.label}</strong><div class="viz-tooltip-row"><span>Power</span><strong>${power}</strong></div><div class="viz-tooltip-row"><span>Source</span><strong>${samples}</strong></div>${box.status_stale ? '<div class="viz-tooltip-row"><span>Status</span><strong>Stale</strong></div>' : ''}${onSelect ? '<div class="wallbox-tooltip-action">Click to inspect</div>' : ''}</div>`
      },
    },
    grid: { left: 50, right: 16, top: 32, bottom: 34 },
    xAxis: {
      type: 'category',
      data: boxes.map(box => box.id),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: css('--border') } },
      axisLabel: { color: css('--text-muted'), fontSize: 11, interval: 0 },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: scaleMax,
      splitNumber: 4,
      name: 'kW',
      nameTextStyle: { color: css('--text-muted'), fontSize: 10 },
      axisLabel: { color: css('--text-muted'), fontSize: 10 },
      axisLine: { show: true, lineStyle: { color: css('--border') } },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: css('--chart-grid') } },
    },
    series: [{
      name: 'Inspection target',
      type: 'bar',
      data: boxes.map(() => scaleMax),
      barMaxWidth: 44,
      itemStyle: { color: 'transparent' },
      emphasis: { disabled: true },
      z: 0,
    }, {
      name: 'Measured power',
      type: 'bar',
      barGap: '-100%',
      data: boxes.map(box => ({ value: box.power_kw, itemStyle: { color: wallboxState(box).color } })),
      barMaxWidth: 44,
      cursor: onSelect ? 'pointer' : 'default',
      emphasis: { itemStyle: { opacity: .78 } },
      z: 2,
    }],
  }

  return <div className="wallbox-map">
    <div className="wallbox-map-summary">
      <div><strong>{reporting.length}<span> / {boxes.length}</span></strong><span>Reporting</span></div>
      <div><strong>{reporting.length ? `${total.toFixed(2)} kW` : 'No data'}</strong><span>Total power</span></div>
      <p>{boxes.length === 0 ? 'No wallboxes configured' : reporting.length === 0 ? `0–${scaleMax} kW scale · no readings` : peak === 0 ? `0–${scaleMax} kW scale · all zero` : `Scale 0–${scaleMax} kW`}</p>
    </div>
    {boxes.length > 0 && <>
      <div className="wallbox-map-chart" role="img" aria-label={`Wallbox power bar chart, scale 0 to ${scaleMax} kilowatts. Missing readings have no bar and are labeled below.`}>
        <ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%' }} lazyUpdate onEvents={{ click: (event: { dataIndex?: number }) => { if (onSelect && event.dataIndex != null && boxes[event.dataIndex]) onSelect(boxes[event.dataIndex].id) } }} />
      </div>
      <div className="wallbox-map-actions" aria-label="Wallbox states and inspection actions">{boxes.map(box => {
        const state = wallboxState(box)
        const power = box.power_kw == null ? 'No data' : `${box.power_kw.toFixed(2)} kW`
        const label = `${box.id}, ${state.label.toLowerCase()}, ${box.power_kw == null ? 'power unavailable' : power}`
        const content = <><span className="wallbox-map-id"><span className="wallbox-map-dot" aria-hidden="true" /><strong>{box.id}</strong><small>{state.label}</small></span><span className="wallbox-map-value">{power}</span></>
        return onSelect ? <button type="button" key={box.id} className={`wallbox-map-row ${state.state} ${box.power_kw == null ? 'missing' : ''}`} onClick={() => onSelect(box.id)} aria-label={`${label}. Inspect wallbox`}>{content}</button> : <div key={box.id} className={`wallbox-map-row ${state.state} ${box.power_kw == null ? 'missing' : ''}`} role="img" aria-label={label}>{content}</div>
      })}</div>
    </>}
  </div>
}
