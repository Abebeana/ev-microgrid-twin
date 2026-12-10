import { Label } from '@/shared/ui/label'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Check, TriangleAlert } from '@/shared/icons/Icons8'
import { postJson } from '@/shared/api/http-client'
import { formatSiteTime } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { DetailRows, Unavailable } from '@/shared/components/Primitives'
import { Donut, VizPanel } from '@/shared/charts/Visuals'
import { chartColors } from '@/shared/theme/palette'
import { DistributionBar, StatusMark } from '@/shared/components/MetricVisuals'

export function AlarmTriagePage() {
  const { alarms, rawTime, refresh, selectBox, site } = useTwin()
  const [selected, setSelected] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const alarm = alarms.find(item => item.id === selected)
  const open = alarms.filter(item => !item.acknowledgement).length
  const ack = useMutation({ mutationFn: () => postJson('/api/alarms/acknowledge', { alarm_id: selected, note, at: `raw:${rawTime.replace(' ', 'T')}` }), onSuccess: () => { setSelected(null); setNote(''); refresh() } })
  return <>
    <section className="alarm-summary" aria-label="Alarm summary"><div className="alarm-summary-total"><span>Events · 24 h</span><strong>{alarms.length}</strong></div><DistributionBar label="Event review state" items={[{ name: 'Open', value: open, color: chartColors.error }, { name: 'Reviewed', value: alarms.length - open, color: chartColors.wind }]} /><StatusMark label="SOFIE · OCPP" /></section>
    <div className="viz-layout">
      <VizPanel title="Event timeline" eyebrow="Moving event timeline · newest first" className="viz-span-8">
        <div className="alarm-event-list">{alarms.map(item => <Button key={item.id} className={`alarm-event ${item.acknowledgement ? 'acknowledged' : 'open'}`} onClick={() => setSelected(item.id)}>
          <span className="alarm-event-icon">{item.acknowledgement ? <Check size={16} /> : <TriangleAlert size={16} />}</span>
          <time>{new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(item.site_time))}</time>
          <strong>{item.asset_id}</strong><span className="alarm-event-message">{item.message}</span>
          <span className={`alarm-review-state ${item.acknowledgement ? 'done' : ''}`}>{item.acknowledgement ? `Acknowledged by ${item.acknowledgement.actor}` : 'Open in review'}</span><ArrowRight size={13} />
        </Button>)}</div>
        {!alarms.length && <div className="viz-empty"><strong>No events in this 24-hour window</strong><p>No fault or configured threshold events are active in this window.</p></div>}
      </VizPanel>
      <div className="viz-span-4 viz-side-stack">
        <VizPanel title="Review state" eyebrow="Event acknowledgement"><Donut data={[{ name: 'Open', value: open, color: chartColors.error }, { name: 'Acknowledged', value: alarms.length - open, color: chartColors.wind }]} centerValue={String(open)} centerLabel="open events" height={190} /></VizPanel>
        <VizPanel title="Event inspection" eyebrow={alarm?.asset_id ?? 'Select from timeline'}>{alarm ? <><DetailRows rows={[{ label: 'Event', value: alarm.message }, { label: 'Twin time', value: formatSiteTime(alarm.site_time) }, { label: 'Source', value: alarm.provenance }, { label: 'Review note', value: alarm.acknowledgement?.note ?? 'Not acknowledged' }]} />{site.wallboxes.some(box => box.id === alarm.asset_id) && <Button className="action-button" onClick={() => selectBox(alarm.asset_id)}>Inspect wallbox</Button>}{!alarm.acknowledgement && <form className="ack-form" onSubmit={event => { event.preventDefault(); ack.mutate() }}><Label htmlFor="ack-note">Operator note</Label><Textarea id="ack-note" value={note} onChange={event => setNote(event.target.value)} required maxLength={500} placeholder="Record the review decision" /><Button type="submit" className="action-button" disabled={ack.isPending}>Acknowledge in audit trail</Button>{ack.isError && <p className="error-text" role="alert">{String(ack.error)}</p>}</form>}</> : <Unavailable title="Select an event" reason="Choose an event marker from the timeline." />}</VizPanel>
      </div>
    </div>
  </>
}
