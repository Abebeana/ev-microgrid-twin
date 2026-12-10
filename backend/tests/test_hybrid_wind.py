"""Wind output must follow archived weather while retaining turbine assumptions."""

from __future__ import annotations

import pytest

from ev_microgrid_backend.analytics import hybrid


MODEL = {
    "wind_model": {
        "rated_power_kw": 30.0,
        "cut_in_speed_mps": 3.0,
        "rated_speed_mps": 11.5,
        "cut_out_speed_mps": 25.0,
    }
}


@pytest.mark.parametrize("speed, expected_kw", [
    (2.0, 0.0),
    (3.0, 0.0),
    (11.5, 30.0),
    (24.0, 30.0),
    (25.0, 0.0),
])
def test_wind_power_uses_weather_speed_and_configured_turbine(monkeypatch, speed, expected_kw):
    observed = []

    def weather_at(raw_time, config):
        observed.append((raw_time, config))
        return {
            "wind_speed_mps": speed,
            "wind_provenance": "open_meteo_era5_reanalysis_100m",
            "weather_provenance": "open_meteo_era5_reanalysis",
            "source_hour_utc": "2026-06-01T12:00:00+00:00",
            "weather_source_sha256": "weather-hash",
        }

    monkeypatch.setattr(hybrid, "weather_at", weather_at)
    result = hybrid.wind_at("2026-06-01 12:15", MODEL)

    assert observed == [("2026-06-01 12:15", MODEL)]
    assert result["wind_kw"] == expected_kw
    assert result["wind_capacity_factor_pct"] == expected_kw / 30.0 * 100
    assert result["weather_hour_utc"] == "2026-06-01T12:00:00+00:00"
    assert result["weather_source_sha256"] == "weather-hash"
    assert result["wind_provenance"] == "open_meteo_era5_reanalysis_100m_configured_turbine_curve"


def test_wind_does_not_fabricate_missing_weather(monkeypatch):
    def unavailable(_raw_time, _config):
        raise ValueError("Weather unavailable at 2026-07-01 00:00")

    monkeypatch.setattr(hybrid, "weather_at", unavailable)
    with pytest.raises(ValueError, match="Weather unavailable"):
        hybrid.wind_at("2026-07-01 00:00", MODEL)
