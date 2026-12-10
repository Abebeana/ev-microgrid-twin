import { type ScenarioResult } from '@/shared/api/contracts'
import { TimeSeries } from '@/shared/charts/Visuals'
import { Sparkline } from './MetricVisuals'
import { chartColors, visualColors } from '@/shared/theme/palette'

export function ScenarioChart({ result, height = 310 }: { result: ScenarioResult; height?: number }) {
  return <TimeSeries
    labels={result.schedule.map(row => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(row.site_time)))}
    series={[
      { name: 'Solar · live/estimated scenario', values: result.schedule.map(row => row.solar_kw), color: visualColors[2], area: true },
      { name: 'Wind · modeled scenario', values: result.schedule.map(row => row.wind_kw), color: visualColors[0] },
      { name: 'EV demand · live/estimated scenario', values: result.schedule.map(row => row.observed_charging_kw), color: visualColors[1] },
      { name: 'Grid import', values: result.schedule.map(row => row.grid_import_kw), color: visualColors[3], type: 'bar' },
      { name: 'Grid export', values: result.schedule.map(row => -row.grid_export_kw), color: chartColors.gridExport, type: 'bar' },
      { name: 'Battery charge', values: result.schedule.map(row => -row.battery_charge_kw), color: visualColors[4], type: 'bar' },
      { name: 'Battery discharge', values: result.schedule.map(row => row.battery_discharge_kw), color: visualColors[0], type: 'bar' },
      { name: 'Ending SoC', values: result.schedule.map(row => row.ending_soc_pct), color: chartColors.battery, dashed: true, yAxisIndex: 1 },
    ]}
    secondaryUnit="%"
    secondaryMin={0}
    secondaryMax={100}
    height={height}
    zoom={result.schedule.length > 16}
  />
}

export function ScenarioOutcomeStats({ result }: { result: ScenarioResult }) {
  const served = Math.max(0, result.totals.baseline_without_dispatch_unserved_ev_kwh - result.totals.unserved_ev_kwh)
  return <div className="viz-stat-row"><div className="viz-stat"><span>Net cost</span><strong>€{result.totals.net_energy_cost_eur.toFixed(3)}</strong><small>Imports less export revenue</small><Sparkline values={result.schedule.map(row => row.grid_import_kw * row.buy_eur_per_kwh - row.grid_export_kw * row.sell_eur_per_kwh)} label="Net cost rate by interval" color={chartColors.accent} /></div><div className="viz-stat"><span>Grid in / out</span><strong>{result.totals.grid_import_kwh.toFixed(2)} / {result.totals.grid_export_kwh.toFixed(2)}</strong><small>kWh across schedule</small><Sparkline values={result.schedule.map(row => row.grid_import_kw - row.grid_export_kw)} label="Net grid exchange by interval" color={chartColors.gridImport} /></div><div className="viz-stat"><span>Curtailed</span><strong>{result.totals.curtailed_renewable_kwh.toFixed(2)} kWh</strong><small>Modeled renewable surplus</small><Sparkline values={result.schedule.map(row => row.curtailed_renewable_kw)} label="Curtailed renewable power" color={chartColors.solar} /></div><div className="viz-stat"><span>Discharge</span><strong>{result.totals.battery_discharge_kwh.toFixed(2)} kWh</strong><small>{served.toFixed(2)} kWh deficit avoided</small><Sparkline values={result.schedule.map(row => row.battery_discharge_kw)} label="Battery discharge by interval" color={chartColors.battery} /></div><div className="viz-stat"><span>Emissions</span><strong>{result.totals.grid_emissions_kg.toFixed(3)} kg</strong><small>Scenario grid emissions</small><Sparkline values={result.schedule.map(row => row.grid_import_kw * row.grid_carbon_kg_per_kwh)} label="Grid emissions rate by interval" color={chartColors.error} /></div></div>
}
