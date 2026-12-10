import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { formatSiteTime } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { TimeSeries, VisualDetails } from './Visuals'
import { Unavailable } from '@/shared/components/Primitives'
import { chartColors } from '@/shared/theme/palette'

export function TrendChart({ series, height = 280, zoom = false }: { series: ('solar_kw' | 'wind_kw' | 'grid_import_kw' | 'grid_export_kw' | 'observed_charging_kw' | 'battery_soc_pct')[]; height?: number; zoom?: boolean }) {
  const { trend } = useTwin()
  const labels: Record<string, string> = { solar_kw: 'Solar PV · measured', wind_kw: 'Wind · modeled', grid_import_kw: 'Grid import · modeled', grid_export_kw: 'Grid export · modeled', observed_charging_kw: 'EV demand', battery_soc_pct: 'Battery SoC' }
  const colors: Record<string, string> = { solar_kw: chartColors.solar, wind_kw: chartColors.wind, grid_import_kw: chartColors.gridImport, grid_export_kw: chartColors.gridExport, observed_charging_kw: chartColors.ev, battery_soc_pct: chartColors.battery }
  if (!trend.points.length) return <Unavailable title="No telemetry in this range" reason="The rolling buffer will fill as live MQTT frames arrive." />
  return <>
    <TimeSeries
      labels={trend.points.map(point => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(point.site_time)))}
      times={trend.times}
      series={series.map((key, index) => ({ name: labels[key], values: trend.points.map(point => point[key]), color: colors[key], area: index === 0 && series.length === 1, yAxisIndex: key === 'battery_soc_pct' && series.some(item => item !== 'battery_soc_pct') ? 1 : 0 }))}
      unit={series.every(key => key === 'battery_soc_pct') ? '%' : 'kW'}
      secondaryUnit="%"
      secondaryMin={0}
      secondaryMax={100}
      height={height}
      zoom={zoom}
    />
    <VisualDetails label="View trend values"><div className="table-scroll"><Table><TableHeader><TableRow><TableHead>Site time</TableHead>{series.map(key => <TableHead key={key}>{labels[key]}</TableHead>)}</TableRow></TableHeader><TableBody>{trend.points.map(point => <TableRow key={point.raw_time}><TableHead scope="row">{formatSiteTime(point.site_time)}</TableHead>{series.map(key => <TableCell key={key}>{point[key] == null ? 'Unavailable' : point[key]?.toFixed(2)}</TableCell>)}</TableRow>)}</TableBody></Table></div></VisualDetails>
  </>
}
