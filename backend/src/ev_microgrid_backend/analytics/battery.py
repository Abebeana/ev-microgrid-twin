"""PyBaMM Thevenin simulation for the hypothetical AC-connected battery pack."""

from __future__ import annotations

import hashlib
import json

import numpy as np
from fastapi import HTTPException
from pydantic import BaseModel, Field

from ..settings import load_site_config


class BatterySimulationInput(BaseModel):
    initial_soc_pct: float = Field(ge=0, le=100)
    power_kw: float = Field(ge=-200, le=200)
    minutes: int = Field(default=15, ge=1, le=60)
    ambient_c: float | None = Field(default=None, ge=-50, le=100)
    capacity_kwh: float | None = Field(default=None, gt=0, le=500)


def simulate(request: BatterySimulationInput) -> dict:
    config = load_site_config()
    if config.battery_physics is None:
        raise HTTPException(503, "Battery physics is not configured")
    if abs(request.power_kw) > config.battery_max_power_kw:
        raise HTTPException(422, f"Power exceeds the configured {config.battery_max_power_kw:g} kW inverter limit")
    import pybamm

    physics = config.battery_physics
    capacity = request.capacity_kwh or config.battery_capacity_kwh
    model = pybamm.equivalent_circuit.Thevenin()
    parameters = model.default_parameter_values
    initial_soc = min(max(request.initial_soc_pct / 100, 0.02), 0.98)
    parameters["Initial SoC"] = initial_soc
    if request.ambient_c is not None:
        if "Ambient temperature [K]" in parameters:
            parameters["Ambient temperature [K]"] = request.ambient_c + 273.15
        if "Initial temperature [K]" in parameters:
            parameters["Initial temperature [K]"] = request.ambient_c + 273.15
    capacity_ah = float(parameters["Cell capacity [A.h]"])
    cell_kwh = capacity_ah * physics.nominal_cell_voltage_v / 1000
    series = max(1, round(physics.nominal_pack_voltage_v / physics.nominal_cell_voltage_v))
    parallel = max(1, round(capacity / (series * cell_kwh)))
    cell_current = abs(request.power_kw) * 1000 / (series * physics.nominal_cell_voltage_v * parallel)
    maximum_current = physics.max_cell_c_rate * capacity_ah
    if cell_current > maximum_current:
        raise HTTPException(
            422,
            f"The scaled pack needs {cell_current:.2f} A per cell, above the configured "
            f"{maximum_current:.2f} A study limit",
        )
    direction = "idle" if cell_current < 0.05 else "discharge" if request.power_kw > 0 else "charge"
    instruction = (
        f"Rest for {request.minutes} minutes" if direction == "idle"
        else f"{'Discharge' if direction == 'discharge' else 'Charge'} at {cell_current:.3f} A "
             f"for {request.minutes} minutes"
    )
    try:
        solution = pybamm.Simulation(
            model,
            parameter_values=parameters,
            experiment=pybamm.Experiment([instruction]),
        ).solve()
    except (ValueError, pybamm.SolverError) as error:
        raise HTTPException(422, f"Battery simulation could not solve: {error}") from error

    times = np.asarray(solution.t, dtype=float)
    indices = np.unique(np.linspace(0, len(times) - 1, min(len(times), 121), dtype=int))
    voltage = np.asarray(solution["Voltage [V]"].entries, dtype=float)
    soc = np.asarray(solution["SoC"].entries, dtype=float)
    temperature = np.asarray(solution["Cell temperature [degC]"].entries, dtype=float)
    current = np.asarray(solution["Current [A]"].entries, dtype=float)
    modeled_pack_kwh = series * parallel * cell_kwh
    points = [
        {
            "time_seconds": round(float(times[index]), 3),
            "pack_voltage_v": round(float(voltage[index] * series), 3),
            "soc_pct": round(float(soc[index] * 100), 4),
            "cell_temperature_c": round(float(temperature[index]), 4),
            "cell_current_a": round(float(current[index]), 4),
        }
        for index in indices
    ]
    result = {
        "model": "PyBaMM Thevenin equivalent circuit",
        "model_version": pybamm.__version__,
        "advisory_only": True,
        "direction": direction,
        "requested_power_kw": request.power_kw,
        "minutes": request.minutes,
        "starting_soc_pct": request.initial_soc_pct,
        "model_initial_soc_pct": round(initial_soc * 100, 4),
        "ending_soc_pct": points[-1]["soc_pct"],
        "ending_pack_voltage_v": points[-1]["pack_voltage_v"],
        "minimum_pack_voltage_v": round(float(np.min(voltage) * series), 3),
        "maximum_cell_temperature_c": round(float(np.max(temperature)), 3),
        "cell_current_a": round(cell_current, 4),
        "cell_capacity_ah": capacity_ah,
        "series_cells": series,
        "parallel_cells": parallel,
        "requested_pack_kwh": capacity,
        "modeled_pack_kwh": round(modeled_pack_kwh, 3),
        "points": points,
        "assumptions": {
            "pack": f"{series}s{parallel}p scaled default {capacity_ah:g} Ah Thevenin cells",
            "power_sign": "Positive AC power discharges; negative charges; measured SOFIE DC battery power is not an input",
            "ambient_temperature": "Latest MQTT battery temperature is used only as an initial/ambient study input when available",
            "validation": physics.provenance,
        },
    }
    fingerprint = {"request": request.model_dump(), "model": model.name, "version": pybamm.__version__,
                   "physics": physics.model_dump(), "series": series, "parallel": parallel, "ending": points[-1]}
    result["simulation_hash"] = hashlib.sha256(json.dumps(fingerprint, sort_keys=True).encode()).hexdigest()
    return result
