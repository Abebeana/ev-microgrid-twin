"""Short-term forecast endpoint."""

from __future__ import annotations

from fastapi import APIRouter

from ...analytics import forecast

router = APIRouter(tags=["forecasts"])


@router.get("/api/forecasts/baseline")
def forecast_baseline(
    at: str | None = None,
    live_origin: bool = False,
    solar_kw: float | None = None,
    ev_kw: float | None = None,
):
    return forecast.baseline(at, live_origin, solar_kw, ev_kw)
