"""Grounded assistant tools and streamed tool-calling behavior."""

import asyncio
import json

from ev_microgrid_backend.assistant import agent
from ev_microgrid_backend.assistant.contracts import AssistantRequest
from ev_microgrid_backend.assistant.tools import ToolContext, execute_tool


def scenario(cost: float, raw_time: str = "2026-06-01 12:00") -> dict:
    return {
        "run_hash": f"run-{cost}",
        "totals": {
            "net_energy_cost_eur": cost,
            "unserved_ev_kwh": 0,
            "grid_import_kwh": 4,
            "grid_export_kwh": 1,
            "battery_discharge_kwh": 2,
            "curtailed_renewable_kwh": 0,
            "grid_emissions_kg": 1.2,
        },
        "risk": {"level": "low"},
        "confidence": {"score_pct": 100},
        "provenance": {"source_sha256": "source"},
        "schedule": [{"raw_time": raw_time}],
    }


def test_scenario_tool_uses_the_displayed_runs_and_preserves_deltas():
    result = execute_tool("compare_scenarios", {}, ToolContext("/compare", {"A": scenario(3), "B": scenario(1.5)}))
    assert result["available"] is True
    assert result["same_window"] is True
    assert result["what_if_minus_baseline"]["net_energy_cost_eur"] == -1.5
    assert result["baseline"]["risk"]["level"] == "low"
    missing = execute_tool("compare_scenarios", {}, ToolContext("/compare"))
    assert missing["available"] is False


def test_agent_streams_tool_status_evidence_and_markdown_tokens(monkeypatch):
    responses = [
        [{"choices": [{"delta": {"tool_calls": [{
            "index": 0,
            "id": "call-1",
            "function": {"name": "compare_scenarios", "arguments": "{}"},
        }]}}]}],
        [{"choices": [{"delta": {"content": "**What-if**"}}]},
         {"choices": [{"delta": {"content": " costs less."}}]}],
    ]
    calls = []
    choices = []

    async def fake_stream(messages, tools, tool_choice="auto"):
        response = responses[len(calls)]
        choices.append(tool_choice)
        calls.append(messages)
        for chunk in response:
            yield chunk

    monkeypatch.setattr(agent, "stream_chat", fake_stream)
    monkeypatch.setattr(agent, "execute_tool", lambda name, arguments, context: {"cost_delta": -1.5})

    async def collect():
        return [event async for event in agent._generate(AssistantRequest(question="Which run costs less?", path="/compare"))]

    events = asyncio.run(collect())
    assert any("event: tool" in event for event in events)
    assert any('"text": "**What-if**"' in event for event in events)
    assert any('"text": " costs less."' in event for event in events)
    assert events[-1] == "event: done\ndata: {}\n\n"
    assert choices == ["required", "auto"]
    tool_message = calls[1][-1]
    assert tool_message["role"] == "tool"
    assert json.loads(tool_message["content"]) == {"cost_delta": -1.5}


def test_signal_provenance_states_that_wind_is_modeled():
    result = execute_tool("get_signal_provenance", {}, ToolContext("/wind"))
    assert "no on-site wind measurement" in result["wind_kw"]
    assert "not a utility meter" in result["grid"]


def test_unknown_tools_return_an_error_to_the_model():
    try:
        execute_tool("invent_a_value", {}, ToolContext("/"))
    except ValueError as error:
        assert "Unknown assistant tool" in str(error)
    else:
        raise AssertionError("Unknown tools must not execute")
