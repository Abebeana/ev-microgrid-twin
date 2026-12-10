"""EV charging history and wallbox trends."""

from __future__ import annotations

from fastapi import APIRouter

from ...telemetry import replay

router = APIRouter(tags=["charging"])


@router.get("/api/sessions")
def get_sessions(at: str | None = None, wallbox_id: str | None = None, limit: int = 50):
    return replay.sessions(at, wallbox_id, limit)


@router.get("/api/chargers/{wallbox_id}/trend")
def get_charger_trend(wallbox_id: str, at: str | None = None, hours: int = 24):
    return replay.charger_trend(wallbox_id, at, hours)
