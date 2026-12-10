import { Label } from '@/shared/ui/label'
import { NativeSelect } from '@/shared/ui/native-select'
import { formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { TimeRange, Unavailable } from '@/shared/components/Primitives'
import { Gauge, TimeSeries, VizPanel } from '@/shared/charts/Visuals'
import { chartColors } from '@/shared/theme/palette'

export function ChargerDetailsPage() {
  const { snapshot, selectedBox, trend, selectBox } = useTwin()
  const box = snapshot.wallboxes.find(item => item.id === selectedBox) ?? snapshot.wallboxes[0]
  if (!box) return <Unavailable title="No wallbox configured" reason="The source contains no wallbox assets." />
  const history = trend.points.map(point => ({
    power_kw: point.wallboxes?.find(item => item.id === box.id)?.power_kw ?? null,
    site_time: point.site_time,
  }))
  const hasReadings = history.some(point => point.power_kw != null)
  const maximum = Math.max(22.2, ...history.map(row => row.power_kw ?? 0))
  const fault = box.status === 'Faulted' || Boolean(box.error_code && box.error_code !== 'NoError')
  return <div className="viz-layout inspection-page">
    <VizPanel title="Current state" eyebrow={`${box.id} · latest shared MQTT frame`} className="viz-span-12" action={<div className="inspection-select"><Label htmlFor="inspection-box">Asset</Label><NativeSelect id="inspection-box" value={box.id} onChange={event => selectBox(event.target.value)}>{snapshot.wallboxes.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</NativeSelect></div>}>
      <div className="inspection-current-state">
        <Gauge value={box.power_kw} max={maximum} label="Measured power" displayValue={formatPower(box.power_kw)} color={fault ? chartColors.error : chartColors.accent} size={140} />
        <div className="viz-chip-row"><span className={`viz-chip ${fault ? 'warn' : 'good'}`}>{box.status}</span><span className="viz-chip info">{box.error_code ?? 'No error code'}</span><span className="viz-chip">{box.power_sample_count} power samples</span></div>
      </div>
    </VizPanel>
    <VizPanel title={`${box.id} · power signature`} eyebrow="Measured wallbox power · shared live buffer" className="viz-span-12 inspection-graph" action={<TimeRange />}>
      {hasReadings ? <TimeSeries key={box.id} labels={history.map(row => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(row.site_time)))} times={trend.times} series={[{ name: `${box.id} power · measured`, values: history.map(row => row.power_kw), color: chartColors.accent, area: true }]} height={520} zoom /> : <Unavailable title="No charger readings" reason="This wallbox has no measured power in the selected live window." />}
    </VizPanel>
  </div>
}
