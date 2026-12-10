import { Activity, PlugZap } from '@/shared/icons/Icons8'
import { formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, Metrics, TimeRange } from '@/shared/components/Primitives'
import { Gauge, TimeSeries, VizPanel } from '@/shared/charts/Visuals'
import { chartColors, visualColors } from '@/shared/theme/palette'
import { DeltaMark, MetricBar, StatusMark } from '@/shared/components/MetricVisuals'
import { EnergyFlow } from '@/features/overview/EnergyFlowDiagram'

export function GridConnectionPage() {
  const { site, snapshot, trend } = useTwin()
  const grid = site.config.grid_connection!
  const utilization = Math.max(snapshot.grid_import_kw / grid.max_import_kw, snapshot.grid_export_kw / grid.max_export_kw) * 100
  const imported = trend.points.reduce((sum, point) => sum + point.grid_import_kw * trend.bin_minutes / 60, 0)
  const exported = trend.points.reduce((sum, point) => sum + point.grid_export_kw * trend.bin_minutes / 60, 0)
  const labels = trend.points.map(point => new Intl.DateTimeFormat('en-GB', { timeZone: site.config.site_timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(point.site_time)))
  const tariffPeriods = site.config.tariff?.periods ?? []
  const maxBuy = Math.max(0.001, snapshot.buy_eur_per_kwh, ...tariffPeriods.map(period => period.buy_eur_per_kwh))
  const maxCarbon = Math.max(0.001, snapshot.grid_carbon_kg_per_kwh, ...tariffPeriods.map(period => period.grid_carbon_kg_per_kwh))
  const energyScale = Math.max(0.001, imported, exported)
  return <>
    <Metrics items={[{ label: 'Grid state', value: snapshot.grid_status, caption: `${formatPower(snapshot.grid_import_kw)} in · ${formatPower(snapshot.grid_export_kw)} out`, visual: <StatusMark label="Modeled PCC" /> }, { label: 'Buy price', value: `€${snapshot.buy_eur_per_kwh.toFixed(3)}`, caption: `${snapshot.tariff_period} · scenario`, visual: <MetricBar value={snapshot.buy_eur_per_kwh} max={maxBuy} label="Buy price within configured tariff" color={chartColors.accent} /> }, { label: 'Grid carbon', value: `${snapshot.grid_carbon_kg_per_kwh.toFixed(2)} kg/kWh`, caption: `${snapshot.grid_carbon_kg_per_h.toFixed(2)} kg/h · scenario`, visual: <MetricBar value={snapshot.grid_carbon_kg_per_kwh} max={maxCarbon} label="Carbon intensity within configured tariff" color={chartColors.error} /> }, { label: 'Renewables', value: `${snapshot.renewable_self_sufficiency_pct.toFixed(1)}%`, caption: 'Solar + modeled wind / EV', visual: <MetricBar value={snapshot.renewable_self_sufficiency_pct} label="Renewable coverage" color={chartColors.wind} /> }]} />
    <div className="viz-layout">
      <VizPanel title="Utility exchange" eyebrow="Positive import · negative export" className="viz-span-8" action={<TimeRange />}><TimeSeries labels={labels} times={trend.times} series={[{ name: 'Grid import', values: trend.points.map(point => point.grid_import_kw), color: visualColors[3], area: true }, { name: 'Grid export', values: trend.points.map(point => -point.grid_export_kw), color: visualColors[4] }, { name: 'EV demand', values: trend.points.map(point => point.observed_charging_kw), color: visualColors[1], dashed: true }]} height={340} zoom /></VizPanel>
      <VizPanel title="Point of connection" eyebrow="400 V · 50 Hz · modeled interface" className="viz-span-4"><div className="grid-connected"><span><PlugZap size={34} /></span><strong>{snapshot.grid_status.toUpperCase()}</strong><small>{snapshot.grid_net_kw >= 0 ? '+' : ''}{snapshot.grid_net_kw.toFixed(2)} kW net exchange</small></div><div className="viz-gauges"><Gauge value={utilization} label="Connection utilization" displayValue={`${utilization.toFixed(0)}%`} color={visualColors[4]} size={155} /></div><div className="viz-chip-row"><span className="viz-chip info">{snapshot.grid_voltage_kv} kV</span><span className="viz-chip good">{snapshot.grid_frequency_hz.toFixed(1)} Hz</span></div></VizPanel>
      <VizPanel title="Energy balance" eyebrow="Uncontrolled residual exchange" className="viz-span-8"><EnergyFlow /></VizPanel>
      <VizPanel title="Connection economics" eyebrow={`${trend.hours} h displayed range`} className="viz-span-4"><div className="viz-stat-row"><div className="viz-stat"><span>Imported</span><strong>{imported.toFixed(2)} kWh</strong><small>Modeled residual</small><MetricBar value={imported} max={energyScale} label="Imported energy" color={chartColors.gridImport} /></div><div className="viz-stat"><span>Exported</span><strong>{exported.toFixed(2)} kWh</strong><small>Modeled residual</small><MetricBar value={exported} max={energyScale} label="Exported energy" color={chartColors.gridExport} /></div><div className="viz-stat"><span>Cost rate</span><strong>€{snapshot.energy_cost_eur_per_h.toFixed(3)}/h</strong><small>Export revenue included</small><DeltaMark value={snapshot.energy_cost_eur_per_h} label="Current cost rate" /></div></div><DetailRows rows={[{ label: 'Import limit', value: `${grid.max_import_kw} kW` }, { label: 'Export limit', value: `${grid.max_export_kw} kW` }, { label: 'Sell price', value: `€${snapshot.sell_eur_per_kwh.toFixed(3)}/kWh` }]} /></VizPanel>
      <VizPanel title="Grid-aware controls" eyebrow="Cost, carbon, outages, and renewable dispatch" className="viz-span-12"><div className="viz-chip-row"><span className="viz-chip info"><Activity size={12} /> Time-of-use optimization</span><span className="viz-chip info">Grid-outage what-if</span><span className="viz-chip info">Wind scaling</span><span className="viz-chip">Advisory only · no equipment commands</span></div></VizPanel>
    </div>
  </>
}
