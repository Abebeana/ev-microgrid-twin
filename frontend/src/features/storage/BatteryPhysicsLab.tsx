import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { NativeSelect } from '@/shared/ui/native-select'
import { postJson } from '@/shared/api/http-client'
import type { BatterySimulation } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, Metrics } from '@/shared/components/Primitives'
import { TimeSeries, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'

export function BatteryPhysicsLab() {
  const { snapshot, site } = useTwin()
  const [power, setPower] = useState(10)
  const [minutes, setMinutes] = useState(15)
  const simulation = useMutation({
    mutationFn: () => postJson<BatterySimulation>('/api/battery/simulate', {
      initial_soc_pct: snapshot.battery_soc_pct,
      power_kw: power,
      minutes,
      ambient_c: snapshot.battery_temp_c,
      capacity_kwh: site.config.battery_capacity_kwh,
    }),
  })
  const result = simulation.data
  return <VizPanel title="Electrochemical pack study" eyebrow="PyBaMM Thevenin · interactive AC dispatch simulation" className="viz-span-12">
    <form className="scenario-form" onSubmit={event => { event.preventDefault(); simulation.mutate() }}>
      <div className="form-row"><Label className="scenario-control-label" htmlFor="battery-study-power">Power · positive discharge <strong>{power} kW</strong></Label><Input id="battery-study-power" type="range" min={-site.config.battery_max_power_kw} max={site.config.battery_max_power_kw} step={1} value={power} onChange={event => setPower(Number(event.target.value))} /></div>
      <div className="form-row"><Label htmlFor="battery-study-duration">Duration</Label><NativeSelect id="battery-study-duration" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>{[5, 15, 30, 60].map(value => <option key={value} value={value}>{value} minutes</option>)}</NativeSelect></div>
      <div className="form-actions"><Button type="submit" className="action-button" disabled={snapshot.battery_soc_pct == null || simulation.isPending}>{simulation.isPending ? 'Solving pack…' : 'Simulate from live SoC'}</Button></div>
    </form>
    {simulation.isError && <p role="alert" className="error-text">{String(simulation.error)}</p>}
    {result && <>
      <Metrics items={[
        { label: 'Ending SoC', value: `${result.ending_soc_pct.toFixed(2)}%`, caption: `${result.starting_soc_pct.toFixed(1)}% measured origin` },
        { label: 'Pack voltage', value: `${result.ending_pack_voltage_v.toFixed(1)} V`, caption: `${result.series_cells}s${result.parallel_cells}p assumed pack` },
        { label: 'Peak cell temperature', value: `${result.maximum_cell_temperature_c.toFixed(2)} °C`, caption: 'Default Thevenin cell parameters' },
        { label: 'Cell current', value: `${result.cell_current_a.toFixed(2)} A`, caption: `${result.direction} · ${result.minutes} minutes` },
      ]} />
      <div className="viz-layout">
        <VizPanel title="Pack response" eyebrow="Voltage and state of charge" className="viz-span-7"><TimeSeries labels={result.points.map(point => `${(point.time_seconds / 60).toFixed(1)}m`)} series={[{ name: 'Pack voltage', values: result.points.map(point => point.pack_voltage_v), color: visualColors[0] }, { name: 'SoC', values: result.points.map(point => point.soc_pct), color: visualColors[4], yAxisIndex: 1 }]} unit="V" secondaryUnit="%" height={280} /></VizPanel>
        <VizPanel title="Thermal response" eyebrow="Cell temperature · modeled" className="viz-span-5"><TimeSeries labels={result.points.map(point => `${(point.time_seconds / 60).toFixed(1)}m`)} series={[{ name: 'Cell temperature', values: result.points.map(point => point.cell_temperature_c), color: visualColors[3], area: true }]} unit="°C" height={280} /></VizPanel>
      </div>
      <VisualDetails label="Pack assumptions and reproducibility"><DetailRows rows={[{ label: 'Model', value: `${result.model} · PyBaMM ${result.model_version}` }, { label: 'Pack scaling', value: result.assumptions.pack }, { label: 'Power convention', value: result.assumptions.power_sign }, { label: 'Validation boundary', value: result.assumptions.validation }, { label: 'Simulation hash', value: result.simulation_hash }]} /></VisualDetails>
    </>}
    {!result && !simulation.isPending && <p className="panel-note">Choose an advisory charge or discharge study. This does not send equipment commands or alter measured SOFIE battery telemetry.</p>}
  </VizPanel>
}
