"""Critical data, time, advisory, and operator workflows on a small source fixture."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta

import pytest
from ev_microgrid_backend import operations
from ev_microgrid_backend.analytics import analysis, forecast, hybrid, policy
from ev_microgrid_backend.api.routes.alarms import AcknowledgementRequest, acknowledge
from ev_microgrid_backend.api.routes.reinforcement_learning import rl_experiment
from ev_microgrid_backend.api.routes.scenarios import SaveScenarioRequest, save_scenario
from ev_microgrid_backend.api.routes.topology import get_graph
from ev_microgrid_backend.settings import load_site_config
from ev_microgrid_backend.telemetry import replay
from ev_microgrid_backend.telemetry.demo_publisher import make_frame, next_source_time
from ev_microgrid_backend.telemetry.demo_stream import DemoStream
from ev_microgrid_backend.telemetry.pipeline import build


@pytest.fixture
def fixture_site(tmp_path, monkeypatch):
    source = tmp_path / "raw.json"
    derived = tmp_path / "replay.db"
    config = json.loads((__import__("pathlib").Path(__file__).resolve().parents[2] / "config/site.json").read_text())
    config["default_replay_at"] = "2025-10-26T00:30:00+00:00"
    config_path = tmp_path / "site.json"
    config_path.write_text(json.dumps(config))
    monkeypatch.setenv("SOFIE_SITE_CONFIG", str(config_path))
    monkeypatch.setenv("SOFIE_RAW_JSON", str(source))
    monkeypatch.setenv("SOFIE_DERIVED_DB", str(derived))
    monkeypatch.setenv("TWIN_OPERATIONS_DB", str(tmp_path / "operations.db"))
    monkeypatch.setattr(hybrid, "weather_at", lambda raw_time, site: {
        "wind_speed_mps": 7.2,
        "wind_provenance": "fixture_weather_100m",
        "weather_provenance": "fixture_weather",
        "source_hour_utc": raw_time[:13].replace(" ", "T") + ":00:00+00:00",
        "weather_source_sha256": "fixture-weather-hash",
    })
    tables = {
        "logging": (["timestamp", "p_actual", "bat_soc", "bat_temp", "P_sum",
                     "SBHS_1_bat_P", "SBHS_2_bat_P"], []),
        "scn_values": (["timestamp", "SCN_L1", "SCN_L2", "SCN_L3"], []),
        "charge_box": (["charge_box_id", "charge_point_vendor", "charge_point_model", "fw_version"], []),
        "connector": (["connector_pk", "charge_box_id", "connector_id"], []),
        "transaction_start": (["transaction_pk", "connector_pk", "start_timestamp", "start_value"], []),
        "transaction_stop": (["transaction_pk", "stop_timestamp", "stop_value", "stop_reason"], []),
        "connector_meter_value": (["connector_pk", "value_timestamp", "value", "measurand", "unit"], []),
        "connector_status": (["connector_pk", "status_timestamp", "status", "error_code"], []),
    }
    for index in range(3):
        tables["charge_box"][1].append([f"WB{index+1}", "Alfen", "Test", "1"])
        tables["connector"][1].append([index + 1, f"WB{index+1}", 1])
        tables["connector_status"][1].append([index + 1, "2025-10-26 00:30:00", "Faulted" if index == 1 else "Charging", "UnderVoltage" if index == 1 else "NoError"])
    start = datetime(2025, 10, 26, 0, 30)
    for index in range(60):
        stamp = (start + timedelta(minutes=index)).strftime("%Y-%m-%d %H:%M:%S")
        battery_1 = "None" if index == 2 else "NaN" if index == 3 else 2000 if index == 1 else 1000
        battery_2 = 19000 if index == 2 else "None" if index == 3 else -1000 if index == 1 else -2000
        tables["logging"][1].append([stamp, "None" if index == 0 else 5000, 80, 250, 10,
                                      battery_1, battery_2])
        for box in range(3):
            tables["connector_meter_value"][1].append([box + 1, stamp, "6000", "Power.Active.Import", "W"])
    tables["transaction_start"][1].append([1, 1, "2025-10-26 00:30:00", "100000"])
    tables["transaction_stop"][1].append([1, "2025-10-26 01:10:00", "104000", "Local"])
    tables["transaction_stop"][1].append([2, "2025-10-26 01:15:00", "105000", "Local"])
    source.write_text(json.dumps({name: {"index": list(range(len(rows))), "columns": columns, "data": rows}
                                  for name, (columns, rows) in tables.items()}, indent=2))
    before = hashlib.sha256(source.read_bytes()).hexdigest()
    from ev_microgrid_backend import settings
    monkeypatch.setattr(settings, "DEFAULT_RAW", source)
    monkeypatch.setitem(settings.SOURCE_CONTRACT, "sha256", before)
    report = build(source, derived)
    assert hashlib.sha256(source.read_bytes()).hexdigest() == before
    assert report["wallbox_count"] == 3
    assert report["quality"]["unmatched_stop_ids"] == 1
    assert report["quality"]["missing_solar_samples"] == 1
    assert report["quality"]["missing_battery_1_dc_samples"] == 1
    assert report["quality"]["missing_battery_2_dc_samples"] == 1
    assert report["quality"]["invalid_battery_1_dc_power"] == 1
    assert report["quality"]["invalid_battery_2_dc_power"] == 1
    return report


def test_pipeline_units_nulls_dynamic_assets_and_dst(fixture_site, tmp_path):
    import sqlite3
    from ev_microgrid_backend.settings import derived_path

    with sqlite3.connect(derived_path()) as db:
        first = db.execute("""SELECT battery_1_dc_kw,battery_1_dc_samples,
                                   battery_2_dc_kw,battery_2_dc_samples
                            FROM microgrid_minute WHERE raw_minute='2025-10-26 00:30'""").fetchone()
        missing = db.execute("""SELECT battery_1_dc_kw,battery_1_dc_samples,
                                     battery_2_dc_kw,battery_2_dc_samples
                              FROM microgrid_minute WHERE raw_minute='2025-10-26 00:32'""").fetchone()
    assert first == (1.0, 1, -2.0, 1)
    assert missing == (None, 0, None, 0)
    observed = replay.snapshot("2025-10-26T00:31:00+00:00")
    assert observed["solar_kw"] == 5.0
    assert observed["observed_charging_kw"] == 18.0
    assert observed["battery_soc_pct"] == 80
    assert observed["battery_temp_c"] == 25
    assert observed["total_wallboxes"] == 3
    assert observed["mode"] == "hybrid_simulated_telemetry"
    assert observed["wind_provenance"] == "fixture_weather_100m_configured_turbine_curve"
    assert observed["weather_source_sha256"] == "fixture-weather-hash"
    assert observed["grid_import_kw"] >= 0 and observed["grid_export_kw"] >= 0
    assert observed["buy_eur_per_kwh"] > observed["sell_eur_per_kwh"]
    assert observed["balance_complete"] is True
    assert replay.snapshot("2025-10-26T00:30:00+00:00")["solar_kw"] is None
    assert replay.site_time("2025-10-26 00:30", load_site_config()).endswith("+02:00")
    assert replay.site_time("2025-10-26 01:30", load_site_config()).endswith("+01:00")
    with pytest.raises(Exception):
        replay.source_time("2025-10-26T00:30:00", load_site_config())
    config_path = tmp_path / "site.json"
    config = json.loads(config_path.read_text())
    config["assets"].insert(1, {"id": "PV2", "name": "Second PV unit", "kind": "solar", "connected_to": "BUS"})
    config_path.write_text(json.dumps(config))
    graph = get_graph("2025-10-26T00:31:00+00:00")
    assert sum(node["kind"] == "solar" for node in graph["nodes"]) == 2
    assert all(node["value"] is None for node in graph["nodes"] if node["kind"] == "solar")
    assert sum(node["kind"] == "charger" for node in graph["nodes"]) == 3


def test_advisory_reproducible_and_local_audit(fixture_site):
    request = analysis.ScenarioInput(start="2025-10-26T00:30:00+00:00", hours=1)
    first = analysis.evaluate(request)
    second = analysis.evaluate(request)
    assert first["run_hash"] == second["run_hash"]
    assert first["advisory_only"] is True
    assert first["totals"]["baseline_without_dispatch_unserved_ev_kwh"] > 0
    assert first["totals"]["unserved_ev_kwh"] < first["totals"]["baseline_without_dispatch_unserved_ev_kwh"]
    assert all(row["ending_soc_pct"] >= load_site_config().battery_min_soc_pct for row in first["schedule"])
    assert first["mode"] == "hybrid_simulated_what_if"
    assert first["confidence"]["score_pct"] >= load_site_config().optimizer_min_coverage_pct
    assert first["recommendations"] and first["risk"]["level"] in {"low", "medium", "high", "critical"}
    assert first["optimization"]["solver"] == "HiGHS"
    assert all(row["battery_charge_kw"] == 0 or row["battery_discharge_kw"] == 0 for row in first["schedule"])
    assert all(row["grid_import_kw"] == 0 or row["grid_export_kw"] == 0 for row in first["schedule"])
    custom = analysis.evaluate(analysis.ScenarioInput(
        start="2025-10-26T00:30:00+00:00", hours=1, wind_speed_multiplier=1.2,
        battery_max_power_kw=5, battery_min_soc_pct=25, battery_round_trip_efficiency=0.85,
        buy_price_multiplier=1.2, sell_price_multiplier=0.8, grid_export_limit_kw=10,
    ))
    assert all(row["battery_charge_kw"] <= 5 and row["battery_discharge_kw"] <= 5 for row in custom["schedule"])
    assert all(row["ending_soc_pct"] >= 25 for row in custom["schedule"])
    assert all(row["buy_eur_per_kwh"] == pytest.approx(base["buy_eur_per_kwh"] * 1.2) for row, base in zip(custom["schedule"], first["schedule"]))
    assert all(row["grid_export_kw"] <= 10 for row in custom["schedule"])
    assert custom["provenance"]["max_battery_power_kw"] == 5
    for row in first["schedule"]:
        balance = (-row["battery_charge_kw"] + row["battery_discharge_kw"] + row["unserved_ev_kw"]
                   - row["curtailed_renewable_kw"] + row["grid_import_kw"] - row["grid_export_kw"])
        assert balance == pytest.approx(row["observed_charging_kw"] - row["solar_kw"] - row["wind_kw"], abs=0.002)
    islanded = analysis.ScenarioInput(start="2025-10-26T00:30:00+00:00", hours=1, wind_multiplier=0, grid_import_limit_kw=0, battery_capacity_kwh=0.1)
    outage = analysis.evaluate(islanded)
    assert all(row["grid_import_kw"] == 0 and row["grid_export_kw"] == 0 for row in outage["schedule"])
    assert outage["totals"]["unserved_ev_kwh"] > first["totals"]["unserved_ev_kwh"]
    assert outage["risk"]["level"] == "critical"
    assert outage["recommendations"][0]["action"] == "Add dispatch headroom"
    operations.migrate()
    alarm = replay.alarms("2025-10-26T00:31:00+00:00")[0]
    acknowledge(AcknowledgementRequest(alarm_id=alarm["id"], note="Reviewed source event", at="2025-10-26T00:31:00+00:00"))
    save_scenario(SaveScenarioRequest(scenario=request))
    restored = operations.saved_scenario(first["run_hash"])
    assert restored is not None
    assert restored["request"] == request.model_dump()
    assert restored["result"]["run_hash"] == first["run_hash"]
    assert operations.saved_scenario("unknown") is None
    with operations.database() as db:
        events = db.execute("SELECT action, actor FROM audit_event").fetchall()
    actions = [event["action"] for event in events]
    assert "alarm.acknowledge" in actions and "scenario.save" in actions
    assert {event["actor"] for event in events} == {"local"}


def test_baseline_uses_recorded_complete_minutes_and_reports_validation(fixture_site):
    available = forecast.baseline("raw:2025-10-26T00:31")
    first = available["rows"][0]
    assert first["solar"]["predicted_kw"] == 5.0
    assert first["observed_ev"]["predicted_kw"] == 18.0
    assert first["solar"]["estimated_kw"] is None
    assert first["observed_ev"]["estimated_kw"] is None
    assert "recorded_kw" not in first["solar"]
    assert "recorded_kw" not in first["observed_ev"]
    assert first["solar"]["validation"]["samples"] == 0
    missing = forecast.baseline("raw:2025-10-26T00:30")
    assert missing["rows"][0]["solar"]["predicted_kw"] is None
    later = forecast.baseline("raw:2025-10-26T01:00")
    assert later["rows"][0]["solar"]["validation"]["samples"] == 1
    assert later["rows"][-1]["solar"]["validation"]["samples"] == 0
    end = forecast.baseline("raw:2025-10-26T01:29")
    assert all(row["solar"]["estimated_kw"] is None for row in end["rows"])
    assert end["mode"] == "live_short_horizon"
    live = forecast.baseline("raw:2025-10-26T00:31", live_origin=True, live_solar_kw=9.0, live_ev_kw=12.0)
    assert live["rows"][0]["solar"]["predicted_kw"] == 9.0
    assert live["rows"][0]["observed_ev"]["predicted_kw"] == 12.0


def test_rl_report_rejects_stale_source_and_config(fixture_site, tmp_path, monkeypatch):
    import sqlite3
    from ev_microgrid_backend.analytics import policy as api

    report_path = tmp_path / "rl.json"
    monkeypatch.setenv("POWERWISE_RL_REPORT", str(report_path))
    weather_path = tmp_path / "weather.json"
    weather_path.write_text("pinned test weather")
    weather_hash = hashlib.sha256(weather_path.read_bytes()).hexdigest()
    monkeypatch.setattr(api, "DEFAULT_WEATHER", weather_path)
    monkeypatch.setattr(api, "PINNED_SHA256", weather_hash)
    aligned_db = tmp_path / "aligned_15min.db"
    model_dir = tmp_path / "modulus_models"
    model_dir.mkdir()
    models = {}
    for name in ("solar", "ev"):
        checkpoint = model_dir / f"{name}.mdlus"
        checkpoint.write_bytes(name.encode())
        models[name] = {"checkpoint": f"modulus_models/{name}.mdlus",
                        "checkpoint_sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest()}
    source_hash = replay.metadata()["source_sha256"]
    config_bytes = (tmp_path / "site.json").read_bytes()
    aligned_config_hash = hashlib.sha256(config_bytes).hexdigest()
    with sqlite3.connect(aligned_db) as db:
        db.execute("CREATE TABLE metadata (key TEXT, value TEXT)")
        db.execute("CREATE TABLE aligned_interval (raw_time TEXT)")
        db.execute("CREATE TABLE source_interval (source_kind TEXT)")
        db.execute("INSERT INTO aligned_interval VALUES ('2025-10-26 00:30')")
        db.executemany("INSERT INTO source_interval VALUES (?)", [(kind,) for kind in ("solar", "wind", "battery", "grid")])
        db.executemany("INSERT INTO metadata VALUES (?,?)", [
            ("schema_version", "1"), ("source_sha256", source_hash),
            ("site_config_sha256", aligned_config_hash), ("weather_sha256", weather_hash),
            ("solar_model_sha256", models["solar"]["checkpoint_sha256"]),
            ("ev_model_sha256", models["ev"]["checkpoint_sha256"]),
        ])
    aligned_hash = hashlib.sha256(aligned_db.read_bytes()).hexdigest()
    manifest = {"schema_version": 1, "aligned_db": aligned_db.name,
                "aligned_db_sha256": aligned_hash, "source_sha256": source_hash,
                "site_config_sha256": aligned_config_hash, "weather_sha256": weather_hash,
                "interval_rows": 1, "source_rows": 4,
                "rows_per_source": {kind: 1 for kind in ("solar", "wind", "battery", "grid")},
                "models": models}
    (tmp_path / "aligned_manifest.json").write_text(json.dumps(manifest))
    assert policy.aligned_data() == manifest
    report = {"mode": "simulated_current_replay", "advisory_only": True,
              "source": {"sha256": source_hash,
                         "site_config_sha256": hashlib.sha256(json.dumps(load_site_config().model_dump(), sort_keys=True).encode()).hexdigest(),
                         "aligned_site_config_sha256": aligned_config_hash,
                         "aligned_db_sha256": aligned_hash, "weather_sha256": weather_hash,
                         "solar_model_sha256": models["solar"]["checkpoint_sha256"],
                         "ev_model_sha256": models["ev"]["checkpoint_sha256"]}}
    report_path.write_text(json.dumps(report))
    assert rl_experiment() == report
    report["source"]["sha256"] = "old-source"
    report_path.write_text(json.dumps(report))
    with pytest.raises(Exception, match="different SOFIE source"):
        rl_experiment()
    report["source"]["sha256"] = source_hash
    report["source"]["site_config_sha256"] = "old-config"
    report_path.write_text(json.dumps(report))
    with pytest.raises(Exception, match="different site settings"):
        rl_experiment()
    report["source"]["site_config_sha256"] = hashlib.sha256(json.dumps(load_site_config().model_dump(), sort_keys=True).encode()).hexdigest()
    report["source"]["weather_sha256"] = "old-weather"
    report_path.write_text(json.dumps(report))
    with pytest.raises(Exception, match="different weather_sha256"):
        rl_experiment()
    with sqlite3.connect(aligned_db) as db:
        db.execute("INSERT INTO aligned_interval VALUES ('2025-10-26 00:45')")
    with pytest.raises(Exception, match="aligned_db_sha256 changed"):
        policy.aligned_data()


def test_publisher_frame_updates_stream_graph(fixture_site):
    observed = replay.snapshot("raw:2025-10-26T00:31")
    frame = make_frame(observed, datetime(2025, 10, 26, 0, 31), "f9fca3b2-680b-4e1b-8833-55b01025e264", 0)
    stream = DemoStream()
    assert stream.ingest(json.dumps(frame).encode(), {box["id"] for box in observed["wallboxes"]},
                         ("2025-10-26 00:30", "2025-10-26 01:29"))
    assert stream.status()["latest"]["solar_kw"] == observed["solar_kw"]
    assert any(node["kind"] == "charger" for node in stream.graph_status()["nodes"])


def test_reject_alternate_source_path(tmp_path, monkeypatch):
    from ev_microgrid_backend.settings import raw_path
    monkeypatch.setenv("SOFIE_RAW_JSON", str(tmp_path / "other.json"))
    with pytest.raises(ValueError, match="pinned"):
        raw_path()


def test_reject_changed_source_and_stale_cache(fixture_site):
    from ev_microgrid_backend.settings import raw_path, derived_path
    from fastapi import HTTPException
    import sqlite3
    source = raw_path()
    source.write_text(source.read_text() + " ")
    with pytest.raises(ValueError, match="SHA-256"):
        build()
    with sqlite3.connect(derived_path()) as db:
        db.execute("UPDATE metadata SET value='another-source' WHERE key='source_sha256'")
    with pytest.raises(HTTPException, match="different SOFIE source"):
        replay.connection()


def test_demo_source_restarts_without_stalling_the_live_stream():
    current = datetime(2026, 6, 29, 23, 30)
    last = datetime(2026, 6, 29, 23, 45)
    first = datetime(2026, 6, 29, 0, 0)
    assert next_source_time(current, last, first) == last
    assert next_source_time(last, last, first) == first
