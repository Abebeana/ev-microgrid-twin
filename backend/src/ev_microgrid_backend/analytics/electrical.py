"""Pandapower radial low-voltage study for a live-origin hybrid scenario."""

from __future__ import annotations

import hashlib
import json
import math

from fastapi import HTTPException
from pydantic import BaseModel, Field

from ..settings import load_site_config


class ElectricalWallboxInput(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    power_kw: float | None = Field(default=None, ge=0, le=100)


class PowerFlowInput(BaseModel):
    raw_time: str
    solar_kw: float | None = Field(default=None, ge=0, le=100)
    wind_kw: float = Field(ge=0, le=100)
    battery_power_kw: float = Field(default=0, ge=-200, le=200)
    reported_grid_net_kw: float = Field(ge=-1000, le=1000)
    wallboxes: list[ElectricalWallboxInput] = Field(min_length=1, max_length=100)


def solve(request: PowerFlowInput) -> dict:
    config = load_site_config()
    if config.electrical_model is None or config.grid_connection is None:
        raise HTTPException(503, "The hybrid electrical study is not configured")
    if abs(request.battery_power_kw) > config.battery_max_power_kw:
        raise HTTPException(422, "Battery power exceeds the configured inverter limit")
    import pandapower as pp

    study = config.electrical_model
    voltage = float(config.grid_connection["nominal_voltage_kv"])
    network = pp.create_empty_network(
        name=f"{config.site_id} live-origin study",
        sn_mva=1.0,
        f_hz=float(config.grid_connection["nominal_frequency_hz"]),
    )
    pcc = pp.create_bus(network, vn_kv=voltage, name="PCC · modeled utility")
    bus = pp.create_bus(network, vn_kv=voltage, name="BUS · hybrid AC")
    pp.create_ext_grid(network, pcc, vm_pu=1.0, name="Utility slack · modeled")
    _line(network, pcc, bus, "PCC feeder", study)
    if request.solar_kw is not None and request.solar_kw > 0:
        pp.create_sgen(network, bus, p_mw=request.solar_kw / 1000, q_mvar=0, name="PV · measured")
    if request.wind_kw > 0:
        pp.create_sgen(network, bus, p_mw=request.wind_kw / 1000, q_mvar=0, name="Wind · modeled")
    if request.battery_power_kw > 0:
        pp.create_sgen(network, bus, p_mw=request.battery_power_kw / 1000, q_mvar=0, name="BESS · discharge")
    elif request.battery_power_kw < 0:
        _load(network, bus, -request.battery_power_kw, "BESS · charge", study.load_power_factor)
    unmeasured = []
    for wallbox in request.wallboxes:
        if wallbox.power_kw is None:
            unmeasured.append(wallbox.id)
            continue
        charger_bus = pp.create_bus(network, vn_kv=voltage, name=wallbox.id)
        _line(network, bus, charger_bus, f"{wallbox.id} feeder", study)
        _load(network, charger_bus, wallbox.power_kw, wallbox.id, study.load_power_factor)
    try:
        pp.runpp(network, algorithm="nr", numba=False, init="flat", tolerance_mva=1e-8)
    except Exception as error:
        raise HTTPException(422, f"Power flow could not converge: {error}") from error
    if not bool(network.converged):
        raise HTTPException(422, "Power flow did not converge")

    buses = [
        {
            "id": str(row["name"]),
            "voltage_pu": round(float(network.res_bus.vm_pu.loc[index]), 5),
            "voltage_v": round(float(network.res_bus.vm_pu.loc[index]) * voltage * 1000, 2),
            "angle_deg": round(float(network.res_bus.va_degree.loc[index]), 4),
        }
        for index, row in network.bus.iterrows()
    ]
    feeders = [
        {
            "id": str(row["name"]),
            "loading_pct": round(float(network.res_line.loading_percent.loc[index]), 3),
            "current_a": round(float(network.res_line.i_ka.loc[index]) * 1000, 3),
            "from_power_kw": round(float(network.res_line.p_from_mw.loc[index]) * 1000, 4),
            "losses_kw": round(float(network.res_line.pl_mw.loc[index]) * 1000, 5),
        }
        for index, row in network.line.iterrows()
    ]
    solved_net_kw = float(network.res_ext_grid.p_mw.iloc[0]) * 1000
    minimum_voltage = min(row["voltage_pu"] for row in buses)
    maximum_loading = max((row["loading_pct"] for row in feeders), default=0.0)
    warnings = []
    if request.solar_kw is None:
        warnings.append("PV power is unknown and excluded from generation")
    if unmeasured:
        warnings.append(f"{len(unmeasured)} wallboxes have unknown power and are excluded from loads")
    if minimum_voltage < 0.94:
        warnings.append("At least one modeled bus is below 0.94 p.u. voltage")
    if maximum_loading > 100:
        warnings.append("At least one modeled feeder exceeds its configured current rating")
    if abs(solved_net_kw - request.reported_grid_net_kw) > 0.5 and not unmeasured:
        warnings.append("Solved exchange differs from the live residual by more than 0.5 kW")
    result = {
        "model": "pandapower Newton-Raphson balanced AC power flow",
        "advisory_only": True,
        "raw_time": request.raw_time,
        "converged": True,
        "solved_grid_net_kw": round(solved_net_kw, 4),
        "reported_grid_net_kw": request.reported_grid_net_kw,
        "reactive_power_kvar": round(float(network.res_ext_grid.q_mvar.iloc[0]) * 1000, 4),
        "losses_kw": round(sum(row["losses_kw"] for row in feeders), 5),
        "minimum_voltage_pu": minimum_voltage,
        "maximum_feeder_loading_pct": maximum_loading,
        "buses": buses,
        "feeders": feeders,
        "unmeasured_wallboxes": unmeasured,
        "warnings": warnings,
        "assumptions": {
            **study.model_dump(),
            "nominal_voltage_kv": voltage,
            "battery_power_sign": "Positive discharge and negative charge on the hypothetical AC bus",
            "scope": "Measured PV/wallboxes plus modeled wind, utility slack, battery dispatch, impedances, and ratings; not a surveyed network",
        },
    }
    result["study_hash"] = hashlib.sha256(
        json.dumps({"request": request.model_dump(), "config": study.model_dump(),
                    "grid": config.grid_connection, "battery_limit_kw": config.battery_max_power_kw}, sort_keys=True).encode()
    ).hexdigest()
    return result


def _line(network, source, target, name, study) -> None:
    import pandapower as pp

    pp.create_line_from_parameters(
        network,
        source,
        target,
        study.feeder_length_km,
        study.feeder_resistance_ohm_per_km,
        study.feeder_reactance_ohm_per_km,
        0,
        study.feeder_max_current_ka,
        name=name,
    )


def _load(network, bus, power_kw, name, power_factor) -> None:
    import pandapower as pp

    reactive_kvar = power_kw * math.sqrt(1 / power_factor**2 - 1)
    pp.create_load(
        network, bus, p_mw=power_kw / 1000, q_mvar=reactive_kvar / 1000, name=name
    )
