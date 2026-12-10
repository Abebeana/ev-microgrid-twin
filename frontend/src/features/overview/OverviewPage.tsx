import { Button } from '@/shared/ui/button'
import { ArrowRight, TriangleAlert } from '@/shared/icons/Icons8'
import { formatSiteTime } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { KeyNumbers, TimeRange } from '@/shared/components/Primitives'
import { Gauge, VizPanel } from '@/shared/charts/Visuals'
import { chartColors, visualColors } from '@/shared/theme/palette'
import { DistributionBar } from '@/shared/components/MetricVisuals'
import { TrendChart } from '@/shared/charts/TrendChart'
import { EnergyFlow } from './EnergyFlowDiagram'

export function OverviewPage() {
  const { alarms, snapshot, navigate } = useTwin()
  const coverage = snapshot.total_wallboxes ? snapshot.observed_wallboxes / snapshot.total_wallboxes * 100 : 0
  const open = alarms.filter(alarm => !alarm.acknowledgement).length
  return <>
    <KeyNumbers />
    <div className="viz-layout">
      <VizPanel title="Hybrid energy topology" eyebrow="Measured SOFIE + modeled expansion" className="viz-span-8"><EnergyFlow /></VizPanel>
      <VizPanel title="Twin state" eyebrow="Latest shared MQTT frame" className="viz-span-4">
        <div className="viz-gauges"><Gauge value={snapshot.battery_soc_pct} label="Battery SoC" displayValue={snapshot.battery_soc_pct == null ? '—' : `${snapshot.battery_soc_pct.toFixed(1)}%`} color={visualColors[0]} /><Gauge value={coverage} label="Fleet reporting" displayValue={`${snapshot.observed_wallboxes}/${snapshot.total_wallboxes}`} color={visualColors[1]} /></div>
        <div className="viz-chip-row"><span className="viz-chip good">Grid connected</span><span className={`viz-chip ${open ? 'warn' : 'good'}`}>{open} open events</span><span className="viz-chip info">{snapshot.active_sessions} sessions</span></div>
      </VizPanel>
      <VizPanel title="Power & storage profile" eyebrow="Sliding live window" className="viz-span-8" action={<TimeRange />}><TrendChart series={['solar_kw', 'wind_kw', 'observed_charging_kw', 'battery_soc_pct']} height={310} zoom /></VizPanel>
      <VizPanel title="Event signal" eyebrow="Last 24 hours" className="viz-span-4" action={<Button className="text-link" onClick={() => navigate('/alarms')}>Triage <ArrowRight size={13} /></Button>}>
        <div className="command-event-summary"><DistributionBar label="Events in the last 24 hours" items={[{ name: 'Open', value: open, color: chartColors.error }, { name: 'Reviewed', value: alarms.length - open, color: chartColors.wind }]} /></div>
        <div className="command-event-list">{alarms.slice(0, 5).map(alarm => <Button key={alarm.id} onClick={() => navigate('/alarms')}><span className={alarm.acknowledgement ? 'acknowledged' : ''}><TriangleAlert size={14} /></span><div><strong>{alarm.asset_id}</strong><small>{alarm.message}</small></div><time>{new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(alarm.site_time))}</time></Button>)}</div>
        {!alarms.length && <div className="viz-empty"><strong>No events in this window</strong></div>}
        {alarms.length > 0 && <small className="command-last-event">Latest · {formatSiteTime(alarms[0].site_time)}</small>}
      </VizPanel>
    </div>
  </>
}
