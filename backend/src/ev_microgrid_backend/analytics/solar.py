"""Clear-sky PVWatts reference using the validated site location and PV assumptions."""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

from ..settings import SiteConfig, derived_path
from ..telemetry.weather import DEFAULT_MANIFEST


def clear_sky(raw_times: list[str], config: SiteConfig) -> list[dict]:
    if not raw_times:
        return []
    if config.solar_model is None:
        return [{"clearsky_kw": None, "status": "not_configured"} for _ in raw_times]
    import pandas as pd
    import pvlib

    location = json.loads(DEFAULT_MANIFEST.read_text())["site_coordinates"]
    source_zone = ZoneInfo(config.source_timestamp_timezone)
    moments = [datetime.fromisoformat(value).replace(tzinfo=source_zone) for value in raw_times]
    times = pd.DatetimeIndex(moments)
    site = pvlib.location.Location(
        float(location["latitude"]), float(location["longitude"]), tz=config.source_timestamp_timezone
    )
    position = site.get_solarposition(times)
    irradiance = site.get_clearsky(times, model="ineichen")
    model = config.solar_model
    plane = pvlib.irradiance.get_total_irradiance(
        model.tilt_deg,
        model.azimuth_deg,
        position["apparent_zenith"],
        position["azimuth"],
        irradiance["dni"],
        irradiance["ghi"],
        irradiance["dhi"],
    )
    dc_w = pvlib.pvsystem.pvwatts_dc(
        plane["poa_global"],
        25,
        model.nameplate_kw * 1000,
        model.temperature_coefficient_pct_per_c / 100,
        25,
    )
    ac_w = pvlib.inverter.pvwatts(dc_w, model.nameplate_kw * 1100)
    return [
        {
            "clearsky_kw": round(max(float(power), 0.0) / 1000, 4),
            "status": "physical_clear_sky_reference",
        }
        for power in ac_w
    ]


def scaled_clear_sky(raw_times: list[str], config: SiteConfig, source_sha256: str) -> tuple[list[dict], dict]:
    targets = clear_sky(raw_times, config)
    path = Path(os.environ.get("SOFIE_ALIGNED_DB", derived_path().with_name("aligned_15min.db")))
    if not path.is_file() or config.solar_model is None:
        return targets, {"scaled": False, "calibration_samples": 0}
    scale, calibration_samples = _fit_scale(
        path, source_sha256, config.model_dump_json(), path.stat().st_mtime_ns
    )
    if scale is None:
        return targets, {"scaled": False, "calibration_samples": calibration_samples}
    scaled = [
        {**row, "clearsky_kw": None if row["clearsky_kw"] is None else round(row["clearsky_kw"] * scale, 4)}
        for row in targets
    ]
    return scaled, {
        "scaled": True,
        "calibration_samples": calibration_samples,
        "scale": round(scale, 5),
        "scope": "Median physical-reference scale fit on daylight pre-test observed PV only",
        "nameplate_note": "Configured nameplate is a modeling ceiling, not verified equipment; fitted scale supplies the reference magnitude",
    }


@lru_cache(maxsize=16)
def _fit_scale(path: Path, source_sha256: str, config_json: str, _mtime_ns: int) -> tuple[float | None, int]:
    config = SiteConfig.model_validate_json(config_json)
    assert config.solar_model is not None
    with sqlite3.connect(f"file:{path.resolve()}?mode=ro&immutable=1", uri=True) as db:
        db.row_factory = sqlite3.Row
        metadata = dict(db.execute("SELECT key,value FROM metadata"))
        if metadata.get("source_sha256") != source_sha256:
            raise ValueError("Clear-sky reference uses a different SOFIE source")
        rows = db.execute(
            "SELECT raw_time,solar_observed_kw FROM aligned_interval "
            "WHERE split='train' AND solar_observed_kw IS NOT NULL ORDER BY raw_time"
        ).fetchall()
    reference = clear_sky([row["raw_time"] for row in rows], config)
    floor = config.solar_model.nameplate_kw * 0.02
    usable = [
        (row["clearsky_kw"], float(observed["solar_observed_kw"]))
        for row, observed in zip(reference, rows)
        if row["clearsky_kw"] is not None and row["clearsky_kw"] > floor
    ]
    if len(usable) < 8:
        return None, len(usable)
    return float(np.median([observed / predicted for predicted, observed in usable])), len(usable)
