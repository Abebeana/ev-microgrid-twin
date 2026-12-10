"""Historical telemetry replay endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from ...telemetry import replay

router = APIRouter(tags=["telemetry"])


@router.get("/api/replay")
def get_replay(at: str | None = None):
    return replay.snapshot(at)


@router.get("/api/trend")
def get_trend(at: str | None = None, hours: int = 24):
    return replay.trend(at, hours)
