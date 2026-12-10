"""Weather-backed wind and configured hybrid exchange assumptions."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from ..settings import SiteConfig
from ..telemetry.weather import weather_at


def wind_at(raw_time: str, config: SiteConfig | dict) -> dict[str, float | str]:
    model = config.wind_model if isinstance(config, SiteConfig) else config["wind_model"]
    weather = weather_at(raw_time, config)
    speed = float(weather["wind_speed_mps"])
    power = wind_power_from_speed(speed, model)
    capacity = model["rated_power_kw"]
    return {"wind_speed_mps": round(speed, 3), "wind_kw": round(power, 4),
            "wind_capacity_factor_pct": round(power / capacity * 100, 2),
            "wind_provenance": f"{weather['wind_provenance']}_configured_turbine_curve",
            "weather_provenance": str(weather["weather_provenance"]),
            "weather_hour_utc": str(weather["source_hour_utc"]),
            "weather_source_sha256": str(weather["weather_source_sha256"])}


def wind_power_from_speed(speed: float, model: dict) -> float:
    """Apply the configured hypothetical turbine curve to a sourced wind speed."""
    cut_in = model["cut_in_speed_mps"]
    rated = model["rated_speed_mps"]
    cut_out = model["cut_out_speed_mps"]
    capacity = model["rated_power_kw"]
    if speed < cut_in or speed >= cut_out:
        power = 0.0
    elif speed < rated:
        power = capacity * (speed ** 3 - cut_in ** 3) / (rated ** 3 - cut_in ** 3)
    else:
        power = capacity
    return float(power)


def tariff_at(raw_time: str, config: SiteConfig | dict) -> dict[str, float | str]:
    if isinstance(config, SiteConfig):
        source_zone = ZoneInfo(config.source_timestamp_timezone)
        site_zone = ZoneInfo(config.site_timezone)
        tariff = config.tariff or {}
    else:
        source_zone = ZoneInfo(config["source_timestamp_timezone"])
        site_zone = ZoneInfo(config["site_timezone"])
        tariff = config.get("tariff") or {}
    local = datetime.fromisoformat(raw_time).replace(tzinfo=source_zone).astimezone(site_zone)
    hour = local.hour + local.minute / 60
    periods = tariff.get("periods", [])
    period = next((row for row in periods if row["start_hour"] <= hour < row["end_hour"]),
                  {"name": "standard", "buy_eur_per_kwh": 0.27, "sell_eur_per_kwh": 0.08,
                   "grid_carbon_kg_per_kwh": 0.34})
    return {"tariff_period": period["name"], "buy_eur_per_kwh": period["buy_eur_per_kwh"],
            "sell_eur_per_kwh": period["sell_eur_per_kwh"],
            "grid_carbon_kg_per_kwh": period["grid_carbon_kg_per_kwh"],
            "tariff_provenance": "configured_scenario_tariff"}


def residual_exchange(raw_time: str, solar_kw: float | None, ev_kw: float | None,
                      config: SiteConfig | dict, wind_multiplier: float = 1.0) -> dict:
    wind = wind_at(raw_time, config)
    tariff = tariff_at(raw_time, config)
    grid = config.grid_connection if isinstance(config, SiteConfig) else config["grid_connection"]
    solar = solar_kw or 0.0
    demand = ev_kw or 0.0
    wind_kw = float(wind["wind_kw"]) * wind_multiplier
    renewable = solar + wind_kw
    net = demand - renewable
    imported = min(max(net, 0.0), grid["max_import_kw"])
    exported = min(max(-net, 0.0), grid["max_export_kw"])
    curtailed = max(renewable - demand - exported, 0.0)
    used = min(renewable, demand)
    return {**wind, **tariff,
            "wind_kw": round(wind_kw, 4), "renewable_supply_kw": round(renewable, 4),
            "grid_import_kw": round(imported, 4), "grid_export_kw": round(exported, 4),
            "grid_net_kw": round(imported - exported, 4),
            "grid_frequency_hz": 50.0, "grid_voltage_kv": 0.4,
            "grid_status": "importing" if imported > 0.01 else "exporting" if exported > 0.01 else "balanced",
            "renewable_curtailment_kw": round(curtailed, 4),
            "renewable_self_sufficiency_pct": round(used / demand * 100, 2) if demand else 100.0,
            "grid_carbon_kg_per_h": round(imported * float(tariff["grid_carbon_kg_per_kwh"]), 4),
            "energy_cost_eur_per_h": round(imported * float(tariff["buy_eur_per_kwh"])
                                             - exported * float(tariff["sell_eur_per_kwh"]), 4),
            "balance_complete": solar_kw is not None and ev_kw is not None,
            "model_provenance": "SOFIE measured PV/EV, ERA5-derived hypothetical turbine output, and residual scenario grid exchange"}
