"""Build a dense, provenance-preserving 15-minute four-source dataset.

Run with ``python -m ev_microgrid_backend.training.aligned`` after rebuilding the
SOFIE replay and fetching the pinned ERA5 archive. All source kinds share one
calendar spine; missing measurements remain NULL and model estimates carry a
separate status. The scenario grid row is a constrained power-balance result.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

from ..analytics.hybrid import tariff_at, wind_power_from_speed
from ..settings import DEFAULT_CONFIG, DEFAULT_DERIVED, ROOT, SOURCE_CONTRACT
from ..telemetry.weather import DEFAULT_WEATHER, load_weather
from .modulus import FEATURE_NAMES, fit_estimator


SCHEMA_VERSION = 1
DEFAULT_ALIGNED = ROOT / "data/derived/aligned_15min.db"
DEFAULT_MANIFEST = ROOT / "data/derived/aligned_manifest.json"
SOURCE_KINDS = ("solar", "wind", "battery", "grid")


def _hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _floor_slot(raw: str) -> datetime:
    instant = datetime.fromisoformat(raw)
    if instant.tzinfo is not None:
        raise ValueError("SOFIE source timestamps must be UTC-naive in the replay store")
    return instant.replace(minute=instant.minute // 15 * 15, second=0, microsecond=0)


def _time_features(moment: datetime, weather: dict, first: datetime) -> list[float]:
    hour = moment.hour + moment.minute / 60
    weekday = moment.weekday()
    year_day = moment.timetuple().tm_yday + hour / 24
    return [
        math.sin(2 * math.pi * hour / 24), math.cos(2 * math.pi * hour / 24),
        math.sin(2 * math.pi * weekday / 7), math.cos(2 * math.pi * weekday / 7),
        math.sin(2 * math.pi * year_day / 365.25), math.cos(2 * math.pi * year_day / 365.25),
        float(weather["shortwave_radiation_wm2"]) / 1000,
        float(weather["temperature_c"]) / 40,
        float(weather["wind_speed_mps"]) / 20,
        (moment - first).total_seconds() / 86400 / 365,
    ]


def _buckets(db: sqlite3.Connection) -> dict[str, dict]:
    """Aggregate valid minute values; a missing minute never becomes zero."""
    rows = db.execute("""
        SELECT m.raw_minute, m.solar_kw, m.battery_soc_pct,
               m.battery_1_dc_kw, m.battery_2_dc_kw,
               c.ev_kw, c.reporting_wallboxes
        FROM microgrid_minute AS m
        LEFT JOIN (
            SELECT raw_minute, SUM(power_kw) AS ev_kw,
                   COUNT(*) AS reporting_wallboxes
            FROM charger_minute GROUP BY raw_minute
        ) AS c ON c.raw_minute = m.raw_minute
        ORDER BY m.raw_minute
    """)
    buckets: dict[str, dict] = defaultdict(lambda: {
        "site": 0, "solar": [], "ev": [], "soc": [], "battery_dc": [], "boxes": [],
    })
    for row in rows:
        minute = row[0]
        key = minute[:14] + f"{int(minute[14:16]) // 15 * 15:02d}"
        bucket = buckets[key]
        bucket["site"] += 1
        if row[1] is not None:
            bucket["solar"].append(float(row[1]))
        if row[2] is not None:
            bucket["soc"].append(float(row[2]))
        if row[3] is not None and row[4] is not None:
            # Raw SBHS DC power is positive while charging. Store that sign here;
            # invert only when exposing generation-positive source measurements.
            bucket["battery_dc"].append(float(row[3]) + float(row[4]))
        if row[5] is not None:
            bucket["ev"].append(float(row[5]))
            bucket["boxes"].append(int(row[6]))
    return dict(buckets)


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def build(
    db_path: Path = DEFAULT_DERIVED, config_path: Path = DEFAULT_CONFIG,
    output_path: Path = DEFAULT_ALIGNED, manifest_path: Path = DEFAULT_MANIFEST,
    weather_path: Path = DEFAULT_WEATHER, *, test_days: int = 30, seed: int = 42,
    max_epochs: int = 80,
) -> dict:
    """Train on prior observations, evaluate on last 30 days, and save aligned rows."""
    db_path, config_path = Path(db_path), Path(config_path)
    output_path, manifest_path = Path(output_path), Path(manifest_path)
    config = json.loads(config_path.read_text())
    if config["optimizer_step_minutes"] != 15 or config["source_timestamp_timezone"] != "UTC":
        raise ValueError("Aligned SOFIE build requires 15-minute UTC source timestamps")
    if test_days <= 0:
        raise ValueError("test_days must be positive")
    uri = f"file:{db_path.resolve()}?mode=ro"
    with sqlite3.connect(uri, uri=True) as db:
        metadata = dict(db.execute("SELECT key,value FROM metadata"))
        if metadata.get("source_sha256") != SOURCE_CONTRACT["sha256"]:
            raise ValueError("SOFIE replay source hash differs from pinned source")
        if metadata.get("schema_version") != "8":
            raise ValueError("Rebuild the SOFIE replay with battery DC schema 8")
        first = _floor_slot(metadata["first_raw"])
        last = _floor_slot(metadata["last_raw"])
        buckets = _buckets(db)
    weather = load_weather(weather_path)
    test_first = (last.replace(hour=0, minute=0) - timedelta(days=test_days - 1))
    times: list[datetime] = []
    current = first
    while current <= last:
        times.append(current)
        current += timedelta(minutes=15)
    if not times or test_first <= first:
        raise ValueError("Not enough source history for chronological train/test")
    features = []
    records = []
    observed_solar, observed_ev = [], []
    wind_model = []
    for moment in times:
        key = moment.strftime("%Y-%m-%d %H:%M")
        bucket = buckets.get(key, {"site": 0, "solar": [], "ev": [], "soc": [], "battery_dc": [], "boxes": []})
        weather_row = weather.at(key)
        wind_kw = wind_power_from_speed(float(weather_row["wind_speed_mps"]), config["wind_model"])
        tariff = tariff_at(key, config)
        solar_minutes, ev_minutes = len(bucket["solar"]), len(bucket["ev"])
        battery_minutes = len(bucket["battery_dc"])
        threshold = config["optimizer_min_coverage_pct"] / 100 * 15
        solar = _mean(bucket["solar"]) if solar_minutes >= threshold else None
        ev = _mean(bucket["ev"]) if ev_minutes >= threshold else None
        battery_dc_charge = _mean(bucket["battery_dc"]) if battery_minutes >= threshold else None
        soc = _mean(bucket["soc"])
        features.append(_time_features(moment, weather_row, first))
        observed_solar.append(np.nan if solar is None else solar)
        observed_ev.append(np.nan if ev is None else ev)
        wind_model.append(round(wind_kw, 4))
        records.append({
            "time": key, "split": "test" if moment >= test_first else "train",
            "site_minutes": bucket["site"], "solar_minutes": solar_minutes,
            "ev_minutes": ev_minutes, "battery_minutes": battery_minutes,
            "minimum_reporting_wallboxes": min(bucket["boxes"]) if bucket["boxes"] else None,
            "battery_soc_pct": soc, "battery_dc_charge_kw": battery_dc_charge,
            "wind_speed_mps": float(weather_row["wind_speed_mps"]),
            "irradiance_wm2": float(weather_row["shortwave_radiation_wm2"]),
            "temperature_c": float(weather_row["temperature_c"]),
            "weather_hour_utc": weather_row["source_hour_utc"],
            "buy_eur_per_kwh": float(tariff["buy_eur_per_kwh"]),
            "sell_eur_per_kwh": float(tariff["sell_eur_per_kwh"]),
            "grid_carbon_kg_per_kwh": float(tariff["grid_carbon_kg_per_kwh"]),
        })
    X = np.asarray(features, dtype=np.float64)
    solar_y, ev_y = np.asarray(observed_solar), np.asarray(observed_ev)
    train = np.asarray([row["split"] == "train" for row in records])
    test = ~train
    model_dir = output_path.parent / "modulus_models"
    solar_fit = fit_estimator(name="solar", features=X, observed_kw=solar_y,
                              train_mask=train, test_mask=test,
                              checkpoint=model_dir / "solar.mdlus", seed=seed,
                              max_epochs=max_epochs)
    ev_fit = fit_estimator(name="ev", features=X, observed_kw=ev_y,
                           train_mask=train, test_mask=test,
                           checkpoint=model_dir / "ev.mdlus", seed=seed + 1,
                           max_epochs=max_epochs)
    solar_predictions = np.clip(solar_fit.predictions_kw, 0, config["solar_validation_max_kw"])
    ev_predictions = np.clip(ev_fit.predictions_kw, 0, 8 * config["charger_validation_max_kw"])

    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = output_path.with_suffix(".building")
    temporary.unlink(missing_ok=True)
    target = sqlite3.connect(temporary)
    target.execute("PRAGMA foreign_keys=ON")
    try:
        target.executescript("""
            CREATE TABLE aligned_interval (
                raw_time TEXT PRIMARY KEY, split TEXT NOT NULL CHECK(split IN ('train','test')),
                site_minutes INTEGER NOT NULL, solar_minutes INTEGER NOT NULL,
                ev_minutes INTEGER NOT NULL, battery_minutes INTEGER NOT NULL,
                minimum_reporting_wallboxes INTEGER,
                solar_observed_kw REAL, solar_estimated_kw REAL NOT NULL,
                solar_used_kw REAL NOT NULL, solar_status TEXT NOT NULL,
                ev_observed_kw REAL, ev_estimated_kw REAL NOT NULL,
                ev_used_kw REAL NOT NULL, ev_status TEXT NOT NULL,
                battery_soc_observed_pct REAL, battery_dc_charge_observed_kw REAL,
                wind_speed_era5_mps REAL NOT NULL, wind_model_kw REAL NOT NULL,
                irradiance_era5_wm2 REAL NOT NULL, temperature_era5_c REAL NOT NULL,
                weather_hour_utc TEXT NOT NULL,
                grid_import_scenario_kw REAL NOT NULL, grid_export_scenario_kw REAL NOT NULL,
                unserved_scenario_kw REAL NOT NULL, curtailed_scenario_kw REAL NOT NULL,
                buy_eur_per_kwh REAL NOT NULL, sell_eur_per_kwh REAL NOT NULL,
                grid_carbon_kg_per_kwh REAL NOT NULL
            );
            CREATE TABLE source_interval (
                raw_time TEXT NOT NULL REFERENCES aligned_interval(raw_time),
                source_kind TEXT NOT NULL CHECK(source_kind IN ('solar','wind','battery','grid')),
                observed_kw REAL, estimated_kw REAL, baseline_kw REAL,
                status TEXT NOT NULL, coverage_minutes INTEGER NOT NULL,
                measurement_domain TEXT, source_id TEXT NOT NULL, source_sha256 TEXT,
                note TEXT NOT NULL,
                PRIMARY KEY(raw_time, source_kind)
            );
            CREATE INDEX source_interval_kind_time ON source_interval(source_kind, raw_time);
            CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        interval_batch, source_batch = [], []
        grid = config["grid_connection"]
        for index, row in enumerate(records):
            solar_obs = None if np.isnan(solar_y[index]) else float(solar_y[index])
            ev_obs = None if np.isnan(ev_y[index]) else float(ev_y[index])
            solar_est, ev_est = float(solar_predictions[index]), float(ev_predictions[index])
            solar_used = solar_obs if solar_obs is not None else solar_est
            ev_used = ev_obs if ev_obs is not None else ev_est
            wind_kw = wind_model[index]
            # Baseline scenario assumes zero BESS dispatch. Measured DC power
            # cannot be inserted into an AC balance without an inverter model.
            residual = ev_used - solar_used - wind_kw
            import_kw = min(max(residual, 0.0), grid["max_import_kw"])
            export_kw = min(max(-residual, 0.0), grid["max_export_kw"])
            unserved = max(residual - import_kw, 0.0)
            curtailed = max(-residual - export_kw, 0.0)
            solar_status = "observed" if solar_obs is not None else "physicsnemo_estimate"
            ev_status = "observed" if ev_obs is not None else "physicsnemo_estimate"
            battery_charge = row["battery_dc_charge_kw"]
            interval_batch.append((
                row["time"], row["split"], row["site_minutes"], row["solar_minutes"],
                row["ev_minutes"], row["battery_minutes"], row["minimum_reporting_wallboxes"],
                solar_obs, solar_est, solar_used, solar_status,
                ev_obs, ev_est, ev_used, ev_status,
                row["battery_soc_pct"], battery_charge,
                row["wind_speed_mps"], wind_kw, row["irradiance_wm2"],
                row["temperature_c"], row["weather_hour_utc"],
                import_kw, export_kw, unserved, curtailed,
                row["buy_eur_per_kwh"], row["sell_eur_per_kwh"], row["grid_carbon_kg_per_kwh"],
            ))
            source_batch.extend((
                (row["time"], "solar", solar_obs, solar_est, solar_used,
                 solar_status, row["solar_minutes"], "AC", "SOFIE:p_actual",
                 metadata["source_sha256"], "Observed mean when >=12 valid minutes; otherwise train-only PhysicsNeMo estimate"),
                (row["time"], "wind", None, wind_kw, wind_kw,
                 "era5_power_curve_scenario", 0, "AC", "Open-Meteo:ERA5:wind_speed_100m",
                 weather.sha256, "Hourly ERA5 grid-cell wind, converted using configured hypothetical turbine curve"),
                (row["time"], "battery", -battery_charge if battery_charge is not None else None,
                 None, 0.0, "observed_dc_scenario_idle" if battery_charge is not None else "missing_dc_scenario_idle",
                 row["battery_minutes"], "DC", "SOFIE:SBHS_1_bat_P+SBHS_2_bat_P",
                 metadata["source_sha256"], "Measured DC discharge-positive; baseline AC dispatch explicitly idle, not inferred from DC"),
                (row["time"], "grid", None, import_kw - export_kw, import_kw - export_kw,
                 "scenario_balance", 0, "AC", "configured_hypothetical_PCC",
                 None, "No utility meter; import-positive net is constrained residual of PV, wind, EV and idle battery"),
            ))
        target.executemany("INSERT INTO aligned_interval VALUES (" + ",".join("?" * 29) + ")", interval_batch)
        target.executemany("INSERT INTO source_interval VALUES (" + ",".join("?" * 11) + ")", source_batch)
        meta = {
            "schema_version": str(SCHEMA_VERSION), "source_sha256": metadata["source_sha256"],
            "source_replay_schema_version": metadata["schema_version"],
            "weather_sha256": weather.sha256, "site_config_sha256": _hash(config_path),
            "solar_model_sha256": solar_fit.checkpoint_sha256,
            "ev_model_sha256": ev_fit.checkpoint_sha256,
            "first_raw_time": records[0]["time"], "last_raw_time": records[-1]["time"],
            "test_first": test_first.strftime("%Y-%m-%d %H:%M"),
        }
        target.executemany("INSERT INTO metadata VALUES (?,?)", meta.items())
        target.commit()
        if target.execute("SELECT count(*) FROM source_interval").fetchone()[0] != len(times) * 4:
            raise AssertionError("Each timestamp must have exactly four source rows")
        for kind in SOURCE_KINDS:
            if target.execute("SELECT count(*) FROM source_interval WHERE source_kind=?", (kind,)).fetchone()[0] != len(times):
                raise AssertionError(f"Unequal source row count for {kind}")
    except Exception:
        target.close()
        temporary.unlink(missing_ok=True)
        raise
    target.close()
    temporary.replace(output_path)
    report = {
        "schema_version": SCHEMA_VERSION, "aligned_db": output_path.name,
        "aligned_db_sha256": _hash(output_path), "source_sha256": metadata["source_sha256"],
        "replay_schema_version": metadata["schema_version"],
        "weather_sha256": weather.sha256, "weather_hour_rows": weather.row_count,
        "site_config_sha256": _hash(config_path),
        "first": records[0]["time"], "last": records[-1]["time"],
        "test_first": test_first.strftime("%Y-%m-%d %H:%M"),
        "time_grain_minutes": 15, "weather_grain_minutes": 60,
        "interval_rows": len(times), "source_rows": len(times) * 4,
        "rows_per_source": {kind: len(times) for kind in SOURCE_KINDS},
        "train_intervals": int(train.sum()), "test_intervals": int(test.sum()),
        "observed_solar_intervals": int(np.isfinite(solar_y).sum()),
        "observed_ev_intervals": int(np.isfinite(ev_y).sum()),
        "observed_battery_dc_intervals": sum(row["battery_dc_charge_kw"] is not None for row in records),
        "observed_wind_intervals": 0, "observed_grid_intervals": 0,
        "features": list(FEATURE_NAMES), "seed": seed,
        "models": {
            name: {
                "framework": "NVIDIA PhysicsNeMo", "architecture": "FullyConnected 10-64-64-64-1",
                "checkpoint": f"modulus_models/{name}.mdlus",
                "checkpoint_sha256": fit.checkpoint_sha256,
                "train_rows": fit.train_rows, "validation_rows": fit.validation_rows,
                "test_rows": fit.test_rows, "epochs_run": fit.epochs_run,
                "validation_mae_kw": fit.validation_mae_kw,
                "test_mae_kw": fit.test_mae_kw, "test_rmse_kw": fit.test_rmse_kw,
            } for name, fit in (("solar", solar_fit), ("ev", ev_fit))
        },
        "provenance": {
            "solar": "measured SOFIE PV where covered; otherwise PhysicsNeMo estimate",
            "wind": "ERA5 reanalysis wind speed through configured hypothetical turbine power curve",
            "battery": "measured SOFIE DC power; scenario AC dispatch is zero unless an explicit policy runs",
            "grid": "no measured utility connection; constrained scenario energy balance",
            "ev": "measured wallbox demand where covered; otherwise PhysicsNeMo estimate",
        },
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(report, indent=2) + "\n")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DERIVED)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--weather", type=Path, default=DEFAULT_WEATHER)
    parser.add_argument("--output", type=Path, default=DEFAULT_ALIGNED)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--test-days", type=int, default=30)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--max-epochs", type=int, default=80)
    args = parser.parse_args()
    result = build(args.db, args.config, args.output, args.manifest, args.weather,
                   test_days=args.test_days, seed=args.seed, max_epochs=args.max_epochs)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
