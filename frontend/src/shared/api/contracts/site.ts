import type { Wallbox } from './charging'

export type Site = {
  config: {
    site_id: string; site_name: string; site_timezone: string; source_timestamp_timezone: string
    source_timezone_evidence: string; default_replay_at: string; islanded: boolean
    assets: { id: string; name: string; kind: 'solar' | 'wind' | 'grid' | 'battery' | 'bus' | 'other'; connected_to: string | null }[]
    battery_capacity_kwh: number; battery_max_power_kw: number; battery_min_soc_pct: number
    grid_connection: { nominal_voltage_kv: number; nominal_frequency_hz: number; max_import_kw: number; max_export_kw: number; provenance: string } | null
    wind_model: { rated_power_kw: number; cut_in_speed_mps: number; rated_speed_mps: number; cut_out_speed_mps: number; provenance: string } | null
    tariff: { currency: string; provenance: string; periods: { name: string; start_hour: number; end_hour: number; buy_eur_per_kwh: number; sell_eur_per_kwh: number; grid_carbon_kg_per_kwh: number }[] } | null
    battery_model_efficiency: number; battery_model_efficiency_note: string
    solar_model: { provenance: string; tilt_deg: number; azimuth_deg: number; nameplate_kw: number; temperature_coefficient_pct_per_c: number } | null
    battery_physics: { provenance: string; nominal_pack_voltage_v: number; nominal_cell_voltage_v: number; max_cell_c_rate: number } | null
    electrical_model: { provenance: string; feeder_length_km: number; feeder_resistance_ohm_per_km: number; feeder_reactance_ohm_per_km: number; feeder_max_current_ka: number; load_power_factor: number } | null
    optimizer_min_coverage_pct: number; optimizer_step_minutes: number
    optimizer_unserved_weight: number; optimizer_curtailment_weight: number; optimizer_throughput_weight: number
    battery_low_soc_alarm_pct: number; battery_high_temp_alarm_c: number
    live_source: object | null; control_integration: object | null
  }
  wallboxes: Pick<Wallbox, 'id' | 'vendor' | 'model' | 'firmware'>[]
  metadata: Record<string, string>; default_raw: string; mode: string; live_connected: boolean
}

export type HybridSignals = {
  wind_kw: number; wind_speed_mps: number; wind_capacity_factor_pct: number; wind_provenance: string
  renewable_supply_kw: number; grid_import_kw: number; grid_export_kw: number; grid_net_kw: number
  grid_frequency_hz: number; grid_voltage_kv: number; grid_status: 'importing' | 'exporting' | 'balanced'
  renewable_curtailment_kw: number; renewable_self_sufficiency_pct: number; balance_complete: boolean
  tariff_period: string; buy_eur_per_kwh: number; sell_eur_per_kwh: number; grid_carbon_kg_per_kwh: number
  grid_carbon_kg_per_h: number; energy_cost_eur_per_h: number; model_provenance: string
}

export type Snapshot = HybridSignals & {
  mode: string; raw_time: string; site_time: string; source_timezone_interpretation: string
  solar_kw: number | null; solar_samples: number; battery_soc_pct: number | null; battery_temp_c: number | null
  p_sum_kw: number | null; observed_charging_kw: number | null; observed_wallboxes: number
  active_sessions: number; total_wallboxes: number; wallboxes: Wallbox[]; unavailable: Record<string, string>
}

export type TrendPoint = HybridSignals & { raw_time: string; site_time: string; solar_kw: number | null; battery_soc_pct: number | null; observed_charging_kw: number | null; observed_wallboxes: number; solar_minutes: number; charging_minutes: number }
export type Trend = { hours: number; bin_minutes: number; points: (TrendPoint & { wallboxes?: Pick<Wallbox, 'id' | 'power_kw' | 'status' | 'status_stale'>[] })[]; times: number[] }
