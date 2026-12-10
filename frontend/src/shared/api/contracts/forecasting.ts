type Validation = { samples: number; mae_kw: number | null; p80_absolute_error_kw: number | null }
type Estimate = {
  predicted_kw: number | null; estimated_kw: number | null; estimate_status: string
  lower_kw: number | null; upper_kw: number | null; interval_status: string; validation: Validation
}
type Uncertainty = {
  method: string; confidence_level: number; calibrated: boolean; calibration_samples: number
  calibration_last_raw: string | null; held_out_samples: number; held_out_coverage_pct: number | null
  calibration_scope: string
}
export type BaselineForecast = { model: string; mode: string; origin_raw: string; origin_site_time: string
  source_sha256: string; wallboxes_required: number; scope: string; uncertainty_note: string
  uncertainty: { solar: Uncertainty; ev: Uncertainty }
  clear_sky: { scaled: boolean; calibration_samples: number; scale?: number; scope?: string; nameplate_note?: string }
  rows: { horizon_minutes: number; raw_time: string; site_time: string
    solar: Estimate & { clearsky_kw: number | null; status: string }
    observed_ev: Estimate
    wind: { predicted_kw: number | null; wind_speed_mps: number | null; provenance: string; weather_hour_utc?: string | null } }[] }
