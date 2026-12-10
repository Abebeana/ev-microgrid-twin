import { Button } from '@/shared/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight, GitCompareArrows, SlidersHorizontal } from '@/shared/icons/Icons8'
import { getJson } from '@/shared/api/http-client'
import { type ScenarioInput, type ScenarioResult, formatSiteTime } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { Unavailable } from '@/shared/components/Primitives'
import { TimeSeries, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'
import { StatusMark } from '@/shared/components/MetricVisuals'

type SavedRun = { run_hash: string; actor: string; created_at: string; request: ScenarioInput; totals: ScenarioResult['totals'] }

function sameWindow(a: ScenarioResult, b: ScenarioResult): boolean {
  return a.provenance.source_sha256 === b.provenance.source_sha256 && a.schedule.length === b.schedule.length && a.schedule.every((row, index) => row.raw_time === b.schedule[index].raw_time)
}

const signed = (value: number, digits = 2) => `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`

export function ScenarioComparisonPage() {
  const { scenarioA, scenarioB, setScenarioA, setScenarioB, navigate, askAssistant } = useTwin()
  const saved = useQuery({ queryKey: ['saved-scenarios'], queryFn: () => getJson<SavedRun[]>('/api/scenarios/saved') })
  const restore = useMutation({ mutationFn: ({ hash }: { hash: string; slot: 'A' | 'B' }) => getJson<{ result: ScenarioResult }>(`/api/scenarios/saved/${hash}`), onSuccess: (data, variables) => { if (variables.slot === 'A') setScenarioA(data.result); else setScenarioB(data.result) } })
  const comparable = scenarioA && scenarioB && sameWindow(scenarioA, scenarioB)
  const metricKeys = ['grid_import_kwh', 'grid_export_kwh', 'battery_discharge_kwh', 'curtailed_renewable_kwh', 'unserved_ev_kwh'] as const
  const metricLabels = { grid_import_kwh: 'Grid import', grid_export_kwh: 'Grid export', battery_discharge_kwh: 'Battery discharge', curtailed_renewable_kwh: 'Curtailed renewables', unserved_ev_kwh: 'Unserved EV' }
  const costDelta = comparable ? scenarioB.totals.net_energy_cost_eur - scenarioA.totals.net_energy_cost_eur : 0
  const emissionsDelta = comparable ? scenarioB.totals.grid_emissions_kg - scenarioA.totals.grid_emissions_kg : 0
  const costLeader = costDelta < 0 ? 'What-if' : 'Baseline'
  return <div className="comparison-page">
    <div className="comparison-run-grid">
      {([
        { key: 'A' as const, name: 'Baseline', result: scenarioA },
        { key: 'B' as const, name: 'What-if', result: scenarioB },
      ]).map(item => <div className={`comparison-run-card ${item.key.toLowerCase()}`} key={item.key}>
        <div className="comparison-run-head"><span className="scenario-run-token">{item.key}</span><div><strong>{item.name}</strong><small>{item.result ? `Run ${item.key} · ${item.result.schedule.length} decisions` : 'Not run'}</small></div>{item.result && <StatusMark label={item.result.risk.level} tone={item.result.risk.level === 'low' ? 'good' : item.result.risk.level === 'medium' ? 'warn' : 'error'} />}</div>
        <div className="comparison-run-stats"><span>Net cost<strong>{item.result ? `€${item.result.totals.net_energy_cost_eur.toFixed(2)}` : '—'}</strong></span><span>Unserved EV<strong>{item.result ? `${item.result.totals.unserved_ev_kwh.toFixed(2)} kWh` : '—'}</strong></span><span>Model inputs<strong>{item.result ? `${item.result.confidence.score_pct}%` : '—'}</strong></span></div>
      </div>)}
      <Button className="secondary-button comparison-edit-button" onClick={() => navigate('/scenarios')}><SlidersHorizontal size={15} /> Edit runs</Button>
    </div>
    <div className="comparison-layout">
      <VizPanel title="Outcome comparison" eyebrow={comparable ? 'Same twin window' : 'Two runs · one decision'} action={comparable ? <Button className="action-button" onClick={() => askAssistant('Compare these runs')}>Explain this comparison</Button> : undefined}>
        {comparable ? <>
          <div className="comparison-decision-summary">
            <div className={`comparison-cost-callout ${costDelta < 0 ? 'b' : 'a'}`}><span>Net cost</span><strong>{Math.abs(costDelta) < 0.0005 ? 'Same cost' : `${costLeader} saves €${Math.abs(costDelta).toFixed(2)}`}</strong><small>What-if − Baseline: {signed(costDelta, 3)} €</small></div>
            <div><span>Emissions · B − A</span><strong>{signed(emissionsDelta)} <small>kg</small></strong></div>
            <div><span>Risk</span><strong>{scenarioA.risk.level} <ArrowRight size={14} /> {scenarioB.risk.level}</strong></div>
          </div>
          <div className="comparison-metric-list">{metricKeys.map(key => {
            const a = scenarioA.totals[key]
            const b = scenarioB.totals[key]
            const max = Math.max(0.001, a, b)
            const delta = b - a
            return <div className="comparison-metric" key={key}>
              <div className="comparison-metric-head"><strong>{metricLabels[key]}</strong><span className={delta === 0 ? '' : delta < 0 ? 'down' : 'up'}>{signed(delta)} kWh <small>B − A</small></span></div>
              <div className="comparison-bar-row"><span className="a">A</span><div className="comparison-bar-track"><i className="a" style={{ width: `${a / max * 100}%` }} /></div><strong>{a.toFixed(2)}</strong></div>
              <div className="comparison-bar-row"><span className="b">B</span><div className="comparison-bar-track"><i className="b" style={{ width: `${b / max * 100}%` }} /></div><strong>{b.toFixed(2)}</strong></div>
            </div>
          })}</div>
          <VisualDetails label="Compare numeric outcomes"><div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Outcome</TableHead><TableHead>Baseline (A)</TableHead><TableHead>What-if (B)</TableHead><TableHead>B − A</TableHead></TableRow></TableHeader><TableBody>{metricKeys.map(key => <TableRow key={key}><TableHead scope="row">{metricLabels[key]}</TableHead><TableCell>{scenarioA.totals[key].toFixed(2)} kWh</TableCell><TableCell>{scenarioB.totals[key].toFixed(2)} kWh</TableCell><TableCell>{signed(scenarioB.totals[key] - scenarioA.totals[key])} kWh</TableCell></TableRow>)}</TableBody></Table></div></VisualDetails>
        </> : scenarioA && scenarioB ? <Unavailable title="Different time windows" reason="Use the same start time and horizon for both runs." action={<Button className="action-button" onClick={() => navigate('/scenarios')}>Open scenario builder</Button>} /> : <div className="scenario-empty comparison-empty"><div className="scenario-empty-flow" aria-hidden="true"><span>A</span><span>B</span><ArrowRight size={17} /><span className="active"><GitCompareArrows size={20} /></span></div><strong>Add Baseline and What-if</strong><div className="scenario-empty-metrics"><span>Run both</span><span>Compare here</span></div><Button className="action-button" onClick={() => navigate('/scenarios')}>Open scenario builder</Button></div>}
      </VizPanel>
      <VizPanel title="Saved runs" eyebrow="Restore into A or B" className="comparison-saved-panel">{saved.isError ? <div role="alert"><p className="error-text">{String(saved.error)}</p><Button className="secondary-button" onClick={() => saved.refetch()}>Retry</Button></div> : saved.isPending ? <p className="quiet">Loading saved runs…</p> : saved.data?.length ? <div className="saved-list comparison-saved-list">{saved.data.map(run => <div key={run.run_hash}><strong>{run.totals.net_energy_cost_eur == null ? `${run.request.hours} h` : `€${run.totals.net_energy_cost_eur.toFixed(2)} · ${run.request.hours} h`}</strong><span>EV ×{run.request.charging_multiplier} · PV ×{run.request.solar_multiplier}</span><small>{formatSiteTime(run.created_at)}</small><div className="saved-actions"><Button className="secondary-button" aria-label="Use as A" disabled={restore.isPending} onClick={() => restore.mutate({ hash: run.run_hash, slot: 'A' })}>A</Button><Button className="secondary-button" aria-label="Use as B" disabled={restore.isPending} onClick={() => restore.mutate({ hash: run.run_hash, slot: 'B' })}>B</Button></div></div>)}</div> : <p className="quiet">No saved runs yet.</p>}{restore.isError && <p role="alert" className="error-text">Could not restore run: {String(restore.error)}</p>}</VizPanel>
    </div>
    {comparable && <VizPanel title="Battery over time" eyebrow="Baseline vs What-if"><TimeSeries labels={scenarioA.schedule.map(row => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(row.site_time)))} series={[{ name: 'Baseline · battery discharge', values: scenarioA.schedule.map(row => row.battery_discharge_kw), color: visualColors[1] }, { name: 'What-if · battery discharge', values: scenarioB.schedule.map(row => row.battery_discharge_kw), color: visualColors[0] }, { name: 'Baseline · unserved', values: scenarioA.schedule.map(row => row.unserved_ev_kw), color: visualColors[3], dashed: true }, { name: 'What-if · unserved', values: scenarioB.schedule.map(row => row.unserved_ev_kw), color: visualColors[2], dashed: true }]} height={280} zoom={scenarioA.schedule.length > 16} /></VizPanel>}
  </div>
}
