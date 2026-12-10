import { useTwin } from '@/shared/state/twin-context'
import { KeyNumbers } from '@/shared/components/Primitives'
import { WallboxPowerMap } from '@/features/charging/WallboxPowerMap'
import { Donut, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { chartColors, visualColors } from '@/shared/theme/palette'
import { SessionTable } from './ChargingSessionTable'

export function ChargerFleetPage() {
  const { snapshot, sessions, selectBox } = useTwin()
  const isFault = (box: (typeof snapshot.wallboxes)[number]) => box.status === 'Faulted' || Boolean(box.error_code && box.error_code !== 'NoError')
  const states = [
    { name: 'Charging', value: snapshot.wallboxes.filter(box => !isFault(box) && (box.power_kw ?? 0) > 0.25).length, color: visualColors[0] },
    { name: 'Idle', value: snapshot.wallboxes.filter(box => !isFault(box) && box.power_kw != null && box.power_kw <= 0.25).length, color: visualColors[1] },
    { name: 'Fault', value: snapshot.wallboxes.filter(isFault).length, color: chartColors.error },
    { name: 'No data', value: snapshot.wallboxes.filter(box => box.power_kw == null).length, color: chartColors.neutral },
  ]
  return <><KeyNumbers /><div className="viz-layout">
    <VizPanel title="Wallbox power map" eyebrow="WB1–WB8 · measured power and state" className="viz-span-8"><WallboxPowerMap boxes={snapshot.wallboxes} onSelect={selectBox} /></VizPanel>
    <VizPanel title="Fleet distribution" eyebrow="Current fleet state" className="viz-span-4"><Donut data={states.filter(state => state.value > 0)} centerValue={`${snapshot.observed_wallboxes}/${snapshot.total_wallboxes}`} centerLabel="reporting" /><div className="viz-chip-row"><span className="viz-chip info">{snapshot.active_sessions} active sessions</span><span className="viz-chip">Queue unavailable</span></div></VizPanel>
    <VizPanel title="Charging sessions" eyebrow="Recent twin transactions" className="viz-span-12"><VisualDetails label={`Browse ${Math.min(sessions.length, 10)} recent sessions`}><SessionTable rows={sessions.slice(0, 10)} /></VisualDetails></VizPanel>
  </div></>
}
