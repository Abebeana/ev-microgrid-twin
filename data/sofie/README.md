# SOFIE microgrid data

`sofie_data_2025-12-01_bis_2026-06-30.json` is the only **on-site electrical measurement** input. The replay store, aligned training data, and RL results are derived products. The separately archived ERA5 weather data in [`../weather`](../weather) are off-site **historical reanalysis**, not a SOFIE measurement or operational forecast. Synthetic fixtures belong only to tests.

The replay source is the downloaded `sofie_data_2025-12-01_bis_2026-06-30.json` export. The application no longer reads the older SQLite source file. The JSON is excluded from Git because it is 2,789,803,901 bytes.

- SHA-256 of the local JSON: `3aec010bc9b592652ed4528c2712124630eef3a31f31e3189c04f227cc7b1428`
- Format: indented pandas split-orientation JSON; each of eight tables has `index`, `columns`, and `data` arrays.
- The eight tables are `charge_box`, `connector`, `connector_meter_value`, `connector_status`, `logging`, `scn_values`, `transaction_start`, and `transaction_stop`.
- The actual `logging` timestamps run from `2025-12-01 00:00:02` to `2026-06-29 23:59:57`. No 30 June microgrid readings are present despite the filename.
- Row counts: `logging` **3,607,431**; `connector_meter_value` **1,907,665**; `scn_values` **537,271**; `connector_status` **41,469**; `transaction_start` **944**; `transaction_stop` **963**; `connector` **16**; `charge_box` **8**.

The JSON export uses the string `"None"` for many missing values. The importer converts it to missing data where relevant; it does not turn missing solar readings into zero. It records 17 stop IDs without a start in this period, so those stops do not become reconstructed sessions. The older SQLite file is not consulted.

The supplied `README_v6_eng.pdf` describes the raw fields. Its key electrical conversions are:

| Field | Meaning and unit |
| --- | --- |
| `logging.p_actual` | Measured PV feed-in active power, W; missing values stay unknown. |
| `logging.solar_ext` | On-site measured irradiance, raw ×0.001 W/m²; not PV power. |
| `logging.p_actual_calc` | Calculated active power, W; not the `p_actual` measurement and not a safe direct replacement. |
| `logging.SBHS_1_bat_P`, `SBHS_2_bat_P` | Measured per-system battery **DC** power, W. Positive values empirically track rising per-system SoC and thus charging; negative values track discharging. |
| `logging.bat_soc`, `SBHS_1_bat_soc`, `SBHS_2_bat_soc` | Battery state of charge, %. Per-system zero/missing values need review. |
| `logging.bat_temp` | Battery temperature, raw ×0.1 °C. |
| `logging.P_sum` | Signed total three-phase active power of the **island grid**, raw ×10 W. It is not a utility connection meter. |
| `logging.grid_freq` | Island-grid frequency, raw ×0.01 Hz. |
| `scn_values.SCN_L1/L2/L3` | Measured charging-network phase current, A, not kW. |
| `connector_meter_value.Power.Active.Import` | Wallbox active power when the unit is W and connector ID is 1. A missing reading is not zero. |
| `transaction_start.start_value`, `transaction_stop.stop_value` | Energy meter registers in Wh, subject to matching and register quality checks. |

The replay importer rejects non-finite or >±18 kW per-system DC battery samples and retains per-minute valid counts. On this exact file it finds 57 missing battery 1 DC samples, 6 missing battery 2 DC samples, and no samples outside the validation range. The importer has 300,617 microgrid minutes; the two DC series cover 300,614 and 300,617 of those minutes. Solar `p_actual` has values in 158,081 minutes, and wallbox power has values in 132,032 distinct minutes. Nighttime PV absence and periods without a wallbox meter report must retain missingness and provenance.

This export contains **no wind turbine output or utility import/export measurements**. The grid word in `P_sum` and `grid_freq` refers to the island grid. A downstream dataset must not manufacture wind or utility training targets from those fields. The [pipeline contract](../../docs/data-pipeline.md#four-source-aligned-dataset) explains the 15-minute, four-source aligned dataset, its separate reanalysis, learned, and scenario fields, and its held-out test split. Source timestamps have no declared timezone; the configured UTC interpretation is an explicit assumption.
