"""Live MQTT twin state and its Neo4j-backed knowledge graph."""

from __future__ import annotations

from fastapi import APIRouter

from ... import operations
from ...telemetry import demo_stream

router = APIRouter(tags=["streaming"])


def _live_twin_status():
    status = demo_stream.stream.status()
    acknowledgements = operations.acknowledgements([alarm["id"] for alarm in status["alarms"]])
    status["alarms"] = [
        {**alarm, "acknowledgement": acknowledgements.get(alarm["id"])}
        for alarm in status["alarms"]
    ]
    return status


@router.get("/api/twin/live")
def live_twin_status():
    return _live_twin_status()


@router.get("/api/demo-stream")
def demo_stream_status():
    return _live_twin_status()


@router.get("/api/demo-stream/graph")
def demo_stream_graph():
    return demo_stream.stream.graph_status()
