"""Deterministic cost-aware dispatch from live MQTT origins or explicit model-test requests."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from datetime import timedelta
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field

from ..settings import derived_path, load_site_config
from ..telemetry.replay import connection, metadata, raw_string, site_time, source_time
from .hybrid import tariff_at, wind_at, wind_power_from_speed
from . import dispatch


class LiveScenarioContext(BaseModel):
    origin_raw: str
    sequence: int = Field(ge=0)
    initial_soc_pct: float = Field(ge=0, le=100)
    solar_kw: float | None = Field(default=None, ge=0, le=100)
    observed_ev_kw: float | None = Field(default=None, ge=0, le=800)
    wallboxes: dict[str, float] = Field(default_factory=dict)


class ScenarioInput(BaseModel):
    start: str
    hours: int = Field(ge=1, le=24)
    charging_multiplier: float = Field(default=1, ge=0, le=2)
    solar_multiplier: float = Field(default=1, ge=0, le=2)
    wind_multiplier: float = Field(default=1, ge=0, le=2)
    wind_speed_multiplier: float = Field(default=1, ge=0, le=2.5)
    battery_capacity_kwh: float | None = Field(default=None, gt=0, le=500)
    battery_max_power_kw: float | None = Field(default=None, gt=0, le=200)
    battery_min_soc_pct: float | None = Field(default=None, ge=0, le=95)
    battery_round_trip_efficiency: float | None = Field(default=None, gt=0, le=1)
    buy_price_multiplier: float = Field(default=1, ge=0, le=3)
    sell_price_multiplier: float = Field(default=1, ge=0, le=3)
    outage_wallbox_id: str | None = None
    grid_import_limit_kw: float | None = Field(default=None, ge=0, le=500)
    grid_export_limit_kw: float | None = Field(default=None, ge=0, le=500)
    live_context: LiveScenarioContext | None = None


def _inputs(request: ScenarioInput) -> tuple[list[dict], float]:
    config = load_site_config()
    start = source_time(request.start, config)
    step = config.optimizer_step_minutes
    if start.minute % step or start.second or start.microsecond:
        raise HTTPException(422, f"Scenario start must align to a {step}-minute boundary")
    end = start + timedelta(hours=request.hours)
    with connection() as db:
        if request.outage_wallbox_id and not db.execute("SELECT 1 FROM wallbox WHERE id=?", (request.outage_wallbox_id,)).fetchone():
            raise HTTPException(422, "Unknown wallbox in outage scenario")
        rows = db.execute("SELECT raw_minute,solar_kw,battery_soc_pct FROM microgrid_minute WHERE raw_minute>=? AND raw_minute<? ORDER BY raw_minute", (raw_string(start), raw_string(end))).fetchall()
        chargers = db.execute("""SELECT raw_minute,wallbox_id,power_kw FROM charger_minute
            WHERE raw_minute>=? AND raw_minute<?""", (raw_string(start), raw_string(end))).fetchall()
    by_minute: dict[str, dict] = {}
    for row in rows:
        by_minute[row["raw_minute"]] = {"solar": row["solar_kw"], "soc": row["battery_soc_pct"], "charging": 0.0, "charger_count": 0}
    for row in chargers:
        if row["raw_minute"] in by_minute and row["wallbox_id"] != request.outage_wallbox_id:
            by_minute[row["raw_minute"]]["charging"] += row["power_kw"]
            by_minute[row["raw_minute"]]["charger_count"] += 1
    initial = by_minute.get(raw_string(start), {}).get("soc")
    if initial is None:
        raise HTTPException(422, "Battery state of charge is unavailable at the scenario start")
    slots = []
    for index in range(request.hours * 60 // step):
        slot = start + timedelta(minutes=index * step)
        raw = raw_string(slot)
        subset = [by_minute.get(raw_string(slot + timedelta(minutes=m))) for m in range(step)]
        solar = [v["solar"] for v in subset if v and v["solar"] is not None]
        charging = [v["charging"] for v in subset if v and v["charger_count"]]
        coverage = min(len(solar), len(charging)) / step * 100
        if coverage < config.optimizer_min_coverage_pct:
            raise HTTPException(422, f"Insufficient measured PV/charger coverage at {raw} ({coverage:.0f}%); required {config.optimizer_min_coverage_pct:g}%")
        wind = wind_at(raw, config)
        wind_speed = float(wind["wind_speed_mps"]) * request.wind_speed_multiplier
        wind_kw = wind_power_from_speed(wind_speed, config.wind_model) * request.wind_multiplier
        tariff = tariff_at(raw, config)
        tariff["buy_eur_per_kwh"] *= request.buy_price_multiplier
        tariff["sell_eur_per_kwh"] *= request.sell_price_multiplier
        import_limit = config.grid_connection["max_import_kw"] if request.grid_import_limit_kw is None else request.grid_import_limit_kw
        export_limit = config.grid_connection["max_export_kw"] if request.grid_export_limit_kw is None else request.grid_export_limit_kw
        if import_limit == 0:
            export_limit = 0.0
        slots.append({"raw_time": raw, "site_time": site_time(raw, config),
                      "solar_kw": sum(solar) / len(solar) * request.solar_multiplier,
                      "wind_kw": wind_kw, "wind_speed_mps": round(wind_speed, 3),
                      "observed_charging_kw": sum(charging) / len(charging) * request.charging_multiplier,
                      "coverage_pct": coverage,
                      "minimum_reporting_wallboxes": min((v["charger_count"] for v in subset if v), default=0),
                      "grid_import_limit_kw": import_limit, "grid_export_limit_kw": export_limit,
                      **tariff})
    return slots, initial


def _live_inputs(request: ScenarioInput) -> tuple[list[dict], float]:
    """Build an advisory horizon from one live MQTT origin and trained estimates."""
    config = load_site_config()
    live = request.live_context
    if live is None:
        raise ValueError("Live scenario context is required")
    start = source_time(request.start, config)
    step = config.optimizer_step_minutes
    if start.minute % step or start.second or start.microsecond:
        raise HTTPException(422, f"Scenario start must align to a {step}-minute boundary")
    if raw_string(start) != raw_string(source_time(live.origin_raw, config)):
        raise HTTPException(422, "Scenario start and live MQTT origin differ")
    path = Path(os.environ.get("SOFIE_ALIGNED_DB", derived_path().with_name("aligned_15min.db")))
    if not path.is_file():
        raise HTTPException(503, "Trained scenario estimates are unavailable; build the aligned dataset")
    slots = []
    outage_share = 0.0
    if request.outage_wallbox_id:
        if request.outage_wallbox_id not in live.wallboxes:
            raise HTTPException(422, "Unknown wallbox in live outage scenario")
        outage_power = live.wallboxes[request.outage_wallbox_id]
        outage_share = min(outage_power / live.observed_ev_kw, 1.0) if live.observed_ev_kw else 0.0
    try:
        with sqlite3.connect(f"file:{path.resolve()}?mode=ro&immutable=1", uri=True) as db:
            db.row_factory = sqlite3.Row
            model_source = db.execute("SELECT value FROM metadata WHERE key='source_sha256'").fetchone()
            if not model_source or model_source[0] != metadata()["source_sha256"]:
                raise HTTPException(409, "Trained scenario estimates use a different SOFIE source")
            for index in range(request.hours * 60 // step):
                slot = start + timedelta(minutes=index * step)
                raw = raw_string(slot)
                row = db.execute("SELECT solar_estimated_kw,ev_estimated_kw FROM aligned_interval WHERE raw_time=?", (raw,)).fetchone()
                if row is None:
                    raise HTTPException(422, f"Trained scenario estimates are unavailable at {raw}")
                measured_origin = index == 0
                solar = live.solar_kw if measured_origin and live.solar_kw is not None else row["solar_estimated_kw"]
                charging = live.observed_ev_kw if measured_origin and live.observed_ev_kw is not None else row["ev_estimated_kw"]
                charging *= 1 - outage_share
                wind = wind_at(raw, config)
                wind_speed = float(wind["wind_speed_mps"]) * request.wind_speed_multiplier
                wind_kw = wind_power_from_speed(wind_speed, config.wind_model) * request.wind_multiplier
                tariff = tariff_at(raw, config)
                tariff["buy_eur_per_kwh"] *= request.buy_price_multiplier
                tariff["sell_eur_per_kwh"] *= request.sell_price_multiplier
                import_limit = config.grid_connection["max_import_kw"] if request.grid_import_limit_kw is None else request.grid_import_limit_kw
                export_limit = config.grid_connection["max_export_kw"] if request.grid_export_limit_kw is None else request.grid_export_limit_kw
                if import_limit == 0:
                    export_limit = 0.0
                slots.append({"raw_time": raw, "site_time": site_time(raw, config),
                              "solar_kw": solar * request.solar_multiplier,
                              "wind_kw": wind_kw, "wind_speed_mps": round(wind_speed, 3),
                              "observed_charging_kw": charging * request.charging_multiplier,
                              "coverage_pct": 100.0, "minimum_reporting_wallboxes": len(live.wallboxes),
                              "solar_status": "measured_live" if measured_origin and live.solar_kw is not None else "physicsnemo_estimate",
                              "ev_status": "measured_live" if measured_origin and live.observed_ev_kw is not None else "physicsnemo_estimate",
                              "grid_import_limit_kw": import_limit, "grid_export_limit_kw": export_limit,
                              **tariff})
    except sqlite3.DatabaseError as error:
        raise HTTPException(503, "Trained scenario estimate store is unavailable") from error
    return slots, live.initial_soc_pct


def _operator_guidance(schedule: list[dict], dt: float, min_soc_pct: float,
                       grid_outage: bool) -> dict:
    unserved = sum(row["unserved_ev_kw"] * dt for row in schedule)
    curtailed = sum(row["curtailed_renewable_kw"] * dt for row in schedule)
    coverage = sum(row["coverage_pct"] for row in schedule) / len(schedule)
    peak_utilization = max(
        (row["grid_import_kw"] / row["grid_import_limit_kw"] * 100
         if row["grid_import_limit_kw"] else 0.0)
        for row in schedule
    )
    reserve_headroom = min(row["ending_soc_pct"] for row in schedule) - min_soc_pct
    factors = []
    if unserved > 0.001:
        factors.append(f"{unserved:.2f} kWh of EV demand is unserved")
    if peak_utilization >= 95:
        factors.append("Grid import reaches its configured limit")
    if reserve_headroom <= 1:
        factors.append("Battery reserve is binding")
    if curtailed > 0.05:
        factors.append(f"{curtailed:.2f} kWh of renewable output is curtailed")
    if coverage < 90:
        factors.append("Input coverage is below 90%")
    risk = "critical" if unserved > 0.001 and grid_outage else "high" if unserved > 0.001 or peak_utilization >= 100 or reserve_headroom <= 0.1 else "medium" if factors else "low"
    recommendations = []
    if unserved > 0.001:
        recommendations.append({"priority": "high", "action": "Add dispatch headroom",
                                "reason": f"Increase grid or battery capability to cover {unserved:.2f} kWh of unserved EV demand."})
    if curtailed > 0.05:
        recommendations.append({"priority": "medium", "action": "Move charging into renewable surplus",
                                "reason": f"Use flexible demand or storage to absorb {curtailed:.2f} kWh otherwise curtailed."})
    if reserve_headroom <= 1:
        recommendations.append({"priority": "medium", "action": "Protect the battery reserve",
                                "reason": "The optimized schedule reaches the selected minimum SoC; reduce discharge or increase capacity."})
    if peak_utilization >= 95 and not grid_outage:
        recommendations.append({"priority": "medium", "action": "Shift the import peak",
                                "reason": "Move flexible charging away from intervals near the grid import ceiling."})
    if not recommendations:
        recommendations.append({"priority": "normal", "action": "Follow the optimized schedule",
                                "reason": "Demand is served without binding reserve, grid, or curtailment risks."})
    score = round(coverage)
    return {
        "confidence": {"score_pct": score,
                       "level": "high" if score >= 95 else "medium" if score >= 85 else "low",
                       "basis": "Measured PV and wallbox coverage in the selected window; not a calibrated forecast probability"},
        "risk": {"level": risk, "factors": factors,
                 "peak_grid_import_utilization_pct": round(peak_utilization, 1),
                 "minimum_reserve_headroom_pct": round(reserve_headroom, 2)},
        "recommendations": recommendations[:3],
    }


def evaluate(request: ScenarioInput) -> dict:
    config = load_site_config()
    slots, initial_soc_pct = _live_inputs(request) if request.live_context else _inputs(request)
    capacity = request.battery_capacity_kwh or config.battery_capacity_kwh
    max_power = request.battery_max_power_kw or config.battery_max_power_kw
    min_soc_pct = config.battery_min_soc_pct if request.battery_min_soc_pct is None else request.battery_min_soc_pct
    efficiency = config.battery_model_efficiency if request.battery_round_trip_efficiency is None else request.battery_round_trip_efficiency
    reserve = capacity * min_soc_pct / 100
    initial_kwh = capacity * initial_soc_pct / 100
    if initial_kwh < reserve:
        raise HTTPException(422, "Measured starting SoC is below the configured advisory reserve")
    eta = efficiency ** 0.5
    dt = config.optimizer_step_minutes / 60
    solved = dispatch.optimize(
        slots,
        capacity_kwh=capacity,
        initial_kwh=initial_kwh,
        max_power_kw=max_power,
        reserve_kwh=reserve,
        one_way_efficiency=eta,
        step_hours=dt,
        unserved_weight=config.optimizer_unserved_weight,
        curtailment_weight=config.optimizer_curtailment_weight,
        throughput_weight=config.optimizer_throughput_weight,
    )
    schedule = solved["schedule"]
    meta = metadata()
    config_hash = hashlib.sha256(json.dumps(config.model_dump(), sort_keys=True).encode()).hexdigest()
    provenance = {"source_sha256": meta["source_sha256"], "source_timezone": config.source_timestamp_timezone,
                  "site_config_sha256": config_hash, "scenario": request.model_dump(), "capacity_kwh": capacity,
                  "max_battery_power_kw": max_power, "min_soc_pct": min_soc_pct,
                  "assumed_round_trip_efficiency": efficiency,
                  "step_minutes": config.optimizer_step_minutes, "coverage_required_pct": config.optimizer_min_coverage_pct,
                  "grid_model": config.grid_connection, "wind_model": config.wind_model, "tariff_model": config.tariff,
                  "optimization": solved["optimization"],
                  "objective_weights": {"unserved_ev_kwh": config.optimizer_unserved_weight,
                                        "curtailed_renewable_kwh": config.optimizer_curtailment_weight,
                                        "battery_throughput_kwh": config.optimizer_throughput_weight},
                  "objective": "Minimize unserved EV energy, renewable curtailment, battery throughput, and net grid energy cost"}
    fingerprint = hashlib.sha256(json.dumps({"provenance": provenance, "slots": slots}, sort_keys=True).encode()).hexdigest()
    imported_kwh = sum(s["grid_import_kw"] * dt for s in schedule)
    exported_kwh = sum(s["grid_export_kw"] * dt for s in schedule)
    cost = sum((s["grid_import_kw"] * s["buy_eur_per_kwh"] - s["grid_export_kw"] * s["sell_eur_per_kwh"]) * dt for s in schedule)
    emissions = sum(s["grid_import_kw"] * s["grid_carbon_kg_per_kwh"] * dt for s in schedule)
    guidance = _operator_guidance(schedule, dt, min_soc_pct, slots[0]["grid_import_limit_kw"] == 0)
    if request.live_context:
        guidance["confidence"]["basis"] = "Live MQTT origin plus trained model horizon; score reflects model-input availability, not forecast probability"
    scope = "Live MQTT origin with trained PV/EV horizon and modeled wind, grid, tariff, and carbon" if request.live_context else "Source-backed simulated PV, battery SoC, and EV telemetry with explicitly modeled wind, grid exchange, tariff, and carbon"
    return {"mode": "hybrid_simulated_what_if", "advisory_only": True,
            "scope": scope, "optimization": solved["optimization"],
            **guidance,
            "initial_soc_pct": initial_soc_pct, "schedule": schedule,
            "totals": {"unserved_ev_kwh": round(sum(s["unserved_ev_kw"] * dt for s in schedule), 3),
                       "curtailed_pv_kwh": round(sum(s["curtailed_renewable_kw"] * dt for s in schedule), 3),
                       "curtailed_renewable_kwh": round(sum(s["curtailed_renewable_kw"] * dt for s in schedule), 3),
                       "battery_discharge_kwh": round(sum(s["battery_discharge_kw"] * dt for s in schedule), 3),
                       "grid_import_kwh": round(imported_kwh, 3), "grid_export_kwh": round(exported_kwh, 3),
                       "net_energy_cost_eur": round(cost, 4), "grid_emissions_kg": round(emissions, 4),
                       "renewable_generation_kwh": round(sum((s["solar_kw"] + s["wind_kw"]) * dt for s in schedule), 3),
                       "baseline_without_dispatch_unserved_ev_kwh": round(sum(max(s["observed_charging_kw"] - s["solar_kw"] - s["wind_kw"], 0) * dt for s in slots), 3)},
            "provenance": provenance, "run_hash": fingerprint}
