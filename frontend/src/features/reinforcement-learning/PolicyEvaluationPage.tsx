import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import ReactEChartsCore from 'echarts-for-react/esm/core'
import * as echarts from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { Activity, BatteryCharging, BrainCircuit, Check, ChevronLeft, ChevronRight, Clock3, Database, Pause, Play, ShieldCheck, Sun, Table2, Wind, Zap } from '@/shared/icons/Icons8'
import { Button } from '@/shared/ui/button'
import { Label } from '@/shared/ui/label'
import { NativeSelect } from '@/shared/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { DetailRows, Unavailable } from '@/shared/components/Primitives'
import { getJson } from '@/shared/api/http-client'
import { type RlExperiment, type RlMethod } from '@/shared/api/contracts'
import { chartColors } from '@/shared/theme/palette'
import { Sparkline, StatusMark } from '@/shared/components/MetricVisuals'
import './RlLab.css'

echarts.use([BarChart, LineChart, DataZoomComponent, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, CanvasRenderer])

const methods: { key: RlMethod; label: string; detail: string }[] = [
  { key: 'idle', label: 'No dispatch', detail: 'Battery stays idle' },
  { key: 'rl', label: 'PowerWise RL', detail: 'Learned from earlier history' },
  { key: 'greedy', label: 'Simple rule', detail: 'Reacts to the current interval' },
  { key: 'oracle', label: 'Lookahead bound', detail: 'Perfect future knowledge' },
]

const energy = (value: number) => `${value.toFixed(2)} kWh`
const clock = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const sourceTimestamp = (value: string) => Date.parse(`${value.replace(' ', 'T')}Z`)
const formatSourceTime = (value: string | number) => {
  const timestamp = Number(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(11, 16) : String(value)
}

function RlPanel({ eyebrow, title, action, children, className = '' }: { eyebrow: string; title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`rl-card ${className}`}><header className="rl-card-head"><div><span>{eyebrow}</span><h2>{title}</h2></div>{action}</header><div className="rl-card-body">{children}</div></section>
}

function RlDashboard({ data }: { data: RlExperiment }) {
  const [day, setDay] = useState(data.daily.at(-1)?.source_day || '')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [decisionMethod, setDecisionMethod] = useState<'rl' | 'sac'>('rl')
  const activeMethod = decisionMethod === 'sac' && data.totals.sac ? 'sac' : 'rl'
  const methodRows = data.totals.sac ? [...methods, { key: 'sac' as const, label: 'Continuous SAC', detail: 'Stable Baselines3 · continuous power action' }] : methods
  const points = data.points.filter(point => point.source_time.startsWith(day))
  const times = points.map(point => sourceTimestamp(point.source_time))
  const selectedPoint = points[Math.min(selectedIndex, Math.max(points.length - 1, 0))]
  const dayTotals = data.daily.find(row => row.source_day === day)?.methods
  const styles = getComputedStyle(document.documentElement)
  const color = (name: string) => styles.getPropertyValue(name).trim()
  const palette = {
    solar: chartColors.solar, ev: chartColors.ev, charge: chartColors.accent, discharge: chartColors.wind,
    gridImport: chartColors.gridImport, soc: chartColors.battery, text: color('--text-muted'), grid: color('--chart-grid'), border: color('--border'),
  }

  const replayPlaying = playing && selectedIndex < points.length - 1
  useEffect(() => {
    if (!replayPlaying || points.length < 2) return
    const timer = window.setInterval(() => setSelectedIndex(current => Math.min(current + 1, points.length - 1)), 850)
    return () => window.clearInterval(timer)
  }, [replayPlaying, points.length])

  const possibleSavings = data.totals.idle.net_energy_cost_eur - data.totals.oracle.net_energy_cost_eur
  const recovery = possibleSavings > 0 ? Math.max(0, Math.min(100, (data.totals.idle.net_energy_cost_eur - data.totals.rl.net_energy_cost_eur) / possibleSavings * 100)) : 0
  const gap = data.totals.rl.net_energy_cost_eur - data.totals.greedy.net_energy_cost_eur
  const matchesOracle = Math.abs(data.totals.rl.net_energy_cost_eur - data.totals.oracle.net_energy_cost_eur) <= 0.05
  const verdict = gap < -0.005
    ? `The learned policy reduced net energy cost by €${(-gap).toFixed(2)} versus the simple rule.`
    : gap > 0.005
      ? `The simple rule cost €${gap.toFixed(2)} less than the learned policy.`
      : 'The learned policy matched the simple rule on net energy cost.'

  const comparisonOption = {
    animationDuration: 650, backgroundColor: 'transparent',
    tooltip: { trigger: 'axis', backgroundColor: color('--panel-2'), borderColor: palette.border, textStyle: { color: color('--text'), fontSize: 12 }, axisPointer: { type: 'shadow', shadowStyle: { color: color('--panel-2'), opacity: .5 } }, valueFormatter: (value: unknown) => typeof value === 'number' ? `€${value.toFixed(2)}` : value },
    legend: { top: 0, right: 0, textStyle: { color: palette.text }, itemWidth: 12, itemHeight: 8 },
    grid: { left: 112, right: 24, top: 42, bottom: 32 },
    xAxis: { type: 'value', axisLabel: { color: palette.text, formatter: '€{value}' }, splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } }, axisLine: { show: false } },
    yAxis: { type: 'category', data: methodRows.map(method => method.label), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: color('--text'), fontSize: 13, fontWeight: 600 } },
    series: [
      { name: 'Net energy cost', type: 'bar', barWidth: 24, itemStyle: { color: (params: { value: number }) => params.value <= 0 ? palette.discharge : palette.gridImport, borderRadius: 0 }, data: methodRows.map(method => data.totals[method.key].net_energy_cost_eur) },
    ],
  }

  const replayOption = {
    animation: false, backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis', backgroundColor: color('--panel-2'), borderColor: palette.border, borderWidth: 1, padding: [10, 12], textStyle: { color: color('--text'), fontSize: 12 }, extraCssText: 'border-radius:4px;box-shadow:0 3px 12px rgba(0,0,0,.28);',
      axisPointer: { type: 'cross', lineStyle: { color: palette.text, opacity: .45 }, crossStyle: { color: palette.text, opacity: .45 }, label: { backgroundColor: color('--accent'), color: '#ffffff', fontSize: 10 } },
      formatter: (rows: { axisValue: string | number; marker: string; seriesName: string; value: number | [number, number | null] | null }[]) => {
        const values = rows.map(row => {
          const value = Array.isArray(row.value) ? row.value[1] : row.value
          return typeof value === 'number' ? `<div class="rl-chart-tooltip-row">${row.marker}<span>${row.seriesName}</span><strong>${value.toFixed(2)} ${row.seriesName === 'Battery SoC' ? '%' : 'kW'}</strong></div>` : ''
        }).join('')
        return `<div class="rl-chart-tooltip"><strong>${rows[0] ? formatSourceTime(rows[0].axisValue) : ''}</strong>${values}</div>`
      },
    },
    legend: { top: 0, left: 0, textStyle: { color: palette.text }, itemWidth: 16, itemHeight: 9 },
    grid: { left: 54, right: 58, top: 64, bottom: 72 },
    xAxis: { type: 'time', min: times[0], max: times[times.length - 1], axisTick: { show: false }, axisLine: { lineStyle: { color: palette.border } }, axisLabel: { color: palette.text, hideOverlap: true, formatter: (value: number) => formatSourceTime(value) } },
    yAxis: [
      { type: 'value', name: 'POWER · kW', nameTextStyle: { color: palette.text, fontSize: 10, padding: [0, 0, 0, 20] }, axisLabel: { color: palette.text }, splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } } },
      { type: 'value', name: 'SoC · %', min: 0, max: 100, nameTextStyle: { color: palette.soc, fontSize: 10 }, axisLabel: { color: palette.soc }, splitLine: { show: false } },
    ],
    dataZoom: [
      { type: 'inside', start: 0, end: 100, zoomOnMouseWheel: true, moveOnMouseMove: true },
      { type: 'slider', height: 16, bottom: 4, borderColor: 'transparent', backgroundColor: color('--panel-2'), fillerColor: 'rgba(87,148,242,.16)', handleStyle: { color: color('--accent') }, moveHandleStyle: { color: color('--accent') }, dataBackground: { lineStyle: { color: palette.border }, areaStyle: { color: color('--panel-2') } }, selectedDataBackground: { lineStyle: { color: color('--accent') }, areaStyle: { color: color('--accent-bg') } }, textStyle: { color: palette.text, fontSize: 10 } },
    ],
    series: [
      { name: 'Solar generation', type: 'line', showSymbol: false, smooth: 0.08, lineStyle: { color: palette.solar, width: 2.4 }, itemStyle: { color: palette.solar }, areaStyle: { color: palette.solar, opacity: 0.09 }, data: points.map((point, index) => [times[index], point.solar_kw]), z: 3 },
      { name: 'Wind generation · modeled', type: 'line', showSymbol: false, smooth: 0.08, lineStyle: { color: palette.discharge, width: 1.8 }, itemStyle: { color: palette.discharge }, data: points.map((point, index) => [times[index], point.wind_kw]), z: 3 },
      { name: 'EV demand', type: 'line', showSymbol: false, smooth: 0.08, lineStyle: { color: palette.ev, width: 2.4 }, itemStyle: { color: palette.ev }, data: points.map((point, index) => [times[index], point.observed_ev_kw]), z: 4, markLine: selectedPoint ? { silent: true, symbol: 'none', animation: false, label: { show: true, formatter: 'DECISION', color: color('--text'), fontSize: 9, position: 'insideEndTop' }, lineStyle: { color: color('--text'), width: 1, type: 'solid', opacity: 0.55 }, data: [{ xAxis: sourceTimestamp(selectedPoint.source_time) }] } : undefined },
      { name: 'Grid import', type: 'bar', barMaxWidth: 10, itemStyle: { color: palette.gridImport, opacity: 0.45 }, data: points.map((point, index) => [times[index], point.outcomes[activeMethod].grid_import_kwh * 4]), z: 1 },
      { name: 'Grid export', type: 'bar', barMaxWidth: 10, itemStyle: { color: palette.soc, opacity: 0.45 }, data: points.map((point, index) => [times[index], -point.outcomes[activeMethod].grid_export_kwh * 4]), z: 1 },
      { name: 'Battery charging', type: 'bar', stack: 'battery', barMaxWidth: 14, itemStyle: { color: palette.charge, opacity: 0.8 }, data: points.map((point, index) => [times[index], point.outcomes[activeMethod].battery_kw < 0 ? point.outcomes[activeMethod].battery_kw : null]), z: 2 },
      { name: 'Battery discharging', type: 'bar', stack: 'battery', barMaxWidth: 14, itemStyle: { color: palette.discharge, opacity: 0.8 }, data: points.map((point, index) => [times[index], point.outcomes[activeMethod].battery_kw > 0 ? point.outcomes[activeMethod].battery_kw : null]), z: 2 },
      { name: 'Battery SoC', type: 'line', yAxisIndex: 1, showSymbol: false, smooth: 0.2, lineStyle: { color: palette.soc, width: 2, type: 'dashed' }, itemStyle: { color: palette.soc }, data: points.map((point, index) => [times[index], point.outcomes[activeMethod].ending_soc_pct]), z: 5 },
    ],
  }

  const selectDay = (value: string) => {
    setDay(value)
    setSelectedIndex(0)
    setPlaying(false)
  }
  const batteryState = !selectedPoint ? 'Waiting' : selectedPoint.outcomes[activeMethod].battery_kw > 0.001 ? 'Discharging' : selectedPoint.outcomes[activeMethod].battery_kw < -0.001 ? 'Charging' : 'Idle'

  return <div className="rl-experience">
    <section className="rl-hero">
      <div className="rl-hero-grid" aria-hidden="true" />
      <div className="rl-hero-copy">
        <div className="rl-kicker"><BrainCircuit size={17} /> POWERWISE · LEARNING INTELLIGENCE</div>
        <h2>Energy decisions.<br /><span>Learned from reality.</span></h2>
        <p>A battery policy trained on earlier SOFIE history, then challenged on days it had never seen. No equipment commands. No future-data shortcuts.</p>
        <div className="rl-trust-pills"><span><ShieldCheck size={15} /> Held-out validated</span><span><Database size={15} /> {data.experiment.training_episodes} training episodes</span><span><Clock3 size={15} /> 15-minute decisions</span></div>
      </div>
      <div className="rl-hero-result">
        <div className="rl-score-ring">
          <svg viewBox="0 0 160 160" aria-hidden="true"><circle className="rl-score-track" cx="80" cy="80" r="66" /><circle className="rl-score-value" cx="80" cy="80" r="66" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - recovery} /></svg>
          <div><strong>{recovery.toFixed(1)}%</strong><span>of achievable<br />savings captured</span></div>
        </div>
        <div className="rl-hero-result-copy"><span className="rl-live-dot" />{matchesOracle ? 'Lookahead cost matched' : 'Held-out evaluation complete'}<strong>€{(-gap).toFixed(2)}</strong><small>saved versus the simple rule</small></div>
      </div>
    </section>

    <section className="rl-outcome-strip" aria-label="Experiment highlights">
      <div><span>RL net credit</span><strong>€{(-data.totals.rl.net_energy_cost_eur).toFixed(2)}</strong><small>{data.experiment.test_steps} unseen intervals</small><Sparkline values={data.daily.map(row => -row.methods.rl.net_energy_cost_eur)} label="Daily RL net credit" color={chartColors.accent} /></div>
      <div><span>Unserved EV</span><strong>{energy(data.totals.rl.unserved_ev_kwh)}</strong><small>Reliability constraint</small><Sparkline values={data.daily.map(row => row.methods.rl.unserved_ev_kwh)} label="Daily unserved EV" color={chartColors.error} /></div>
      <div><span>Gap to simple rule</span><strong>{gap >= 0 ? '+' : '−'}€{Math.abs(gap).toFixed(2)}</strong><small>Negative favors RL</small><Sparkline values={data.daily.map(row => row.methods.rl.net_energy_cost_eur - row.methods.greedy.net_energy_cost_eur)} label="Daily cost gap to simple rule" color={chartColors.battery} /></div>
      <div><span>Held-out window</span><strong>{data.source.test_days} days</strong><small>{data.source.test_first.slice(0, 10)} → {data.source.test_last.slice(0, 10)}</small><StatusMark label="Evaluation complete" tone="good" /></div>
    </section>

    <div className="rl-comparison-grid">
      <RlPanel eyebrow="WHAT THE TEST FOUND" title="Every method, same energy challenge" className="rl-comparison-card">
        <p className="rl-panel-intro">Negative net cost is export revenue exceeding import cost. Every method serves all observed EV demand.</p>
        <div role="img" aria-label="Comparison of net energy cost by dispatch method"><ReactEChartsCore echarts={echarts} option={comparisonOption} style={{ height: 292 }} notMerge /></div>
      </RlPanel>
      <RlPanel eyebrow="THE VERDICT" title={gap < -0.005 ? 'The agent beat the simple rule' : 'The held-out result is in'} className="rl-verdict-card">
        <div className="rl-verdict-icon"><Check size={28} /></div>
        <h3>{verdict}</h3>
        <p>{matchesOracle ? 'The learned policy reached the perfect-lookahead economic result under identical constraints.' : 'The comparison uses identical episodes, starting battery states, wind, tariffs, grid limits, and physical constraints.'}</p>
        <div className="rl-verdict-stats"><div><span>Cost gap to oracle</span><strong>€{Math.abs(data.totals.rl.net_energy_cost_eur - data.totals.oracle.net_energy_cost_eur).toFixed(2)}</strong></div><div><span>RL grid emissions</span><strong>{data.totals.rl.grid_emissions_kg.toFixed(1)} kg</strong></div></div>
        <p className="rl-honesty"><ShieldCheck size={15} /> Modeled export revenue is not a utility earnings forecast.</p>
      </RlPanel>
    </div>

    <RlPanel eyebrow="INTERACTIVE DECISION SIMULATION" title="See how the battery responds" className="rl-replay-card" action={<div className="rl-replay-actions">{data.totals.sac && <NativeSelect aria-label="Replay policy" value={activeMethod} onChange={event => setDecisionMethod(event.target.value as 'rl' | 'sac')}><option value="rl">Tabular Q</option><option value="sac">Continuous SAC</option></NativeSelect>}<div className="rl-day-selector"><Label htmlFor="rl-day">Test day</Label><NativeSelect id="rl-day" value={day} onChange={event => selectDay(event.target.value)}>{data.daily.map(row => <option key={row.source_day} value={row.source_day}>{row.source_day}</option>)}</NativeSelect></div><Button className="secondary-button" aria-label={replayPlaying ? 'Pause decisions' : 'Play decisions'} aria-pressed={replayPlaying} onClick={() => { if (selectedIndex >= points.length - 1) { setSelectedIndex(0); setPlaying(true) } else setPlaying(!replayPlaying) }} disabled={points.length < 2}>{replayPlaying ? <Pause size={15} /> : <Play size={15} />}{replayPlaying ? 'Pause' : 'Play decisions'}</Button></div>}>
      {points.length && selectedPoint ? <>
        <div className="rl-replay-layout">
          <div className="rl-replay-chart" role="img" aria-label={`Solar, EV demand, ${activeMethod === 'sac' ? 'SAC' : 'Q-learning'} battery power, and battery state of charge on ${day}`}><ReactEChartsCore echarts={echarts} option={replayOption} style={{ height: 410 }} onEvents={{ click: (event: { dataIndex?: number }) => { if (event.dataIndex != null) { setSelectedIndex(event.dataIndex); setPlaying(false) } } }} notMerge /></div>
          <aside className="rl-decision-card">
            <span className="rl-decision-label"><Activity size={14} /> SELECTED DECISION</span>
            <strong className="rl-decision-time">{selectedPoint.source_time.slice(11)}</strong>
            <span className="rl-decision-date">{selectedPoint.source_time.slice(0, 10)} · interval {selectedIndex + 1}/{points.length}</span>
            <div className={`rl-decision-action ${batteryState.toLowerCase()}`}><BatteryCharging size={22} /><div><span>Battery decision</span><strong>{batteryState}</strong></div><b>{Math.abs(selectedPoint.outcomes[activeMethod].battery_kw).toFixed(2)} kW</b></div>
            <div className="rl-decision-readings"><div><Sun size={16} /><span>Solar</span><strong>{selectedPoint.solar_kw.toFixed(2)} kW</strong></div><div><Wind size={16} /><span>Wind · modeled</span><strong>{selectedPoint.wind_kw.toFixed(2)} kW</strong></div><div><Zap size={16} /><span>EV demand</span><strong>{selectedPoint.observed_ev_kw.toFixed(2)} kW</strong></div><div><Activity size={16} /><span>Buy price</span><strong>€{selectedPoint.buy_eur_per_kwh.toFixed(2)}</strong></div><div><BatteryCharging size={16} /><span>Ending SoC</span><strong>{selectedPoint.outcomes[activeMethod].ending_soc_pct.toFixed(1)}%</strong></div><div><Activity size={16} /><span>Grid import / export</span><strong>{selectedPoint.outcomes[activeMethod].grid_import_kwh.toFixed(2)} / {selectedPoint.outcomes[activeMethod].grid_export_kwh.toFixed(2)} kWh</strong></div></div>
            <div className="rl-soc-track"><span style={{ width: `${selectedPoint.outcomes[activeMethod].ending_soc_pct}%` }} /></div>
            <small className="rl-simulated-time">Simulated clock<br />{clock(selectedPoint.simulated_at)}</small>
          </aside>
        </div>
        <div className="rl-scrubber"><Button className="secondary-button" aria-label="Previous decision" disabled={selectedIndex === 0} onClick={() => { setSelectedIndex(current => Math.max(0, current - 1)); setPlaying(false) }}><ChevronLeft size={17} /></Button><div><Label htmlFor="rl-interval">Scrub through {points.length} decisions</Label><input id="rl-interval" type="range" min="0" max={points.length - 1} value={selectedIndex} style={{ '--rl-progress': `${selectedIndex / Math.max(points.length - 1, 1) * 100}%` } as React.CSSProperties} onChange={event => { setSelectedIndex(Number(event.target.value)); setPlaying(false) }} /></div><Button className="secondary-button" aria-label="Next decision" disabled={selectedIndex === points.length - 1} onClick={() => { setSelectedIndex(current => Math.min(points.length - 1, current + 1)); setPlaying(false) }}><ChevronRight size={17} /></Button></div>
        {dayTotals && <p className="rl-day-summary"><strong>{day}</strong><span>RL net cost €{dayTotals.rl.net_energy_cost_eur.toFixed(2)}</span><span>Simple rule €{dayTotals.greedy.net_energy_cost_eur.toFixed(2)}</span></p>}
        <details className="rl-data-drawer"><summary><Table2 size={15} /> Inspect the interval data</summary><div className="table-scroll rl-replay-table"><Table><TableHeader><TableRow><TableHead>Source time</TableHead><TableHead>Simulated clock</TableHead><TableHead>PV</TableHead><TableHead>EV</TableHead><TableHead>{activeMethod === 'sac' ? 'SAC' : 'Q'} battery</TableHead><TableHead>{activeMethod === 'sac' ? 'SAC' : 'Q'} unserved</TableHead><TableHead>Reporting wallboxes</TableHead></TableRow></TableHeader><TableBody>{points.map(point => <TableRow key={point.source_time}><TableHead scope="row">{point.source_time}</TableHead><TableCell>{clock(point.simulated_at)}</TableCell><TableCell>{point.solar_kw.toFixed(2)} kW</TableCell><TableCell>{point.observed_ev_kw.toFixed(2)} kW</TableCell><TableCell>{point.outcomes[activeMethod].battery_kw.toFixed(2)} kW</TableCell><TableCell>{point.outcomes[activeMethod].unserved_ev_kwh.toFixed(3)} kWh</TableCell><TableCell>at least {point.minimum_reporting_wallboxes}</TableCell></TableRow>)}</TableBody></Table></div></details>
      </> : <Unavailable title="No tested intervals" reason="Choose another test day." />}
    </RlPanel>

    <section className="rl-method-grid" aria-label="Method details">{methodRows.map(method => <article className={`rl-method-card rl-method-${method.key}`} key={method.key}><div><span>{method.label}</span>{method.key === 'rl' && <b>LEARNED</b>}</div><p>{method.detail}</p><strong>€{data.totals[method.key].net_energy_cost_eur.toFixed(2)}</strong><small>net energy cost · negative is net credit</small><footer><span>{data.totals[method.key].grid_emissions_kg.toFixed(1)} kg grid CO₂</span><span>{energy(data.totals[method.key].battery_throughput_kwh)} throughput</span></footer></article>)}</section>

    <div className="rl-bottom-grid">
      <RlPanel eyebrow="HOW IT LEARNED" title="Observe. Practice. Prove.">
        <div className="rl-learning-steps"><div><b>01</b><BrainCircuit size={21} /><strong>Observe the present</strong><p>Battery state, PV/wind/EV balance, tariff, and time of day become a compact decision state.</p></div><div><b>02</b><Activity size={21} /><strong>Learn from records</strong><p>{data.experiment.training_iterations.toLocaleString()} tabular iterations explore five actions{data.experiment.continuous_policy ? `; SAC adds ${data.experiment.continuous_policy.training_timesteps.toLocaleString()} continuous-action timesteps` : ''}.</p></div><div><b>03</b><ShieldCheck size={21} /><strong>Prove it on unseen days</strong><p>The final {data.source.test_days} held-out days stay out of training and parameter selection.</p></div></div>
      </RlPanel>
      <RlPanel eyebrow="TRUST & REPRODUCIBILITY" title="The experiment contract">
        <DetailRows rows={[
          { label: 'Training', value: `${data.experiment.training_episodes} earlier episodes · ${data.experiment.training_steps.toLocaleString()} intervals` },
          { label: 'Battery model', value: `${data.experiment.battery_capacity_kwh} kWh · ${data.experiment.battery_max_power_kw} kW · ${data.experiment.battery_min_soc_pct}% reserve` },
          { label: 'Coverage floor', value: `${data.experiment.minimum_coverage_pct}% measured PV and EV` },
          { label: 'Safe fallback', value: `${data.experiment.rl_greedy_fallback_steps}/${data.experiment.test_steps} intervals` },
          { label: 'Source fingerprint', value: <code className="hash" title={data.source.sha256}>{data.source.sha256.slice(0, 18)}…</code> },
          { label: 'Run fingerprint', value: <code className="hash" title={data.run_hash}>{data.run_hash.slice(0, 18)}…</code> },
        ]} />
        <p className="rl-no-control"><ShieldCheck size={15} /> Advisory simulation only. No battery commands were sent.</p>
      </RlPanel>
    </div>
  </div>
}

export function PolicyEvaluationPage() {
  const report = useQuery({ queryKey: ['rl-experiment'], queryFn: () => getJson<RlExperiment>('/api/rl/experiment') })
  if (report.isError) return <Unavailable title="RL experiment unavailable" reason={String(report.error)} action={<Button className="secondary-button" onClick={() => report.refetch()}>Retry</Button>} />
  if (!report.data) return <div className="loading-state">Loading the PowerWise RL experience…</div>
  return <RlDashboard data={report.data} />
}
