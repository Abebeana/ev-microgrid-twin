import { formatPercent } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, KeyNumbers, TimeRange } from '@/shared/components/Primitives'
import { Gauge, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'
import { TrendChart } from '@/shared/charts/TrendChart'
import { DistributionBar, MetricBar, StatusMark } from '@/shared/components/MetricVisuals'
import { chartColors } from '@/shared/theme/palette'
import { BatteryPhysicsLab } from './BatteryPhysicsLab'

export function BatteryStatePage() {
  const { snapshot, site } = useTwin()
  const stored = snapshot.battery_soc_pct == null ? null : snapshot.battery_soc_pct / 100 * site.config.battery_capacity_kwh
  const usable = snapshot.battery_soc_pct == null ? null : Math.max(0, (snapshot.battery_soc_pct - site.config.battery_min_soc_pct) / 100 * site.config.battery_capacity_kwh)
  return <><KeyNumbers /><div className="viz-layout">
    <VizPanel title="State-of-charge trajectory" eyebrow="Measured storage history" className="viz-span-8" action={<TimeRange />}><TrendChart series={['battery_soc_pct']} height={350} zoom /></VizPanel>
    <VizPanel title="Storage state" eyebrow="Battery energy system" className="viz-span-4"><div className="viz-gauges"><Gauge value={snapshot.battery_soc_pct} label="State of charge" displayValue={formatPercent(snapshot.battery_soc_pct)} color={visualColors[4]} size={180} /></div><div className="viz-chip-row"><span className="viz-chip info">Reserve {site.config.battery_min_soc_pct}%</span><span className={`viz-chip ${snapshot.battery_temp_c == null ? '' : 'good'}`}>{snapshot.battery_temp_c == null ? 'Temperature unavailable' : `${snapshot.battery_temp_c.toFixed(1)} °C`}</span></div></VizPanel>
    <VizPanel title="Energy envelope" eyebrow="SoC applied to configured capacity" className="viz-span-12">
      {snapshot.battery_soc_pct == null ? <div className="battery-envelope-missing" role="status">SoC unavailable · stored energy cannot be derived</div> : <div className="battery-envelope"><DistributionBar label="Battery energy envelope" items={[{ name: 'Reserve %', value: site.config.battery_min_soc_pct, color: '#7d818c' }, { name: 'Usable %', value: Math.max(0, snapshot.battery_soc_pct - site.config.battery_min_soc_pct), color: chartColors.battery }, { name: 'Remaining %', value: Math.max(0, 100 - snapshot.battery_soc_pct), color: chartColors.neutral }]} /></div>}
      <div className="viz-stat-row"><div className="viz-stat"><span>Stored</span><strong>{stored == null ? 'No data' : `${stored.toFixed(2)} kWh`}</strong><small>of {site.config.battery_capacity_kwh} kWh nominal</small><MetricBar value={stored} max={site.config.battery_capacity_kwh} label="Stored energy" color={chartColors.battery} /></div><div className="viz-stat"><span>Above reserve</span><strong>{usable == null ? 'No data' : `${usable.toFixed(2)} kWh`}</strong><small>Before losses</small><MetricBar value={usable} max={site.config.battery_capacity_kwh * (100 - site.config.battery_min_soc_pct) / 100} label="Usable energy above reserve" color={chartColors.battery} /></div><div className="viz-stat"><span>Inverter</span><strong>{site.config.battery_max_power_kw} kW</strong><small>Configured maximum</small><StatusMark label="Power limit" /></div></div><VisualDetailsForBattery />
    </VizPanel>
    <BatteryPhysicsLab />
  </div></>
}

function VisualDetailsForBattery() {
  const { site } = useTwin()
  return <DetailRows rows={[{ label: 'Round-trip efficiency', value: `${site.config.battery_model_efficiency * 100}% assumed` }, { label: 'Minimum SoC', value: `${site.config.battery_min_soc_pct}%` }]} />
}
