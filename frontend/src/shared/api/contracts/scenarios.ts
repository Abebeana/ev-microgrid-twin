import type { LiveSnapshot } from './streaming'

export type ScenarioInput = {
  start: string; hours: number; charging_multiplier: number; solar_multiplier: number; wind_multiplier: number
  wind_speed_multiplier: number; battery_capacity_kwh: number | null; battery_max_power_kw: number | null
  battery_min_soc_pct: number | null; battery_round_trip_efficiency: number | null
  buy_price_multiplier: number; sell_price_multiplier: number; outage_wallbox_id: string | null
  grid_import_limit_kw: number | null; grid_export_limit_kw: number | null
  live_context?: {
    origin_raw: string; sequence: number; initial_soc_pct: number; solar_kw: number | null
    observed_ev_kw: number | null; wallboxes: Record<string, number>
  } | null
}
export type ScenarioResult = {
  mode: string; advisory_only: boolean; scope: string; initial_soc_pct: number; run_hash: string
  optimization?: { model: string; solver: string; model_version: string; solver_version: string; termination_condition: string; decision_variables_per_interval: number; constraints: string[] }
  schedule: { raw_time: string; site_time: string; solar_kw: number; wind_kw: number; wind_speed_mps: number; observed_charging_kw: number; coverage_pct: number; minimum_reporting_wallboxes: number; solar_status?: string; ev_status?: string; battery_charge_kw: number; battery_discharge_kw: number; unserved_ev_kw: number; curtailed_pv_kw: number; curtailed_renewable_kw: number; grid_import_kw: number; grid_export_kw: number; grid_import_limit_kw: number; grid_export_limit_kw: number; buy_eur_per_kwh: number; sell_eur_per_kwh: number; grid_carbon_kg_per_kwh: number; ending_soc_pct: number; battery_mode: string; grid_mode: string }[]
  confidence: { score_pct: number; level: 'high' | 'medium' | 'low'; basis: string }
  risk: { level: 'critical' | 'high' | 'medium' | 'low'; factors: string[]; peak_grid_import_utilization_pct: number; minimum_reserve_headroom_pct: number }
  recommendations: { priority: 'high' | 'medium' | 'normal'; action: string; reason: string }[]
  totals: { unserved_ev_kwh: number; curtailed_pv_kwh: number; curtailed_renewable_kwh: number; battery_discharge_kwh: number; baseline_without_dispatch_unserved_ev_kwh: number; grid_import_kwh: number; grid_export_kwh: number; net_energy_cost_eur: number; grid_emissions_kg: number; renewable_generation_kwh: number }
  provenance: Record<string, unknown>
}

export const defaultScenarioInput = (start: string, hours = 1): ScenarioInput => ({
  start, hours, charging_multiplier: 1, solar_multiplier: 1, wind_multiplier: 1, wind_speed_multiplier: 1,
  battery_capacity_kwh: null, battery_max_power_kw: null, battery_min_soc_pct: null,
  battery_round_trip_efficiency: null, buy_price_multiplier: 1, sell_price_multiplier: 1,
  outage_wallbox_id: null, grid_import_limit_kw: null, grid_export_limit_kw: null, live_context: null,
})
export const liveScenarioContext = (frame: LiveSnapshot, originRaw: string): NonNullable<ScenarioInput['live_context']> => ({
  origin_raw: originRaw,
  sequence: frame.sequence,
  initial_soc_pct: frame.battery_soc_pct ?? 0,
  solar_kw: frame.solar_kw,
  observed_ev_kw: frame.observed_charging_kw,
  wallboxes: Object.fromEntries(frame.wallboxes.filter(box => box.power_kw != null).map(box => [box.id, box.power_kw!])),
})
export const SHOWCASE_SCENARIO = {
  hours: 6, charging_pct: 200, solar_pct: 90, wind_pct: 40, wind_speed_pct: 100,
  battery_capacity_kwh: 42, battery_max_power_kw: 15, battery_min_soc_pct: 20,
  battery_efficiency_pct: 90, buy_price_pct: 110, sell_price_pct: 10,
  grid_import_limit_kw: 40, grid_export_limit_kw: 15,
}
export const availableScenarioHours = (rawTime: string, lastRaw: string, requested: number, step = 15) => {
  const start = new Date(rawTime.replace(' ', 'T') + (rawTime.length === 16 ? ':00Z' : 'Z')).getTime()
  const last = new Date(lastRaw.replace(' ', 'T') + (lastRaw.length === 16 ? ':00Z' : 'Z')).getTime()
  const alignedLast = Math.floor(last / (step * 60_000)) * step * 60_000
  return Math.max(0, Math.min(requested, Math.floor((alignedLast - start + step * 60_000) / 3_600_000)))
}
export const showcaseScenarioInput = (start: string, frame: LiveSnapshot, hours = SHOWCASE_SCENARIO.hours): ScenarioInput => ({
  ...defaultScenarioInput(start, hours),
  charging_multiplier: SHOWCASE_SCENARIO.charging_pct / 100,
  solar_multiplier: SHOWCASE_SCENARIO.solar_pct / 100,
  wind_multiplier: SHOWCASE_SCENARIO.wind_pct / 100,
  wind_speed_multiplier: SHOWCASE_SCENARIO.wind_speed_pct / 100,
  battery_capacity_kwh: SHOWCASE_SCENARIO.battery_capacity_kwh,
  battery_max_power_kw: SHOWCASE_SCENARIO.battery_max_power_kw,
  battery_min_soc_pct: SHOWCASE_SCENARIO.battery_min_soc_pct,
  battery_round_trip_efficiency: SHOWCASE_SCENARIO.battery_efficiency_pct / 100,
  buy_price_multiplier: SHOWCASE_SCENARIO.buy_price_pct / 100,
  sell_price_multiplier: SHOWCASE_SCENARIO.sell_price_pct / 100,
  grid_import_limit_kw: SHOWCASE_SCENARIO.grid_import_limit_kw,
  grid_export_limit_kw: SHOWCASE_SCENARIO.grid_export_limit_kw,
  live_context: liveScenarioContext(frame, start),
})
