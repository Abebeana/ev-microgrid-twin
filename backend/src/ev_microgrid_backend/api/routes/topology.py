"""Historical asset-graph projection."""

from __future__ import annotations

from fastapi import APIRouter

from ...settings import load_site_config
from ...telemetry import replay

router = APIRouter(tags=["topology"])


@router.get("/api/graph")
def get_graph(at: str | None = None):
    current = replay.snapshot(at)
    assets = load_site_config().assets
    counts = {kind: sum(asset.kind == kind for asset in assets) for kind in ("solar", "wind", "battery", "grid")}
    bus = next(asset for asset in assets if asset.kind == "bus")
    nodes = [{
        "id": f"asset:{asset.id}",
        "kind": asset.kind,
        "name": asset.name,
        "value": current["solar_kw"] if asset.kind == "solar" and counts["solar"] == 1
        else current["wind_kw"] if asset.kind == "wind" and counts["wind"] == 1
        else current["battery_soc_pct"] if asset.kind == "battery" and counts["battery"] == 1
        else current["grid_net_kw"] if asset.kind == "grid" and counts["grid"] == 1
        else None,
        "wallbox_id": None,
    } for asset in assets]
    nodes.extend({
        "id": f"wallbox:{box['id']}",
        "kind": "charger",
        "name": box["id"],
        "value": box["power_kw"],
        "wallbox_id": box["id"],
    } for box in current["wallboxes"])
    edges = [
        {"source": f"asset:{asset.id}", "target": f"asset:{asset.connected_to}"}
        for asset in assets if asset.connected_to
    ]
    edges.extend(
        {"source": f"asset:{bus.id}", "target": f"wallbox:{box['id']}"}
        for box in current["wallboxes"]
    )
    note = "Measured SOFIE solar, battery, and EV history with explicitly modeled wind and utility-grid expansion"
    if counts["solar"] > 1 or counts["battery"] > 1:
        note += ". Site-level PV and battery measurements cannot be attributed to individual units"
    return {"nodes": nodes, "edges": edges, "note": note}
