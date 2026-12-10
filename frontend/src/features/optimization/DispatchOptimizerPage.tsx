import { Button } from '@/shared/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { useMutation } from '@tanstack/react-query'
import { Play } from '@/shared/icons/Icons8'
import { postJson } from '@/shared/api/http-client'
import { type ScenarioResult, SHOWCASE_SCENARIO, availableScenarioHours, formatPercent, formatPower, formatSiteTime, rawAt, showcaseScenarioInput } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, Metrics } from '@/shared/components/Primitives'
import { Gauge, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { chartColors, visualColors } from '@/shared/theme/palette'
import { MetricBar, Sparkline, StatusMark } from '@/shared/components/MetricVisuals'
import { ScenarioChart, ScenarioOutcomeStats } from '@/shared/components/ScenarioVisual'

export function DispatchOptimizerPage() {
  const { rawTime, scenarioA, setScenarioA, navigate, site, snapshot, stream, trend } = useTwin()
  const step = site.config.optimizer_step_minutes
  const alignedTime = rawTime.slice(0, 14) + String(Math.floor(Number(rawTime.slice(14, 16)) / step) * step).padStart(2, '0')
  const origin = rawAt(alignedTime)
  const dispatchHours = availableScenarioHours(rawTime, site.metadata.last_raw, SHOWCASE_SCENARIO.hours, step)
  const request = showcaseScenarioInput(origin, stream.latest!, dispatchHours)
  const run = useMutation({ mutationFn: () => postJson<ScenarioResult>('/api/scenarios/evaluate', request), onSuccess: setScenarioA })
  const capacity = Number(scenarioA?.provenance.capacity_kwh ?? SHOWCASE_SCENARIO.battery_capacity_kwh)
  const maxPower = Number(scenarioA?.provenance.max_battery_power_kw ?? SHOWCASE_SCENARIO.battery_max_power_kw)
  const minSoc = Number(scenarioA?.provenance.min_soc_pct ?? SHOWCASE_SCENARIO.battery_min_soc_pct)
  const efficiency = Number(scenarioA?.provenance.assumed_round_trip_efficiency ?? SHOWCASE_SCENARIO.battery_efficiency_pct / 100)
  const importLimit = scenarioA?.schedule[0]?.grid_import_limit_kw ?? SHOWCASE_SCENARIO.grid_import_limit_kw
  const exportLimit = scenarioA?.schedule[0]?.grid_export_limit_kw ?? SHOWCASE_SCENARIO.grid_export_limit_kw
  return <>
    <Metrics items={scenarioA ? [{ label: 'Unserved EV', value: `${scenarioA.totals.unserved_ev_kwh.toFixed(2)} kWh`, caption: 'Modeled outcome', visual: <MetricBar value={scenarioA.totals.unserved_ev_kwh} max={Math.max(0.001, scenarioA.totals.baseline_without_dispatch_unserved_ev_kwh)} label="Unserved energy versus no-dispatch baseline" color={chartColors.error} /> }, { label: 'Net cost', value: `€${scenarioA.totals.net_energy_cost_eur.toFixed(3)}`, caption: 'Time-of-use tariff', visual: <StatusMark label={scenarioA.totals.net_energy_cost_eur <= 0 ? 'Net credit' : 'Net cost'} tone={scenarioA.totals.net_energy_cost_eur <= 0 ? 'good' : 'warn'} /> }, { label: 'Discharge', value: `${scenarioA.totals.battery_discharge_kwh.toFixed(2)} kWh`, caption: 'Advisory schedule', visual: <Sparkline values={scenarioA.schedule.map(row => row.battery_discharge_kw)} label="Scheduled battery discharge" color={chartColors.battery} /> }, { label: 'Starting SoC', value: `${scenarioA.initial_soc_pct.toFixed(1)}%`, caption: 'Measured at start', visual: <MetricBar value={scenarioA.initial_soc_pct} label="Starting battery charge" color={chartColors.battery} /> }] : [{ label: 'Mode', value: 'Hybrid', caption: 'Grid-connected model', visual: <StatusMark label="Grid connected" tone="good" /> }, { label: 'Solar', value: formatPower(snapshot.solar_kw), caption: 'Measured now', visual: <Sparkline values={trend.points.map(point => point.solar_kw)} times={trend.times} label="Solar power trend" color={chartColors.solar} /> }, { label: 'EV demand', value: formatPower(snapshot.observed_charging_kw), caption: 'Observed wallboxes', visual: <Sparkline values={trend.points.map(point => point.observed_charging_kw)} times={trend.times} label="EV demand trend" color={chartColors.ev} /> }, { label: 'Control', value: 'Advisory', caption: 'No equipment commands', visual: <StatusMark label="Read only" tone="neutral" /> }]} />
    <div className="viz-layout">
      <VizPanel title="Advisory dispatch schedule" eyebrow="PV · EV · battery · SoC" className="viz-span-8" action={<Button className="action-button" onClick={() => run.mutate()} disabled={run.isPending || snapshot.battery_soc_pct == null || dispatchHours < 1}><Play size={13} />{run.isPending ? 'Solving…' : scenarioA ? 'Run again' : `Optimize next ${dispatchHours} hours`}</Button>}>
        {scenarioA ? <><ScenarioChart result={scenarioA} /><VisualDetails label="Inspect schedule values"><div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Site time</TableHead><TableHead>PV</TableHead><TableHead>EV</TableHead><TableHead>Charge</TableHead><TableHead>Discharge</TableHead><TableHead>Unserved</TableHead><TableHead>SoC</TableHead></TableRow></TableHeader><TableBody>{scenarioA.schedule.map(row => <TableRow key={row.raw_time}><TableCell>{formatSiteTime(row.site_time)}</TableCell><TableCell>{row.solar_kw.toFixed(2)} kW</TableCell><TableCell>{row.observed_charging_kw.toFixed(2)} kW</TableCell><TableCell>{row.battery_charge_kw.toFixed(2)} kW</TableCell><TableCell>{row.battery_discharge_kw.toFixed(2)} kW</TableCell><TableCell>{row.unserved_ev_kw.toFixed(2)} kW</TableCell><TableCell>{row.ending_soc_pct.toFixed(1)}%</TableCell></TableRow>)}</TableBody></Table></div></VisualDetails></> : <div className="dispatch-empty"><div><Play size={28} /></div><strong>Generate the energy choreography</strong><p>The solver will visualize {dispatchHours * 60 / step} 15-minute decisions from the current twin origin, including deficit and surplus intervals.</p></div>}
        {run.isError && <p role="alert" className="error-text">{String(run.error)}</p>}
      </VizPanel>
      <div className="viz-span-4 viz-side-stack">
        <VizPanel title="Battery envelope" eyebrow="Showcase scenario constraints"><div className="viz-gauges"><Gauge value={scenarioA?.initial_soc_pct ?? snapshot.battery_soc_pct} label={scenarioA ? 'Initial SoC' : 'Current SoC'} displayValue={formatPercent(scenarioA?.initial_soc_pct ?? snapshot.battery_soc_pct)} color={visualColors[4]} /><div className="configured-limit"><strong>{maxPower} kW</strong><span>Inverter limit</span><StatusMark label="Configured" tone="neutral" /></div></div></VizPanel>
        <VizPanel title="Model constraints" eyebrow="Cost-aware hybrid advisory"><DetailRows rows={[{ label: 'Grid exchange', value: `${importLimit} kW in · ${exportLimit} kW out` }, { label: 'SoC reserve', value: `${minSoc}%` }, { label: 'Capacity', value: `${capacity} kWh` }, { label: 'Round-trip efficiency', value: `${(efficiency * 100).toFixed(0)}% assumed` }, { label: 'Interval', value: `${step} minutes` }]} /><Button className="secondary-button" onClick={() => navigate('/scenarios')}>Edit scenario inputs</Button></VizPanel>
      </div>
      {scenarioA && <VizPanel title="Modeled outcome" eyebrow={`Run ${scenarioA.run_hash.slice(0, 12)}`} className="viz-span-12"><ScenarioOutcomeStats result={scenarioA} /></VizPanel>}
    </div>
  </>
}
