import { formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { KeyNumbers, TimeRange } from '@/shared/components/Primitives'
import { Gauge, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'
import { TrendChart } from '@/shared/charts/TrendChart'
import { MetricBar, Sparkline } from '@/shared/components/MetricVisuals'
import { chartColors } from '@/shared/theme/palette'

export function SolarProductionPage() {
  const { snapshot, trend } = useTwin()
  const readings = trend.points.map(point => point.solar_kw).filter((value): value is number => value != null)
  const peak = readings.length ? Math.max(0, ...readings) : null
  const energy = readings.length ? trend.points.reduce((sum, point) => sum + (point.solar_kw == null ? 0 : point.solar_kw * trend.bin_minutes / 60), 0) : null
  const daylight = readings.length ? readings.filter(value => value > 0).length : null
  return <><KeyNumbers /><div className="viz-layout">
    <VizPanel title="Solar production" eyebrow={`${trend.hours} h measured power curve`} className="viz-span-9" action={<TimeRange />}><TrendChart series={['solar_kw']} height={350} zoom /></VizPanel>
    <VizPanel title="Current output" eyebrow="Current measured PV" className="viz-span-3"><div className="viz-gauges"><Gauge value={snapshot.solar_kw} max={Math.max(peak ?? 0, 18)} label="Solar power" displayValue={formatPower(snapshot.solar_kw)} color={visualColors[2]} size={170} /></div><div className="viz-chip-row"><span className="viz-chip info">{snapshot.solar_samples} samples</span><span className="viz-chip">No weather input</span></div></VizPanel>
    <VizPanel title="Production summary" eyebrow="Measured values in the displayed range" className="viz-span-12"><div className="viz-stat-row"><div className="viz-stat"><span>Energy</span><strong>{energy == null ? 'No data' : `${energy.toFixed(2)} kWh`}</strong><small>Available measured bins</small><Sparkline values={trend.points.map(point => point.solar_kw)} times={trend.times} label="Solar production shape" color={chartColors.solar} /></div><div className="viz-stat"><span>Peak</span><strong>{peak == null ? 'No data' : `${peak.toFixed(2)} kW`}</strong><small>Selected range</small><MetricBar value={peak} max={Math.max(18, peak ?? 0)} label="Peak output" color={chartColors.solar} /></div><div className="viz-stat"><span>Generating</span><strong>{daylight == null ? 'No data' : `${daylight} / ${readings.length}`}</strong><small>Measured bins</small><MetricBar value={daylight} max={readings.length} label="Generating bins" color={chartColors.solar} /></div></div></VizPanel>
  </div></>
}
