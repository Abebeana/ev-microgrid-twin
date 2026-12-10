export type RlMethod = 'idle' | 'greedy' | 'rl' | 'oracle' | 'sac'
export type RlTotals = { unserved_ev_kwh: number; curtailed_pv_kwh: number; battery_throughput_kwh: number; grid_import_kwh: number; grid_export_kwh: number; net_energy_cost_eur: number; grid_emissions_kg: number }
export type RlExperiment = {
  mode: 'simulated_current_replay'; advisory_only: true; scope: string; clock_note: string; run_hash: string
  source: { sha256: string; site_config_sha256: string; first: string; last: string; timezone_interpretation: string; test_first: string; test_last: string; test_days: number; simulated_current_at: string; simulated_shift_seconds: number }
  experiment: { algorithm: string; policy_sha256: string; continuous_policy: { algorithm: string; policy_sha256: string; training_timesteps: number; action_space: string; environment: string } | null; seed: number; training_iterations: number; training_episodes: number; training_steps: number; test_episodes: number; test_steps: number; excluded_low_coverage_slots: number; rl_greedy_fallback_steps: number; minimum_coverage_pct: number; minimum_episode_steps: number; battery_capacity_kwh: number; battery_max_power_kw: number; battery_min_soc_pct: number; assumed_round_trip_efficiency: number; comparison_note: string }
  totals: Record<RlMethod, RlTotals>
  daily: { source_day: string; methods: Record<RlMethod, RlTotals> }[]
  points: { source_time: string; simulated_at: string; solar_kw: number; wind_kw: number; wind_speed_mps: number; buy_eur_per_kwh: number; sell_eur_per_kwh: number; grid_carbon_kg_per_kwh: number; observed_ev_kw: number; pv_minutes: number; ev_minutes: number; minimum_reporting_wallboxes: number; measured_start_soc_pct: number | null; outcomes: Record<RlMethod, { battery_kw: number; unserved_ev_kwh: number; curtailed_pv_kwh: number; ending_soc_pct: number; grid_import_kwh: number; grid_export_kwh: number; net_energy_cost_eur: number; grid_emissions_kg: number }> }[]
}
