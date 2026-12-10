import { Button } from '@/shared/ui/button'
import { formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { KeyNumbers, TimeRange } from '@/shared/components/Primitives'
import { Gauge, TimeSeries, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'
import { TrendChart } from '@/shared/charts/TrendChart'
import { MetricBar, Sparkline } from '@/shared/components/MetricVisuals'
import { chartColors } from '@/shared/theme/palette'

export function WindGenerationPage() {
  const { snapshot, trend, site, askAssistant } = useTwin()
  const model = site.config.wind_model!
  const energy = trend.points.reduce((sum, point) => sum + point.wind_kw * trend.bin_minutes / 60, 0)
  const peak = Math.max(0, ...trend.points.map(point => point.wind_kw))
  const capacityFactor = trend.points.length ? trend.points.reduce((sum, point) => sum + point.wind_capacity_factor_pct, 0) / trend.points.length : 0
  const speeds = Array.from({ length: 15 }, (_, index) => index)
  const curve = speeds.map(speed => speed < model.cut_in_speed_mps || speed >= model.cut_out_speed_mps ? 0 : speed < model.rated_speed_mps ? model.rated_power_kw * (speed ** 3 - model.cut_in_speed_mps ** 3) / (model.rated_speed_mps ** 3 - model.cut_in_speed_mps ** 3) : model.rated_power_kw)
  return <><KeyNumbers /><div className="viz-layout">
    <VizPanel title="Wind power trajectory" eyebrow="Hourly ERA5 reanalysis · hypothetical turbine output" className="viz-span-8" action={<TimeRange />}><TrendChart series={['wind_kw']} height={350} zoom /></VizPanel>
    <VizPanel title="Turbine operating point" eyebrow={`${model.rated_power_kw} kW rated capacity`} className="viz-span-4" action={<Button className="action-button" onClick={() => askAssistant('Why is wind modeled?')}>Why modeled?</Button>}><div className="viz-gauges"><Gauge value={snapshot.wind_speed_mps} max={15} label="Wind speed" displayValue={`${snapshot.wind_speed_mps.toFixed(1)} m/s`} color={visualColors[0]} size={175} /><Gauge value={snapshot.wind_kw} max={model.rated_power_kw} label="Power output" displayValue={formatPower(snapshot.wind_kw)} color={visualColors[1]} size={150} /></div><div className="viz-chip-row"><span className="viz-chip info">Cut-in {model.cut_in_speed_mps} m/s</span><span className="viz-chip good">{snapshot.wind_capacity_factor_pct.toFixed(1)}% capacity</span></div></VizPanel>
    <VizPanel title="Aerodynamic power curve" eyebrow="Cubic region · rated plateau · cut-out protection" className="viz-span-8"><TimeSeries labels={speeds.map(speed => `${speed} m/s`)} series={[{ name: 'Modeled turbine output', values: curve, color: visualColors[0], area: true }]} height={290} /></VizPanel>
    <VizPanel title="Energy contribution" eyebrow={`${trend.hours} h displayed range`} className="viz-span-4"><div className="viz-stat-row"><div className="viz-stat"><span>Wind energy</span><strong>{energy.toFixed(2)} kWh</strong><small>Modeled output</small><Sparkline values={trend.points.map(point => point.wind_kw)} times={trend.times} label="Wind production shape" color={chartColors.wind} /></div><div className="viz-stat"><span>Capacity factor</span><strong>{capacityFactor.toFixed(1)}%</strong><small>Range average</small><MetricBar value={capacityFactor} label="Average capacity factor" color={chartColors.wind} /></div><div className="viz-stat"><span>Peak</span><strong>{peak.toFixed(2)} kW</strong><small>of {model.rated_power_kw} kW rated</small><MetricBar value={peak} max={model.rated_power_kw} label="Peak turbine output" color={chartColors.wind} /></div></div></VizPanel>
  </div></>
}
