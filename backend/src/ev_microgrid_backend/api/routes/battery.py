"""Interactive battery physics simulations."""

from __future__ import annotations

from fastapi import APIRouter

from ...analytics.battery import BatterySimulationInput, simulate

router = APIRouter(tags=["battery"])


@router.post("/api/battery/simulate")
def simulate_battery(request: BatterySimulationInput):
    return simulate(request)
