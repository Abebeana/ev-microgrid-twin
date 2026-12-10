import { Label } from '@/shared/ui/label'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { NativeSelect } from '@/shared/ui/native-select'
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Car, Check, ChevronDown, Clock3, GitCompareArrows, Play, Save, SlidersHorizontal, Sun, Wind, Zap } from '@/shared/icons/Icons8'
import { postJson } from '@/shared/api/http-client'
import { type ScenarioInput, type ScenarioResult, SHOWCASE_SCENARIO, availableScenarioHours, defaultScenarioInput, formatSiteTime, liveScenarioContext, rawAt } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows } from '@/shared/components/Primitives'
import { VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { StatusMark } from '@/shared/components/MetricVisuals'
import { ScenarioChart } from '@/shared/components/ScenarioVisual'

export function ScenarioBuilderPage() {
  const { rawTime, site, snapshot, stream, scenarioA, scenarioB, setScenarioA, setScenarioB, navigate } = useTwin()
  const queryClient = useQueryClient()
  const [hours, setHours] = useState(SHOWCASE_SCENARIO.hours)
  const [charging, setCharging] = useState(SHOWCASE_SCENARIO.charging_pct)
  const [solar, setSolar] = useState(SHOWCASE_SCENARIO.solar_pct)
  const [wind, setWind] = useState(SHOWCASE_SCENARIO.wind_pct)
  const [windSpeed, setWindSpeed] = useState(SHOWCASE_SCENARIO.wind_speed_pct)
  const [capacity, setCapacity] = useState(String(SHOWCASE_SCENARIO.battery_capacity_kwh))
  const [maxPower, setMaxPower] = useState(String(SHOWCASE_SCENARIO.battery_max_power_kw))
  const [minSoc, setMinSoc] = useState(String(SHOWCASE_SCENARIO.battery_min_soc_pct))
  const [efficiency, setEfficiency] = useState(String(SHOWCASE_SCENARIO.battery_efficiency_pct))
  const [buyPrice, setBuyPrice] = useState(SHOWCASE_SCENARIO.buy_price_pct)
  const [sellPrice, setSellPrice] = useState(SHOWCASE_SCENARIO.sell_price_pct)
  const [outage, setOutage] = useState('')
  const [gridLimit, setGridLimit] = useState(String(SHOWCASE_SCENARIO.grid_import_limit_kw))
  const [exportLimit, setExportLimit] = useState(String(SHOWCASE_SCENARIO.grid_export_limit_kw))
  const [lastInput, setLastInput] = useState<ScenarioInput | null>(null)
  const [lastResult, setLastResult] = useState<ScenarioResult | null>(null)
  const [slot, setSlot] = useState<'A' | 'B'>('A')
  const step = site.config.optimizer_step_minutes
  const effectiveHours = availableScenarioHours(rawTime, site.metadata.last_raw, hours, step)
  const build = (): ScenarioInput => {
    const alignedTime = rawTime.slice(0, 14) + String(Math.floor(Number(rawTime.slice(14, 16)) / step) * step).padStart(2, '0')
    const origin = rawAt(alignedTime)
    return {
    ...defaultScenarioInput(origin, effectiveHours),
    live_context: liveScenarioContext(stream.latest!, origin),
    charging_multiplier: charging / 100, solar_multiplier: solar / 100,
    wind_multiplier: wind / 100, wind_speed_multiplier: windSpeed / 100,
    battery_capacity_kwh: Number(capacity), battery_max_power_kw: Number(maxPower),
    battery_min_soc_pct: Number(minSoc), battery_round_trip_efficiency: Number(efficiency) / 100,
    buy_price_multiplier: buyPrice / 100, sell_price_multiplier: sellPrice / 100,
    outage_wallbox_id: outage || null, grid_import_limit_kw: Number(gridLimit),
    grid_export_limit_kw: Number(gridLimit) === 0 ? 0 : Number(exportLimit),
    }
  }
  const run = useMutation({ mutationFn: ({ request }: { request: ScenarioInput; slot: 'A' | 'B' }) => postJson<ScenarioResult>('/api/scenarios/evaluate', request), onSuccess: (result, variables) => { setLastInput(variables.request); setLastResult(result); if (variables.slot === 'A') setScenarioA(result); else setScenarioB(result) } })
  const save = useMutation({ mutationFn: () => postJson('/api/scenarios/save', { scenario: lastInput }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['saved-scenarios'] }) })
  const displayed = slot === 'A' ? scenarioA : scenarioB
  const slotName = slot === 'A' ? 'Baseline' : 'What-if'
  const canCompare = Boolean(scenarioA && scenarioB)
  const saveDisplayed = Boolean(displayed && lastResult?.run_hash === displayed.run_hash)
  return <div className="scenario-builder">
    <div className="scenario-run-picker" role="group" aria-label="Scenario run">
      {([
        { key: 'A' as const, name: 'Baseline', result: scenarioA },
        { key: 'B' as const, name: 'What-if', result: scenarioB },
      ]).map(item => <button
        type="button"
        key={item.key}
        className={`scenario-run-card ${item.key.toLowerCase()} ${slot === item.key ? 'selected' : ''}`}
        aria-label={`Run as ${item.key}`}
        aria-pressed={slot === item.key}
        onClick={() => setSlot(item.key)}
      >
        <span className="scenario-run-token">{item.key}</span>
        <span className="scenario-run-copy"><strong>{item.name}</strong><small>{item.result ? `€${item.result.totals.net_energy_cost_eur.toFixed(2)} · ${item.result.risk.level} risk` : 'Not run'}</small></span>
        <span className="scenario-run-state">{slot === item.key ? <><Check size={14} /> Selected</> : item.result ? 'View' : ''}</span>
      </button>)}
      <Button type="button" className="secondary-button scenario-compare-button" disabled={!canCompare} onClick={() => navigate('/compare')}><GitCompareArrows size={15} /> Compare runs</Button>
    </div>
    <div className="scenario-builder-layout">
      <VizPanel title="Setup" eyebrow="1 · Adjust inputs" className="scenario-setup-panel">
        <form className="scenario-form" onSubmit={event => { event.preventDefault(); run.mutate({ request: build(), slot }) }}>
          <div className="scenario-context"><Clock3 size={16} /><div><span>Live origin</span><strong>{formatSiteTime(snapshot.site_time)}</strong></div><span>MQTT</span></div>
          <div className="form-row scenario-horizon"><Label htmlFor="scenario-hours">Forecast horizon</Label><NativeSelect id="scenario-hours" value={hours} onChange={event => setHours(Number(event.target.value))}>{[1, 2, 3, 4, 6, 12, 24].map(value => <option key={value} value={value}>{value} hour{value > 1 ? 's' : ''}</option>)}</NativeSelect></div>
          <fieldset className="scenario-group scenario-core-controls"><legend>Energy</legend>
            <div className="form-row"><Label className="scenario-control-label" htmlFor="scenario-charging"><Car size={15} /> EV demand <strong>{charging}%</strong></Label><Input id="scenario-charging" type="range" min={0} max={200} step={5} value={charging} onChange={event => setCharging(Number(event.target.value))} /></div>
            <div className="form-row"><Label className="scenario-control-label" htmlFor="scenario-solar"><Sun size={15} /> Solar input <strong>{solar}%</strong></Label><Input id="scenario-solar" type="range" min={0} max={200} step={5} value={solar} onChange={event => setSolar(Number(event.target.value))} /></div>
            <div className="form-row"><Label className="scenario-control-label" htmlFor="scenario-wind"><Wind size={15} /> Wind output <strong>{wind}%</strong></Label><Input id="scenario-wind" type="range" min={0} max={200} step={5} value={wind} onChange={event => setWind(Number(event.target.value))} /></div>
          </fieldset>
          <details className="scenario-advanced">
            <summary><SlidersHorizontal size={15} /> Battery, tariffs & grid <ChevronDown size={15} /></summary>
            <div className="scenario-advanced-body">
              <fieldset className="scenario-group"><legend>Battery</legend>
                <div className="form-row"><Label htmlFor="scenario-capacity">Capacity · kWh</Label><Input id="scenario-capacity" type="number" min="0.1" max="500" step="0.1" value={capacity} onChange={event => setCapacity(event.target.value)} required /></div>
                <div className="form-row"><Label htmlFor="scenario-power">Power limit · kW</Label><Input id="scenario-power" type="number" min="0.1" max="200" step="0.1" value={maxPower} onChange={event => setMaxPower(event.target.value)} required /></div>
                <div className="form-row"><Label htmlFor="scenario-reserve">Minimum SoC <strong>{minSoc}%</strong></Label><Input id="scenario-reserve" type="range" min={0} max={80} step={1} value={minSoc} onChange={event => setMinSoc(event.target.value)} /></div>
                <div className="form-row"><Label htmlFor="scenario-efficiency">Round-trip efficiency <strong>{efficiency}%</strong></Label><Input id="scenario-efficiency" type="range" min={50} max={100} step={1} value={efficiency} onChange={event => setEfficiency(event.target.value)} /></div>
              </fieldset>
              <fieldset className="scenario-group"><legend>Weather & grid</legend>
                <div className="form-row"><Label htmlFor="scenario-wind-speed">Wind speed <strong>{windSpeed}%</strong></Label><Input id="scenario-wind-speed" type="range" min={0} max={200} step={5} value={windSpeed} onChange={event => setWindSpeed(Number(event.target.value))} /></div>
                <div className="form-row"><Label htmlFor="scenario-buy">Buy tariff <strong>{buyPrice}%</strong></Label><Input id="scenario-buy" type="range" min={0} max={300} step={5} value={buyPrice} onChange={event => setBuyPrice(Number(event.target.value))} /></div>
                <div className="form-row"><Label htmlFor="scenario-sell">Sell tariff <strong>{sellPrice}%</strong></Label><Input id="scenario-sell" type="range" min={0} max={300} step={5} value={sellPrice} onChange={event => setSellPrice(Number(event.target.value))} /></div>
                <div className="form-row"><Label htmlFor="scenario-grid-limit">Grid import · kW <strong>{Number(gridLimit) === 0 ? 'OUTAGE' : ''}</strong></Label><Input id="scenario-grid-limit" type="range" min={0} max={site.config.grid_connection?.max_import_kw ?? 100} step={5} value={gridLimit} onChange={event => setGridLimit(event.target.value)} /></div>
                <div className="form-row"><Label htmlFor="scenario-export-limit">Grid export · kW</Label><Input id="scenario-export-limit" type="range" min={0} max={site.config.grid_connection?.max_export_kw ?? 50} step={5} value={exportLimit} disabled={Number(gridLimit) === 0} onChange={event => setExportLimit(event.target.value)} /></div>
                <div className="form-row"><Label htmlFor="scenario-outage">Wallbox outage</Label><NativeSelect id="scenario-outage" value={outage} onChange={event => setOutage(event.target.value)}><option value="">None</option>{site.wallboxes.map(box => <option key={box.id} value={box.id}>{box.id}</option>)}</NativeSelect></div>
              </fieldset>
            </div>
          </details>
          <div className="form-actions scenario-run-action"><Button type="submit" className="action-button" aria-label={`Evaluate scenario ${slot}`} disabled={run.isPending || snapshot.battery_soc_pct == null || effectiveHours < 1}><Play size={14} /> {run.isPending ? 'Solving…' : `Run ${slotName}`}</Button><span className={`scenario-destination ${slot.toLowerCase()}`}>{slot}</span></div>
        </form>
        {run.isError && <p role="alert" className="error-text">{String(run.error)}</p>}
        <div className="scenario-setup-meta"><span>{effectiveHours} h available</span><span>{step}-min steps</span><span>Advisory only</span></div>
      </VizPanel>
      <div className="scenario-output">
        <VizPanel title={displayed ? 'Optimized power schedule' : `${slotName} preview`} eyebrow={displayed ? `${slotName} · Run ${slot} · ${displayed.schedule.length} decisions` : `Run ${slot} · ${slotName}`} action={displayed ? <StatusMark label={`${displayed.risk.level} risk`} tone={displayed.risk.level === 'low' ? 'good' : displayed.risk.level === 'medium' ? 'warn' : 'error'} /> : <StatusMark label="Not run" tone="neutral" />}>
          {displayed ? <>
            <div className="scenario-result-summary">
              <div><span>Net cost</span><strong>€{displayed.totals.net_energy_cost_eur.toFixed(2)}</strong></div>
              <div><span>Unserved EV</span><strong>{displayed.totals.unserved_ev_kwh.toFixed(2)} <small>kWh</small></strong></div>
              <div><span>Curtailed</span><strong>{displayed.totals.curtailed_renewable_kwh.toFixed(2)} <small>kWh</small></strong></div>
              <div><span>Model inputs</span><strong>{displayed.confidence.score_pct}<small>%</small></strong></div>
            </div>
            <ScenarioChart result={displayed} height={330} />
            <div className="result-actions"><Button className="action-button" disabled={!canCompare} onClick={() => navigate('/compare')}>Compare runs <ArrowRight size={13} /></Button>{saveDisplayed && <Button className="secondary-button" disabled={save.isPending} onClick={() => save.mutate()}><Save size={13} /> Save with audit trail</Button>}{saveDisplayed && save.isSuccess && <p className="success-text">Run saved.</p>}{saveDisplayed && save.isError && <p className="error-text">{String(save.error)}</p>}</div>
          </> : <div className="scenario-empty">
            <div className="scenario-empty-flow" aria-hidden="true"><span><SlidersHorizontal size={20} /></span><ArrowRight size={17} /><span className="active"><Play size={20} /></span><ArrowRight size={17} /><span><Zap size={20} /></span></div>
            <strong>Run {slotName} to see results</strong>
            <div className="scenario-empty-metrics"><span>Cost</span><span>Power</span><span>Risk</span></div>
          </div>}
        </VizPanel>
        {displayed && <VizPanel title="Operator decision" eyebrow={`${slotName} · ${displayed.risk.level} risk`}>
          <div className="scenario-action-list">{displayed.recommendations.map(recommendation => <div key={recommendation.action}><span className={`scenario-priority ${recommendation.priority}`} /><strong>{recommendation.action}</strong><small>{recommendation.priority}</small></div>)}</div>
          <VisualDetails label="Reasons and model details"><DetailRows rows={[...displayed.recommendations.map(recommendation => ({ label: recommendation.action, value: recommendation.reason })), { label: 'Risk factors', value: displayed.risk.factors.length ? displayed.risk.factors.join(' · ') : 'No binding operational risks' }, { label: 'Confidence basis', value: displayed.confidence.basis }, ...(displayed.optimization ? [{ label: 'Optimizer', value: `${displayed.optimization.model} · ${displayed.optimization.solver}` }, { label: 'Discrete constraints', value: displayed.optimization.constraints.join(' · ') }] : []), { label: 'Run hash', value: displayed.run_hash }]} /></VisualDetails>
        </VizPanel>}
      </div>
    </div>
  </div>
}
