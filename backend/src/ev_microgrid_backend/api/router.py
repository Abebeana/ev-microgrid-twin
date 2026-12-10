"""Register feature routers at one explicit HTTP boundary."""

from __future__ import annotations

from fastapi import APIRouter

from .routes import (
    alarms,
    assistant,
    battery,
    charging,
    electrical,
    forecasts,
    health,
    reinforcement_learning,
    scenarios,
    streaming,
    telemetry,
    topology,
)

router = APIRouter()

for feature in (
    health,
    assistant,
    telemetry,
    battery,
    charging,
    electrical,
    alarms,
    topology,
    forecasts,
    reinforcement_learning,
    streaming,
    scenarios,
):
    router.include_router(feature.router)
