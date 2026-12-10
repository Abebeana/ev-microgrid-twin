"""Live-origin electrical power-flow studies."""

from __future__ import annotations

from fastapi import APIRouter

from ...analytics.electrical import PowerFlowInput, solve

router = APIRouter(tags=["electrical"])


@router.post("/api/electrical/power-flow")
def electrical_power_flow(request: PowerFlowInput):
    return solve(request)
