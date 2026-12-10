import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { postJson } from '@/shared/api/http-client'
import type { PowerFlowStudy as PowerFlowResult } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, Metrics } from '@/shared/components/Primitives'
import { TimeSeries, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'

export function PowerFlowStudy() {
  const { snapshot, site } = useTwin()
  const [batteryPower, setBatteryPower] = useState(0)
  const study = useMutation({
    mutationFn: () => postJson<PowerFlowResult>('/api/electrical/power-flow', {
      raw_time: snapshot.raw_time,
      solar_kw: snapshot.solar_kw,
      wind_kw: snapshot.wind_kw,
      battery_power_kw: batteryPower,
      reported_grid_net_kw: snapshot.grid_net_kw,
      wallboxes: snapshot.wallboxes.map(box => ({ id: box.id, power_kw: box.power_kw })),
    }),
  })
  const result = study.data
  return <VizPanel title="AC network study" eyebrow="pandapower · live-origin radial feeder analysis" className="viz-span-12">
    <form className="scenario-form" onSubmit={event => { event.preventDefault(); study.mutate() }}>
      <div className="form-row"><Label className="scenario-control-label" htmlFor="power-flow-battery">Battery injection <strong>{batteryPower} kW</strong></Label><Input id="power-flow-battery" type="range" min={-site.config.battery_max_power_kw} max={site.config.battery_max_power_kw} step={1} value={batteryPower} onChange={event => setBatteryPower(Number(event.target.value))} /></div>
      <div className="form-actions"><Button type="submit" className="action-button" disabled={study.isPending}>{study.isPending ? 'Solving network…' : 'Run power flow'}</Button></div>
    </form>
    {study.isError && <p role="alert" className="error-text">{String(study.error)}</p>}
    {result && <>
      <Metrics items={[
        { label: 'Solved PCC', value: `${result.solved_grid_net_kw.toFixed(2)} kW`, caption: 'Positive import · modeled slack' },
        { label: 'Minimum voltage', value: `${result.minimum_voltage_pu.toFixed(4)} p.u.`, caption: 'Across modeled buses' },
        { label: 'Peak feeder loading', value: `${result.maximum_feeder_loading_pct.toFixed(1)}%`, caption: 'Configured current ratings' },
        { label: 'Network losses', value: `${result.losses_kw.toFixed(3)} kW`, caption: `${result.reactive_power_kvar.toFixed(2)} kvar at PCC` },
      ]} />
      {result.warnings.length > 0 && <div className="viz-chip-row">{result.warnings.map(warning => <span className="viz-chip warn" key={warning}>{warning}</span>)}</div>}
      <div className="viz-layout">
        <VizPanel title="Feeder utilization" eyebrow="Thermal loading by branch" className="viz-span-5"><TimeSeries labels={result.feeders.map(feeder => feeder.id)} series={[{ name: 'Loading', values: result.feeders.map(feeder => feeder.loading_pct), color: visualColors[3], type: 'bar' }]} unit="%" height={280} /></VizPanel>
        <VizPanel title="Bus voltage" eyebrow="Balanced 400 V study" className="viz-span-7"><div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Bus</TableHead><TableHead>Voltage</TableHead><TableHead>p.u.</TableHead><TableHead>Angle</TableHead></TableRow></TableHeader><TableBody>{result.buses.map(bus => <TableRow key={bus.id}><TableHead scope="row">{bus.id}</TableHead><TableCell>{bus.voltage_v.toFixed(1)} V</TableCell><TableCell>{bus.voltage_pu.toFixed(4)}</TableCell><TableCell>{bus.angle_deg.toFixed(3)}°</TableCell></TableRow>)}</TableBody></Table></div></VizPanel>
      </div>
      <VisualDetails label="Network assumptions and study hash"><DetailRows rows={[{ label: 'Method', value: result.model }, { label: 'Scope', value: String(result.assumptions.scope) }, { label: 'Battery convention', value: String(result.assumptions.battery_power_sign) }, { label: 'Unknown loads', value: result.unmeasured_wallboxes.length ? result.unmeasured_wallboxes.join(', ') : 'None' }, { label: 'Study hash', value: result.study_hash }]} /></VisualDetails>
    </>}
    {!result && !study.isPending && <p className="panel-note">Run an advisory Newton–Raphson study from the presented MQTT frame. Unknown wallbox power remains excluded rather than becoming zero.</p>}
  </VizPanel>
}
