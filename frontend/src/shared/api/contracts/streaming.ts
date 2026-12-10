import type { Alarm } from './alarms'
import type { Session } from './charging'
import type { Snapshot, TrendPoint } from './site'
import type { Wallbox } from './charging'

export type LiveSnapshot = Snapshot & {
  run_id: string; sequence: number; recorded_at: string; emitted_at: string; received_at: string
  observed_ev_kw: number | null; reporting_wallboxes: number; pv_minus_observed_ev_kw: number | null; alerts: string[]
}
export type LiveTrendPoint = TrendPoint & { wallboxes?: Pick<Wallbox, 'id' | 'power_kw' | 'status' | 'status_stale'>[] }
export type LiveChanges = {
  changed: boolean; solar_delta_kw: number | null; ev_delta_kw: number | null
  battery_soc_delta_pct: number | null; previous_raw_time: string | null
}
export type DemoStreamStatus = {
  mode: 'simulated_live_stream'; presentation_mode: 'live_mqtt'; topic: string; broker_connected: boolean; fresh: boolean
  age_seconds: number | null; accepted: number; rejected: number; last_error: string | null
  graph_store: string; graph_write_failures: number; graph_last_error: string | null
  history_hours: 72; initial_window_hydrated: boolean; hydration_error: string | null
  latest: LiveSnapshot | null; history: LiveTrendPoint[]; alarms: Alarm[]; sessions: Session[]; changes: LiveChanges
}
