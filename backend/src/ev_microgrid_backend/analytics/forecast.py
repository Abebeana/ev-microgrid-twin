"""Short-horizon trained estimates and a transparent live persistence reference."""

from __future__ import annotations

import os
import sqlite3
from datetime import timedelta
from math import ceil
from pathlib import Path

from fastapi import HTTPException

from ..settings import derived_path, load_site_config
from ..telemetry import replay
from .hybrid import wind_at
from . import solar as pv_model, uncertainty


def _error_summary(errors: list[float]) -> dict:
    if not errors:
        return {"samples": 0, "mae_kw": None, "p80_absolute_error_kw": None}
    ordered = sorted(errors)
    return {"samples": len(errors), "mae_kw": round(sum(errors) / len(errors), 3),
            "p80_absolute_error_kw": round(ordered[ceil(0.8 * len(ordered)) - 1], 3) if len(errors) >= 4 else None}


def _trained_estimates(raw_times: list[str], source_sha256: str) -> dict[str, dict]:
    path = Path(os.environ.get("SOFIE_ALIGNED_DB", derived_path().with_name("aligned_15min.db")))
    if not path.is_file():
        return {}
    try:
        with sqlite3.connect(f"file:{path.resolve()}?mode=ro&immutable=1", uri=True) as db:
            db.row_factory = sqlite3.Row
            metadata = dict(db.execute("SELECT key,value FROM metadata"))
            if metadata.get("source_sha256") != source_sha256:
                raise HTTPException(409, "Trained estimates use a different SOFIE source; rebuild the aligned dataset")
            placeholders = ",".join("?" for _ in raw_times)
            rows = db.execute(
                f"SELECT raw_time,solar_estimated_kw,ev_estimated_kw FROM aligned_interval WHERE raw_time IN ({placeholders})",
                raw_times,
            ).fetchall()
        return {row["raw_time"]: dict(row) for row in rows}
    except sqlite3.DatabaseError as error:
        raise HTTPException(503, "Trained estimate store is unavailable; rebuild the aligned dataset") from error


def baseline(at: str | None = None, live_origin: bool = False,
             live_solar_kw: float | None = None, live_ev_kw: float | None = None) -> dict:
    config = load_site_config()
    moment = replay.source_time(at, config)
    raw = replay.raw_string(moment)
    window_start = replay.raw_string(moment - timedelta(hours=7))
    with replay.connection() as db:
        metadata = {row["key"]: row["value"] for row in db.execute("SELECT key,value FROM metadata WHERE key IN ('first_raw','last_raw','source_sha256')")}
        if raw < metadata["first_raw"][:16] or raw > metadata["last_raw"][:16]:
            raise HTTPException(422, "Forecast origin is outside the SOFIE observation window")
        wallboxes = db.execute("SELECT count(*) FROM wallbox").fetchone()[0]
        solar = {row["raw_minute"]: row["solar_kw"] for row in db.execute(
            "SELECT raw_minute,solar_kw FROM microgrid_minute WHERE raw_minute BETWEEN ? AND ?", (window_start, raw))}
        charging = {row["raw_minute"]: row["power_kw"] if row["boxes"] == wallboxes else None
                    for row in db.execute(
                        "SELECT raw_minute,sum(power_kw) power_kw,count(*) boxes FROM charger_minute "
                        "WHERE raw_minute BETWEEN ? AND ? GROUP BY raw_minute", (window_start, raw))}

    def value(series: dict, time) -> float | None:
        return series.get(replay.raw_string(time))

    current_solar = live_solar_kw if live_origin else value(solar, moment)
    current_ev = live_ev_kw if live_origin else value(charging, moment)
    targets = [moment + timedelta(minutes=horizon) for horizon in (15, 30, 45, 60)]
    target_raw_times = [replay.raw_string(target) for target in targets]
    estimates = _trained_estimates(target_raw_times, metadata["source_sha256"])
    physical_solar, clear_sky_metadata = pv_model.scaled_clear_sky(
        target_raw_times, config, metadata["source_sha256"]
    )
    interval_metadata = uncertainty.forecast_intervals(metadata["source_sha256"])
    rows = []
    for index, (horizon, target) in enumerate(zip((15, 30, 45, 60), targets)):
        target_raw = target_raw_times[index]
        estimate = estimates.get(target_raw, {})
        try:
            modeled_wind = wind_at(target_raw, config)
            wind = {"predicted_kw": modeled_wind["wind_kw"],
                    "wind_speed_mps": modeled_wind["wind_speed_mps"],
                    "provenance": modeled_wind["wind_provenance"],
                    "weather_hour_utc": modeled_wind["weather_hour_utc"]}
        except ValueError:
            wind = {"predicted_kw": None, "wind_speed_mps": None,
                    "provenance": "outside_pinned_era5_archive", "weather_hour_utc": None}
        solar_errors = []
        ev_errors = []
        for offset in range(1, 25):
            past = moment - timedelta(minutes=15 * offset)
            future = past + timedelta(minutes=horizon)
            if future > moment:
                continue
            for series, errors in ((solar, solar_errors), (charging, ev_errors)):
                before, after = value(series, past), value(series, future)
                if before is not None and after is not None:
                    errors.append(abs(after - before))
        rows.append({"horizon_minutes": horizon, "raw_time": target_raw,
                     "site_time": replay.site_time(target_raw, config),
                     "solar": {"predicted_kw": current_solar, "estimated_kw": estimate.get("solar_estimated_kw"),
                               **physical_solar[index],
                               "lower_kw": None, "upper_kw": None, "interval_status": "unavailable",
                               "estimate_status": "physicsnemo_estimate" if estimate.get("solar_estimated_kw") is not None else "unavailable",
                               "validation": _error_summary(solar_errors)},
                     "observed_ev": {"predicted_kw": current_ev, "estimated_kw": estimate.get("ev_estimated_kw"),
                                     "lower_kw": None, "upper_kw": None, "interval_status": "unavailable",
                                     "estimate_status": "physicsnemo_estimate" if estimate.get("ev_estimated_kw") is not None else "unavailable",
                                     "validation": _error_summary(ev_errors)},
                     "wind": wind})
    uncertainty.apply_intervals(
        [row["solar"] for row in rows], "solar_estimated_kw", interval_metadata["solar"]
    )
    uncertainty.apply_intervals(
        [row["observed_ev"] for row in rows], "ev_estimated_kw", interval_metadata["ev"]
    )
    return {"model": "PhysicsNeMo + MAPIE + pvlib PVWatts + persistence", "mode": "live_short_horizon",
            "origin_raw": raw, "origin_site_time": replay.site_time(raw, config),
            "source_sha256": metadata["source_sha256"], "wallboxes_required": wallboxes, "rows": rows,
            "uncertainty": interval_metadata, "clear_sky": clear_sky_metadata,
            "scope": "Live-origin PV and EV estimates; persistence and clear-sky PV are references, not measured inputs",
            "uncertainty_note": "MAPIE bands are 80% split-conformal intervals calibrated on chronological pre-test observations. Held-out coverage is retrospective; neither band nor coverage is a live probability guarantee."}
