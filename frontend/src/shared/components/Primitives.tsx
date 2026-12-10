import { Button } from '@/shared/ui/button'
import type { ReactNode } from 'react'
import { CircleQuestionMark } from '@/shared/icons/Icons8'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card'
import { formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { chartColors } from '@/shared/theme/palette'
import { Sparkline } from './MetricVisuals'

export function Panel({ title, eyebrow, action, children, className = '' }: { title: string; eyebrow?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <Card className={`panel gap-0 rounded-none py-0 shadow-none ${className}`}><CardHeader className="panel-head"><div>{eyebrow && <span className="panel-eyebrow">{eyebrow}</span>}<CardTitle>{title}</CardTitle></div>{action}</CardHeader><CardContent className="panel-body">{children}</CardContent></Card>
}

export type MetricItem = { label: string; value: string; caption?: string; visual?: ReactNode }

export function Metrics({ items }: { items: MetricItem[] }) {
  return <div className="metrics-strip">{items.map(item => <div className="metric" key={item.label}><div className="metric-label">{item.label}</div><div className="metric-value">{item.value}</div>{item.caption && <div className="metric-caption">{item.caption}</div>}{item.visual && <div className="metric-visual">{item.visual}</div>}</div>)}</div>
}

export function Unavailable({ title, reason, action }: { title: string; reason: string; action?: ReactNode }) {
  return <div className="unavailable"><span className="unavailable-mark" aria-hidden="true"><CircleQuestionMark size={19} /></span><h3>{title}</h3><p>{reason}</p>{action}</div>
}

export function DetailRows({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return <dl className="detail-list">{rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
}

export function TimeRange() {
  const { hours, setHours } = useTwin()
  return <div className="segmented" role="group" aria-label="Trend range">{[6, 24, 72].map(hour => <Button key={hour} type="button" aria-pressed={hours === hour} onClick={() => setHours(hour)}>{hour} h</Button>)}</div>
}


export function KeyNumbers() {
  const { snapshot, trend } = useTwin()
  return <Metrics items={[
    { label: 'Solar', value: formatPower(snapshot.solar_kw), caption: `${snapshot.solar_samples} samples · measured`, visual: <Sparkline values={trend.points.map(point => point.solar_kw)} times={trend.times} label="Solar power trend" color={chartColors.solar} /> },
    { label: 'Wind', value: formatPower(snapshot.wind_kw), caption: `${snapshot.wind_speed_mps.toFixed(1)} m/s · modeled`, visual: <Sparkline values={trend.points.map(point => point.wind_kw)} times={trend.times} label="Wind power trend" color={chartColors.wind} /> },
    { label: 'Grid', value: `${snapshot.grid_status === 'exporting' ? '−' : ''}${formatPower(Math.abs(snapshot.grid_net_kw))}`, caption: `${snapshot.grid_status} · modeled`, visual: <Sparkline values={trend.points.map(point => point.grid_net_kw)} times={trend.times} label="Net grid exchange trend" color={chartColors.gridImport} /> },
    { label: 'EV load', value: formatPower(snapshot.observed_charging_kw), caption: `${snapshot.observed_wallboxes}/${snapshot.total_wallboxes} reporting · measured`, visual: <Sparkline values={trend.points.map(point => point.observed_charging_kw)} times={trend.times} label="EV demand trend" color={chartColors.ev} /> },
  ]} />
}
