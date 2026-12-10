"""Pinned hourly ERA5 reanalysis inputs for the SOFIE hybrid scenario.

The original SOFIE export has no wind or irradiance observations. These
Open-Meteo/ERA5 values describe a nearby model grid cell, not a site meter or
a forecast that would have been available during an historical dispatch run.
The raw API response and its checksum are archived in ``data/weather``.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

if TYPE_CHECKING:
    from ..settings import SiteConfig


ROOT = Path(__file__).resolve().parents[4]
DEFAULT_WEATHER = Path(os.environ.get(
    "SOFIE_WEATHER_JSON",
    ROOT / "data/weather/open_meteo_era5_sofie_2025-12-01_2026-06-29.json",
))
DEFAULT_MANIFEST = DEFAULT_WEATHER.with_name("manifest.json")
PINNED_SHA256 = "b52094b8a6e63813e99132d72bf6a48673ef0558fd5d3a2d1e18c9dd1188d355"
_VARIABLES = {
    "wind_speed_100m": "m/s",
    "shortwave_radiation": "W/m²",
    "temperature_2m": "°C",
}


@dataclass(frozen=True)
class WeatherSeries:
    """Validated, immutable hourly input indexed by UTC hour.

    ``at`` uses the value for the containing UTC hour. Thus all four 15-minute
    slots in an hour share the same ERA5 field; this does not invent finer
    weather observations. Naive SOFIE raw timestamps are interpreted as UTC,
    matching ``config/site.json``'s explicit source-clock interpretation.
    """

    hours_utc: tuple[datetime, ...]
    wind_speed_mps: tuple[float, ...]
    shortwave_radiation_w_m2: tuple[float, ...]
    air_temperature_c: tuple[float, ...]
    sha256: str
    source_url: str
    model: str
    grid_latitude: float
    grid_longitude: float

    @property
    def first_hour_utc(self) -> datetime:
        return self.hours_utc[0]

    @property
    def last_hour_utc(self) -> datetime:
        return self.hours_utc[-1]

    @property
    def row_count(self) -> int:
        return len(self.hours_utc)

    def at(self, raw_time: str) -> dict[str, float | str | int]:
        """Return ERA5 fields at the containing UTC hour of a SOFIE timestamp.

        Naive source timestamps are interpreted as UTC. Offset-aware inputs are
        converted to UTC. A timestamp outside the pinned archive fails loudly.
        """

        try:
            instant = datetime.fromisoformat(raw_time)
        except ValueError as error:
            raise ValueError(f"Invalid weather lookup timestamp: {raw_time!r}") from error
        instant = (instant.replace(tzinfo=timezone.utc) if instant.tzinfo is None
                   else instant.astimezone(timezone.utc))
        hour = instant.replace(minute=0, second=0, microsecond=0)
        index = int((hour - self.first_hour_utc).total_seconds() // 3600)
        if index < 0 or index >= self.row_count or self.hours_utc[index] != hour:
            raise ValueError(
                f"ERA5 weather hour {hour.isoformat()} is outside the pinned archive "
                f"{self.first_hour_utc.isoformat()} through {self.last_hour_utc.isoformat()}"
            )
        return {
            "wind_speed_mps": self.wind_speed_mps[index],
            "shortwave_radiation_wm2": self.shortwave_radiation_w_m2[index],
            "temperature_c": self.air_temperature_c[index],
            "source_hour_utc": hour.isoformat(),
            "weather_resolution_minutes": 60,
            "weather_source_sha256": self.sha256,
            "weather_provenance": "open_meteo_era5_reanalysis",
            "wind_provenance": "open_meteo_era5_reanalysis_100m",
        }


def load_weather(path: Path = DEFAULT_WEATHER, *, manifest_path: Path | None = None) -> WeatherSeries:
    """Read and validate the archived API response against its manifest.

    Custom ``path`` values use a sibling ``manifest.json`` unless
    ``manifest_path`` is supplied. No network call or silent fallback occurs.
    """

    path = Path(path)
    manifest_path = Path(manifest_path) if manifest_path else path.with_name("manifest.json")
    manifest = json.loads(manifest_path.read_text())
    if manifest.get("schema_version") != 1:
        raise ValueError("Unsupported ERA5 weather manifest version")
    if manifest.get("file") != path.name:
        raise ValueError("ERA5 weather filename does not match manifest")
    if path.resolve() == DEFAULT_WEATHER.resolve() and manifest.get("sha256") != PINNED_SHA256:
        raise ValueError("Default ERA5 weather archive differs from the pinned version")
    source_sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if source_sha != manifest.get("sha256"):
        raise ValueError("ERA5 weather archive SHA-256 does not match manifest")
    payload = json.loads(path.read_text())
    _validate_payload(payload, manifest)

    hours = tuple(datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
                  for value in payload["hourly"]["time"])
    return WeatherSeries(
        hours_utc=hours,
        wind_speed_mps=tuple(float(v) for v in payload["hourly"]["wind_speed_100m"]),
        shortwave_radiation_w_m2=tuple(float(v) for v in payload["hourly"]["shortwave_radiation"]),
        air_temperature_c=tuple(float(v) for v in payload["hourly"]["temperature_2m"]),
        sha256=source_sha,
        source_url=manifest["source_url"],
        model=manifest["model"],
        grid_latitude=float(payload["latitude"]),
        grid_longitude=float(payload["longitude"]),
    )


def _validate_payload(payload: dict, manifest: dict) -> None:
    """Reject changed units, clocks, grid cell, missing hours, and bad values."""

    if manifest.get("model") != "era5":
        raise ValueError("ERA5 weather manifest must pin the ERA5 model")
    if manifest.get("hourly_units") != _VARIABLES:
        raise ValueError("ERA5 weather manifest units differ from the pinned contract")
    site = manifest.get("site_coordinates") or {}
    if site.get("latitude") != 50.68327945573772 or site.get("longitude") != 10.93832428838313:
        raise ValueError("ERA5 weather manifest has incorrect SOFIE coordinates")
    source = urlsplit(manifest.get("source_url", ""))
    query = parse_qs(source.query)
    expected_query = {
        "latitude": ["50.68327945573772"],
        "longitude": ["10.93832428838313"],
        "start_date": ["2025-12-01"],
        "end_date": ["2026-06-29"],
        "hourly": ["wind_speed_100m,shortwave_radiation,temperature_2m"],
        "wind_speed_unit": ["ms"],
        "timezone": ["UTC"],
        "models": ["era5"],
    }
    if (source.scheme != "https" or source.netloc != "archive-api.open-meteo.com"
            or source.path != "/v1/archive" or query != expected_query):
        raise ValueError("ERA5 weather source URL differs from the pinned API request")
    if payload.get("utc_offset_seconds") != 0 or payload.get("timezone") not in ("GMT", "UTC"):
        raise ValueError("ERA5 weather response must use UTC")
    if manifest.get("timezone") != "UTC":
        raise ValueError("ERA5 weather manifest must use UTC")
    if payload.get("hourly_units") != {"time": "iso8601", **_VARIABLES}:
        raise ValueError("ERA5 weather units differ from the pinned contract")
    grid = manifest.get("response_grid") or {}
    if (payload.get("latitude") != grid.get("latitude") or payload.get("longitude") != grid.get("longitude")
            or payload.get("elevation") != grid.get("elevation_m")):
        raise ValueError("ERA5 weather grid location differs from manifest")

    hourly = payload.get("hourly")
    if not isinstance(hourly, dict) or set(hourly) != {"time", *_VARIABLES}:
        raise ValueError("ERA5 weather response has unexpected hourly fields")
    times = hourly["time"]
    count = manifest.get("row_count")
    if not isinstance(times, list) or not isinstance(count, int) or len(times) != count:
        raise ValueError("ERA5 weather hour count differs from manifest")
    try:
        first = datetime.fromisoformat(manifest["first_hour_utc"])
        last = datetime.fromisoformat(manifest["last_hour_utc"])
    except (KeyError, ValueError) as error:
        raise ValueError("Invalid ERA5 weather manifest time bounds") from error
    if first.tzinfo is None or last.tzinfo is None or first.utcoffset() != timedelta(0) or last.utcoffset() != timedelta(0):
        raise ValueError("ERA5 weather manifest bounds must be UTC")
    if first.minute or first.second or first.microsecond or last.minute or last.second or last.microsecond:
        raise ValueError("ERA5 weather manifest bounds must be whole hours")
    if count != int((last - first).total_seconds() // 3600) + 1:
        raise ValueError("ERA5 weather manifest has inconsistent hour count")
    for index, value in enumerate(times):
        expected = (first + timedelta(hours=index)).strftime("%Y-%m-%dT%H:%M")
        if value != expected:
            raise ValueError(f"ERA5 weather hour {index} is not the expected UTC hour {expected}")
    for name in _VARIABLES:
        values = hourly[name]
        if not isinstance(values, list) or len(values) != count:
            raise ValueError(f"ERA5 weather {name} length differs from hours")
        for index, value in enumerate(values):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"ERA5 weather {name} has a null or non-finite value at hour {index}")
            if name != "temperature_2m" and value < 0:
                raise ValueError(f"ERA5 weather {name} is negative at hour {index}")


@lru_cache(maxsize=1)
def _default_weather() -> WeatherSeries:
    return load_weather()


def weather_at(raw_time: str, config: SiteConfig | dict | None = None) -> dict[str, float | str | int]:
    """Look up archived weather using the configured SOFIE source clock.

    The normal SOFIE source-clock interpretation is UTC. A different explicit
    source timezone is converted before lookup; no weather values are invented.
    """

    source_zone = (config.source_timestamp_timezone if hasattr(config, "source_timestamp_timezone")
                   else config.get("source_timestamp_timezone", "UTC") if config else "UTC")
    instant = datetime.fromisoformat(raw_time)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=ZoneInfo(source_zone))
    return _default_weather().at(instant.isoformat())
