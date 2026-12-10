"""Structured, read-only tools that ground answers in current application evidence."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from .. import operations
from ..analytics import forecast, policy
from ..telemetry import demo_stream, replay


@dataclass
class ToolContext:
    path: str
    scenarios: dict[str, dict] = field(default_factory=dict)


TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_live_state",
            "description": "Get the latest simulated MQTT frame, including current solar, wind, battery, grid, and EV values.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_power_trend",
            "description": "Get measured and modeled power/SoC points from the rolling live window.",
            "parameters": {
                "type": "object",
                "properties": {"hours": {"type": "integer", "enum": [6, 24, 72]}},
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_forecast_horizon",
            "description": "Get 15-60 minute PV/EV estimates, persistence references, modeled wind, and historical error checks.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_graph_structure",
            "description": "Explain the live knowledge graph using asset nodes, relation counts, and retained-sample counts.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "compare_scenarios",
            "description": "Compare the Baseline and What-if results currently displayed by the user, including cost and operational deltas.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_policy_evaluation",
            "description": "Get the hash-verified held-out Q-learning evaluation, baseline comparisons, and daily outcomes.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_recent_alarms",
            "description": "Get recent live-window alarm events and local acknowledgement state.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_signal_provenance",
            "description": "State which signals are measured on site, estimated, or modeled. Use this to explain wind, grid, solar, battery, and EV before quoting a number.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_data_quality",
            "description": "Get coverage counts and validation checks. This does not by itself say whether wind or grid power was measured.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
]


def _latest() -> tuple[dict, dict]:
    status = demo_stream.stream.status()
    return status, status.get("latest") or {}


def _live_state() -> dict:
    status, latest = _latest()
    return {
        "source": "simulated_historical_mqtt",
        "stream": {key: status.get(key) for key in ("accepted", "rejected", "fresh", "broker_connected")},
        "latest": latest,
        "changes": status.get("changes"),
    }


def _power_trend(hours: int) -> dict:
    status, latest = _latest()
    history = status.get("history", [])
    if latest and history:
        end = datetime.fromisoformat(latest["raw_time"])
        cutoff = end - timedelta(hours=hours)
        history = [row for row in history if datetime.fromisoformat(row["raw_time"]) >= cutoff]
    if len(history) > 96:
        indexes = {round(index * (len(history) - 1) / 95) for index in range(96)}
        history = [row for index, row in enumerate(history) if index in indexes]
    keys = ("raw_time", "site_time", "solar_kw", "observed_charging_kw", "wind_kw",
            "battery_soc_pct", "grid_import_kw", "grid_export_kw")
    return {
        "hours": hours,
        "points": [{key: row.get(key) for key in keys} for row in history],
        "note": "Solar, EV, and SoC are measured when present; wind and grid are modeled. Null means unknown.",
    }


def _forecast_horizon() -> dict:
    _, latest = _latest()
    if not latest:
        return {"available": False, "reason": "No live MQTT origin is available"}
    result = forecast.baseline(
        f"raw:{latest['raw_time'].replace(' ', 'T')}",
        live_origin=True,
        live_solar_kw=latest.get("solar_kw"),
        live_ev_kw=latest.get("observed_charging_kw"),
    )
    return result


def _graph_structure() -> dict:
    graph = demo_stream.stream.graph_status()
    nodes = graph.get("nodes", [])
    edges = graph.get("edges", [])
    return {
        "mode": graph.get("mode"),
        "node_counts": dict(Counter(node.get("kind") for node in nodes)),
        "relation_counts": dict(Counter(edge.get("relation") for edge in edges)),
        "assets": [node for node in nodes if node.get("kind") not in {"telemetry_sample", "alert"}],
        "relations": edges,
        "note": "Telemetry samples and alerts are summarized by count; asset and charger nodes are returned explicitly.",
    }


def _difference(a: Any, b: Any) -> float | None:
    if not isinstance(a, (int, float)) or not isinstance(b, (int, float)):
        return None
    return round(b - a, 6)


def _compare_scenarios(context: ToolContext) -> dict:
    a, b = context.scenarios.get("A"), context.scenarios.get("B")
    if not a or not b:
        return {"available": False, "reason": "Both Baseline and What-if must be present on the current page"}
    keys = (
        "grid_import_kwh", "grid_export_kwh", "battery_discharge_kwh",
        "curtailed_renewable_kwh", "unserved_ev_kwh", "net_energy_cost_eur", "grid_emissions_kg",
    )
    a_totals, b_totals = a.get("totals", {}), b.get("totals", {})
    a_schedule, b_schedule = a.get("schedule", []), b.get("schedule", [])
    same_window = (
        a.get("provenance", {}).get("source_sha256") == b.get("provenance", {}).get("source_sha256")
        and len(a_schedule) == len(b_schedule)
        and all(row.get("raw_time") == b_schedule[index].get("raw_time") for index, row in enumerate(a_schedule))
    )
    return {
        "available": True,
        "same_window": same_window,
        "baseline": {"run_hash": a.get("run_hash"), "totals": a_totals, "risk": a.get("risk"), "confidence": a.get("confidence")},
        "what_if": {"run_hash": b.get("run_hash"), "totals": b_totals, "risk": b.get("risk"), "confidence": b.get("confidence")},
        "what_if_minus_baseline": {key: _difference(a_totals.get(key), b_totals.get(key)) for key in keys},
        "note": "Lower cost is not sufficient evidence of a better run; consider unserved EV, curtailment, risk, and emissions together.",
    }


def _policy_evaluation() -> dict:
    report = policy.rl_experiment()
    return {key: report[key] for key in ("mode", "advisory_only", "source", "experiment", "totals", "daily")}


def _signal_provenance() -> dict:
    _, latest = _latest()
    return {
        "solar_kw": "Measured SOFIE PV feed-in when a sample exists. Missing coverage is unknown, not zero.",
        "ev_kw": "Measured wallbox demand when wallboxes report. Missing reports are unknown, not zero.",
        "battery_soc_pct": "Measured state of charge.",
        "battery_dc_power": "Measured DC power. It is not inserted into the AC energy balance.",
        "wind_kw": "Modeled only. Pinned ERA5 reanalysis drives a hypothetical turbine. There is no on-site wind measurement.",
        "wind_provenance": latest.get("wind_provenance"),
        "grid": "Modeled residual import and export. SOFIE records an island grid, not a utility meter.",
        "forecasts": "PV and EV horizons are PhysicsNeMo estimates. The wind horizon stays modeled.",
        "mqtt": "Simulated replay of historical SOFIE frames, not a physical live connection.",
    }


def _recent_alarms() -> dict:
    status = demo_stream.stream.status()
    acknowledgements = operations.acknowledgements([alarm["id"] for alarm in status.get("alarms", [])])
    return {"alarms": [
        {**alarm, "acknowledgement": acknowledgements.get(alarm["id"])}
        for alarm in status.get("alarms", [])[:20]
    ]}


def execute_tool(name: str, arguments: dict, context: ToolContext) -> dict:
    if name == "get_live_state":
        return _live_state()
    if name == "get_power_trend":
        return _power_trend(arguments.get("hours", 6))
    if name == "get_forecast_horizon":
        return _forecast_horizon()
    if name == "get_graph_structure":
        return _graph_structure()
    if name == "compare_scenarios":
        return _compare_scenarios(context)
    if name == "get_policy_evaluation":
        return _policy_evaluation()
    if name == "get_recent_alarms":
        return _recent_alarms()
    if name == "get_signal_provenance":
        return _signal_provenance()
    if name == "get_data_quality":
        return replay.quality()
    raise ValueError(f"Unknown assistant tool: {name}")
