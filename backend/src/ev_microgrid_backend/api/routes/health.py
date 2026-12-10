"""Service health, site inventory, and capability availability."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ...telemetry import replay

router = APIRouter(tags=["health"])


@router.get("/api/health")
def health():
    try:
        site = replay.site()
        return {
            "status": "ok",
            "mode": "simulated_live_twin",
            "source": site["metadata"]["source_filename"],
            "live_connected": site["live_connected"],
            "wallboxes": len(site["wallboxes"]),
        }
    except HTTPException as error:
        raise HTTPException(503, error.detail) from error


@router.get("/api/site")
def get_site():
    return replay.site()


@router.get("/api/availability")
def availability():
    return {
        "baseline": {"available": True, "reason": "Live persistence reference with historical paired error checks"},
        "hybrid_model": {"available": True, "reason": "ERA5 reanalysis-driven turbine curve, scenario grid exchange, tariff, and carbon model"},
        "forecast": {"available": True, "reason": "PhysicsNeMo PV/EV estimates with chronological MAPIE intervals, pvlib clear-sky PV, and persistence"},
        "battery_physics": {"available": True, "reason": "Interactive PyBaMM Thevenin pack studies with configured, unvalidated cell assumptions"},
        "power_flow": {"available": True, "reason": "Live-origin pandapower radial AC studies with modeled impedances and limits"},
        "optimization": {"available": True, "reason": "Pyomo mixed-integer dispatch solved by HiGHS with exclusive battery and grid modes"},
        "weather": {"available": True, "reason": "Pinned hourly ERA5 reanalysis at a nearby grid cell; no on-site weather meter"},
        "tariff": {"available": True, "reason": "Configured scenario tariff, not a physical utility contract"},
        "control": {"available": False, "reason": "No physical control integration or approval process is connected"},
        "live": {"available": False, "reason": "No physical live source is connected; MQTT replay is a labeled simulation"},
    }
