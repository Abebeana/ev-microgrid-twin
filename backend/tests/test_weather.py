"""Contracts for the pinned SOFIE ERA5 hourly reanalysis archive."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from ev_microgrid_backend.telemetry.weather import (
    DEFAULT_MANIFEST,
    DEFAULT_WEATHER,
    PINNED_SHA256,
    load_weather,
    weather_at,
)


def test_pinned_archive_is_complete_and_hourly() -> None:
    weather = load_weather()
    assert weather.sha256 == PINNED_SHA256
    assert weather.model == "era5"
    assert weather.row_count == 5064
    assert weather.first_hour_utc.isoformat() == "2025-12-01T00:00:00+00:00"
    assert weather.last_hour_utc.isoformat() == "2026-06-29T23:00:00+00:00"
    assert (weather.grid_latitude, weather.grid_longitude) == (50.75, 11.0)
    first = weather.at("2025-12-01 00:00")
    same_hour = weather.at("2025-12-01 00:45")
    next_hour = weather.at("2025-12-01 01:00")
    assert first == same_hour
    assert first["source_hour_utc"] == "2025-12-01T00:00:00+00:00"
    assert next_hour["source_hour_utc"] == "2025-12-01T01:00:00+00:00"
    assert first["wind_speed_mps"] == 4.95
    assert first["shortwave_radiation_wm2"] == 0
    assert first["temperature_c"] == 2.6
    assert first["weather_provenance"] == "open_meteo_era5_reanalysis"
    assert first["weather_source_sha256"] == PINNED_SHA256
    with pytest.raises(ValueError, match="outside the pinned archive"):
        weather.at("2025-11-30 23:59")
    with pytest.raises(ValueError, match="outside the pinned archive"):
        weather.at("2026-06-30 00:00")


def test_source_clock_timezone_is_explicit() -> None:
    utc = weather_at("2025-12-01 00:15", {"source_timestamp_timezone": "UTC"})
    berlin = weather_at("2025-12-01 01:15", {"source_timestamp_timezone": "Europe/Berlin"})
    aware = weather_at("2025-12-01T01:15:00+01:00")
    assert utc == berlin == aware


def _altered_archive(tmp_path: Path, mutate) -> tuple[Path, Path]:
    payload = json.loads(DEFAULT_WEATHER.read_text())
    mutate(payload)
    archive = tmp_path / DEFAULT_WEATHER.name
    archive.write_text(json.dumps(payload))
    manifest = json.loads(DEFAULT_MANIFEST.read_text())
    manifest["sha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
    contract = tmp_path / "manifest.json"
    contract.write_text(json.dumps(manifest))
    return archive, contract


def test_archive_rejects_changed_bytes(tmp_path: Path) -> None:
    archive = tmp_path / DEFAULT_WEATHER.name
    archive.write_bytes(DEFAULT_WEATHER.read_bytes() + b" ")
    (tmp_path / "manifest.json").write_bytes(DEFAULT_MANIFEST.read_bytes())
    with pytest.raises(ValueError, match="SHA-256"):
        load_weather(archive)


@pytest.mark.parametrize(
    ("mutate", "error"),
    [
        (lambda p: p["hourly"]["time"].__setitem__(10, p["hourly"]["time"][9]), "expected UTC hour"),
        (lambda p: p["hourly"]["wind_speed_100m"].__setitem__(10, None), "null or non-finite"),
        (lambda p: p["hourly_units"].__setitem__("wind_speed_100m", "km/h"), "units"),
        (lambda p: p["hourly"].__setitem__("shortwave_radiation", p["hourly"]["shortwave_radiation"][:-1]), "length"),
    ],
)
def test_archive_rejects_incomplete_or_changed_fields(tmp_path: Path, mutate, error: str) -> None:
    archive, contract = _altered_archive(tmp_path, mutate)
    with pytest.raises(ValueError, match=error):
        load_weather(archive, manifest_path=contract)
