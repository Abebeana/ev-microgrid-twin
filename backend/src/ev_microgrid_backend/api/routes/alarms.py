"""Alarm history and local operator acknowledgement."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ... import operations
from ...telemetry import demo_stream, replay

router = APIRouter(tags=["alarms"])


@router.get("/api/alarms")
def get_alarms(at: str | None = None):
    alarms = replay.alarms(at)
    acknowledgements = operations.acknowledgements([alarm["id"] for alarm in alarms])
    return [{**alarm, "acknowledgement": acknowledgements.get(alarm["id"])} for alarm in alarms]


class AcknowledgementRequest(BaseModel):
    alarm_id: str
    note: str = Field(min_length=1, max_length=500)
    at: str


@router.post("/api/alarms/acknowledge")
def acknowledge(request: AcknowledgementRequest):
    live_ids = {alarm["id"] for alarm in demo_stream.stream.status()["alarms"]}
    historical_ids = {alarm["id"] for alarm in replay.alarms(request.at)}
    if request.alarm_id not in live_ids and request.alarm_id not in historical_ids:
        raise HTTPException(404, "Alarm is not present in the live event window")
    return operations.acknowledge(request.alarm_id, request.note, operations.LOCAL_ACTOR)
