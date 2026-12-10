"""The simulated MQTT boundary accepts known, ordered, finite telemetry only."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from ev_microgrid_backend.telemetry.demo_stream import DemoStream


def frame(sequence: int = 1) -> dict:
    return {"source": "sofie-historical-demo", "sequence": sequence,
            "run_id": "4d718cc3-2c10-4d97-ab71-014191344fd9",
            "recorded_at": "2026-06-29T13:45:00", "emitted_at": datetime.now(timezone.utc).isoformat(),
            "solar_kw": 5.0, "battery_soc_pct": 20.0, "battery_temp_c": 36.0,
            "wind_kw": 8.0, "wind_speed_mps": 7.0, "grid_import_kw": 0.0, "grid_export_kw": 7.0,
            "buy_eur_per_kwh": 0.27, "grid_carbon_kg_per_kwh": 0.28,
            "wallboxes": [{"id": "WB1", "power_kw": 6.0, "status": "Faulted", "status_stale": False},
                          {"id": "WB2", "power_kw": None, "status": "Available", "status_stale": False}]}


def test_stream_validation_and_derived_state(monkeypatch):
    monkeypatch.setenv("SOFIE_SITE_CONFIG", str(Path(__file__).resolve().parents[2] / "config/site.json"))
    stream = DemoStream(hydrate_initial=False)
    known = {"WB1", "WB2"}
    assert stream.ingest(json.dumps(frame()).encode(), known)
    result = stream.status()
    assert result["accepted"] == 1
    assert result["latest"]["observed_ev_kw"] == 6.0
    assert result["latest"]["reporting_wallboxes"] == 1
    assert result["latest"]["pv_minus_observed_ev_kw"] == -1.0
    assert len(result["latest"]["alerts"]) == 3
    graph = stream.graph_status()
    assert {node["kind"] for node in graph["nodes"]} >= {"site", "solar", "wind", "grid", "battery", "bus", "charger", "telemetry_sample", "alert"}
    assert result["latest"]["wind_kw"] == 8.0
    assert result["history"][0]["grid_export_kw"] == 7.0
    assert any(edge["relation"] == "CONNECTED_TO" for edge in graph["edges"])
    assert not stream.ingest(json.dumps(frame()).encode(), known)  # duplicate sequence
    bad = frame(2)
    bad["solar_kw"] = float("nan")
    assert not stream.ingest(json.dumps(bad).encode(), known)
    bad = frame(2)
    bad["wallboxes"][1]["id"] = "UNLISTED"
    assert not stream.ingest(json.dumps(bad).encode(), known)
    assert stream.status()["rejected"] == 3
    assert stream.status()["accepted"] == 1
    restarted = frame(0)
    restarted["run_id"] = "740418fa-ed72-4d88-8101-dd847dd86a85"
    assert stream.ingest(json.dumps(restarted).encode(), known)
    assert len(stream.status()["history"]) == 1  # same-timestamp restart replaces, rather than duplicates, the live point
    assert stream.status()["latest"]["run_id"] == restarted["run_id"]
    older = frame(2)
    older["run_id"] = restarted["run_id"]
    older["recorded_at"] = "2026-06-29T13:30:00"
    assert stream.ingest(json.dumps(older).encode(), known)
    assert [point["raw_time"] for point in stream.status()["history"]] == ["2026-06-29 13:45", "2026-06-29 13:30"]
    replacement = frame(3)
    replacement["run_id"] = restarted["run_id"]
    assert stream.ingest(json.dumps(replacement).encode(), known)
    assert [point["raw_time"] for point in stream.status()["history"]] == ["2026-06-29 13:45", "2026-06-29 13:30", "2026-06-29 13:45"]
    assert stream.status()["latest"]["sequence"] == 3
    outside = frame(1)
    outside["run_id"] = restarted["run_id"]
    assert not stream.ingest(json.dumps(outside).encode(), known, ("2026-06-30 00:00", "2026-07-01 00:00"))


def test_site_totals_are_not_copied_to_multiple_assets(monkeypatch, tmp_path):
    config = json.loads((Path(__file__).resolve().parents[2] / "config/site.json").read_text())
    config["assets"].extend([
        {"id": "PV2", "name": "Second PV", "kind": "solar", "connected_to": "BUS"},
        {"id": "BESS2", "name": "Second battery", "kind": "battery", "connected_to": "BUS"},
    ])
    config_path = tmp_path / "site.json"
    config_path.write_text(json.dumps(config))
    monkeypatch.setenv("SOFIE_SITE_CONFIG", str(config_path))
    stream = DemoStream()
    assert stream.ingest(json.dumps(frame()).encode(), {"WB1", "WB2"})
    nodes = {node["id"]: node for node in stream.graph_status()["nodes"]}
    for asset_id in ("PV", "PV2", "BESS", "BESS2"):
        assert nodes[f"asset:{asset_id}"]["value"] is None


def test_neo4j_write_is_required_before_accepting_a_frame(monkeypatch):
    monkeypatch.setenv("SOFIE_SITE_CONFIG", str(Path(__file__).resolve().parents[2] / "config/site.json"))

    class Store:
        graph = None
        fail = True

        def replace(self, graph):
            if self.fail:
                raise RuntimeError("database unavailable")
            self.graph = graph

        def status(self):
            return {"store": "Neo4j", "nodes": [dict(id=id, **data) for id, data in self.graph.nodes(data=True)],
                    "edges": []}

    store = Store()
    stream = DemoStream(hydrate_initial=False, graph_store=store)
    payload = json.dumps(frame()).encode()
    assert not stream.ingest(payload, {"WB1", "WB2"})
    assert stream.status()["latest"] is None
    assert stream.status()["graph_write_failures"] == 1
    store.fail = False
    assert stream.ingest(payload, {"WB1", "WB2"})
    assert stream.graph_status()["store"] == "Neo4j"
    assert stream.status()["accepted"] == 1
