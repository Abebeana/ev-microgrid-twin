export type BatterySimulation = {
  model: string; model_version: string; advisory_only: true; direction: 'idle' | 'charge' | 'discharge'
  requested_power_kw: number; minutes: number; starting_soc_pct: number; model_initial_soc_pct: number; ending_soc_pct: number
  ending_pack_voltage_v: number; minimum_pack_voltage_v: number; maximum_cell_temperature_c: number
  cell_current_a: number; cell_capacity_ah: number; series_cells: number; parallel_cells: number
  requested_pack_kwh: number; modeled_pack_kwh: number; simulation_hash: string
  points: { time_seconds: number; pack_voltage_v: number; soc_pct: number; cell_temperature_c: number; cell_current_a: number }[]
  assumptions: Record<string, string>
}

export type PowerFlowStudy = {
  model: string; advisory_only: true; raw_time: string; converged: true
  solved_grid_net_kw: number; reported_grid_net_kw: number; reactive_power_kvar: number; losses_kw: number
  minimum_voltage_pu: number; maximum_feeder_loading_pct: number
  buses: { id: string; voltage_pu: number; voltage_v: number; angle_deg: number }[]
  feeders: { id: string; loading_pct: number; current_a: number; from_power_kw: number; losses_kw: number }[]
  unmeasured_wallboxes: string[]; warnings: string[]; assumptions: Record<string, unknown>; study_hash: string
}
