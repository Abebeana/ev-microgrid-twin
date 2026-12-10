"""Validated site configuration; source time interpretation is always explicit."""

from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, field_validator, model_validator

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_CONFIG = ROOT / "config/site.json"
SOURCE_CONTRACT = json.loads(
    Path(os.environ.get("SOFIE_SITE_CONFIG", DEFAULT_CONFIG)).with_name("source.json").read_text()
)
DEFAULT_RAW = Path(SOURCE_CONTRACT["path"])
DEFAULT_DERIVED = ROOT / "data/derived/sofie_replay.db"


class AssetConfig(BaseModel):
    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    kind: Literal["solar", "wind", "battery", "grid", "bus", "other"]
    connected_to: str | None = None


class SolarModelConfig(BaseModel):
    provenance: str
    tilt_deg: float = Field(ge=0, le=90)
    azimuth_deg: float = Field(ge=0, le=360)
    nameplate_kw: float = Field(gt=0)
    temperature_coefficient_pct_per_c: float = Field(lt=0)


class BatteryPhysicsConfig(BaseModel):
    provenance: str
    nominal_pack_voltage_v: float = Field(gt=0)
    nominal_cell_voltage_v: float = Field(gt=0)
    max_cell_c_rate: float = Field(gt=0, le=10)


class ElectricalModelConfig(BaseModel):
    provenance: str
    feeder_length_km: float = Field(gt=0)
    feeder_resistance_ohm_per_km: float = Field(gt=0)
    feeder_reactance_ohm_per_km: float = Field(ge=0)
    feeder_max_current_ka: float = Field(gt=0)
    load_power_factor: float = Field(gt=0, le=1)


class SiteConfig(BaseModel):
    site_id: str
    site_name: str
    site_timezone: str
    source_timestamp_timezone: str
    source_timezone_evidence: str
    default_replay_at: str
    islanded: bool = True
    assets: list[AssetConfig] = Field(min_length=1)
    battery_capacity_kwh: float = Field(gt=0)
    battery_max_power_kw: float = Field(gt=0)
    battery_min_soc_pct: float = Field(ge=0, lt=100)
    battery_model_efficiency: float = Field(gt=0, le=1)
    battery_model_efficiency_note: str
    solar_model: SolarModelConfig | None = None
    battery_physics: BatteryPhysicsConfig | None = None
    electrical_model: ElectricalModelConfig | None = None
    solar_validation_max_kw: float = Field(gt=0)
    charger_validation_max_kw: float = Field(gt=0)
    battery_temperature_min_c: float
    battery_temperature_max_c: float
    optimizer_min_coverage_pct: float = Field(gt=0, le=100)
    optimizer_step_minutes: int = Field(ge=1, le=60)
    optimizer_unserved_weight: float = Field(gt=0)
    optimizer_curtailment_weight: float = Field(gt=0)
    optimizer_throughput_weight: float = Field(gt=0)
    charger_stale_minutes: int = Field(gt=0)
    battery_low_soc_alarm_pct: float = Field(ge=0, le=100)
    battery_high_temp_alarm_c: float
    grid_connection: dict | None = None
    wind_model: dict | None = None
    tariff: dict | None = None
    weather_source: dict | None = None
    forecast_source: dict | None = None
    live_source: dict | None = None
    control_integration: dict | None = None

    @field_validator("site_timezone", "source_timestamp_timezone")
    @classmethod
    def valid_timezone(cls, value: str) -> str:
        ZoneInfo(value)
        return value

    @model_validator(mode="after")
    def validate_island(self) -> "SiteConfig":
        if self.islanded and self.grid_connection is not None:
            raise ValueError("An islanded site cannot declare a grid connection")
        if self.battery_temperature_min_c >= self.battery_temperature_max_c:
            raise ValueError("Battery temperature validation bounds are reversed")
        if datetime.fromisoformat(self.default_replay_at).tzinfo is None:
            raise ValueError("default_replay_at needs a timezone offset")
        ids = [asset.id for asset in self.assets]
        if len(ids) != len(set(ids)) or sum(asset.kind == "bus" for asset in self.assets) != 1:
            raise ValueError("Asset ids must be unique and exactly one AC bus is required")
        if any(asset.connected_to not in (None, *ids) or asset.connected_to == asset.id for asset in self.assets):
            raise ValueError("Asset connections must refer to another configured asset")
        if 60 % self.optimizer_step_minutes:
            raise ValueError("optimizer_step_minutes must divide one hour")
        return self


def load_site_config() -> SiteConfig:
    path = Path(os.environ.get("SOFIE_SITE_CONFIG", DEFAULT_CONFIG))
    return SiteConfig.model_validate(json.loads(path.read_text()))


def raw_path() -> Path:
    path = Path(os.environ.get("SOFIE_RAW_JSON", DEFAULT_RAW))
    if path.resolve() != DEFAULT_RAW.resolve():
        raise ValueError(f"SOFIE source is pinned to {DEFAULT_RAW}")
    return path


def derived_path() -> Path:
    return Path(os.environ.get("SOFIE_DERIVED_DB", DEFAULT_DERIVED))
