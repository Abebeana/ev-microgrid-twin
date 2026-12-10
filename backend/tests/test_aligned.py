import hashlib
import json
import sqlite3
from types import SimpleNamespace

import numpy as np

from ev_microgrid_backend.settings import DEFAULT_CONFIG
from ev_microgrid_backend.training import aligned
from ev_microgrid_backend.training.modulus import FittedEstimator


def test_aligned_build_preserves_calendar_coverage_and_provenance(tmp_path, monkeypatch):
    replay_path = tmp_path / "replay.db"
    with sqlite3.connect(replay_path) as db:
        db.executescript("""
            CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE microgrid_minute (
                raw_minute TEXT PRIMARY KEY, solar_kw REAL, battery_soc_pct REAL,
                battery_1_dc_kw REAL, battery_2_dc_kw REAL
            );
            CREATE TABLE charger_minute (raw_minute TEXT, power_kw REAL);
        """)
        db.executemany("INSERT INTO metadata VALUES (?,?)", [
            ("source_sha256", "synthetic-source"),
            ("schema_version", "8"),
            ("first_raw", "2026-06-01 00:00:00"),
            ("last_raw", "2026-06-02 23:59:00"),
        ])
        minutes = [f"2026-06-01 12:{minute:02d}" for minute in range(12)]
        db.executemany(
            "INSERT INTO microgrid_minute VALUES (?,?,?,?,?)",
            ((minute, 10.0, 50.0, 2.0, 3.0) for minute in minutes),
        )
        db.executemany(
            "INSERT INTO charger_minute VALUES (?,?)",
            ((minute, 4.0) for minute in minutes),
        )

    weather = SimpleNamespace(
        sha256="synthetic-weather",
        row_count=48,
        at=lambda _: {
            "wind_speed_mps": 7.0,
            "shortwave_radiation_wm2": 500.0,
            "temperature_c": 20.0,
            "source_hour_utc": "2026-06-01T12:00:00+00:00",
        },
    )
    monkeypatch.setitem(aligned.SOURCE_CONTRACT, "sha256", "synthetic-source")
    monkeypatch.setattr(aligned, "load_weather", lambda _: weather)

    def fake_fit(*, name, features, checkpoint, **kwargs):
        checkpoint.parent.mkdir(parents=True, exist_ok=True)
        checkpoint.write_bytes(name.encode())
        return FittedEstimator(
            predictions_kw=np.full(len(features), 4.0 if name == "solar" else 2.0),
            checkpoint_sha256=hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
            train_rows=1,
            validation_rows=1,
            test_rows=1,
            validation_mae_kw=0.0,
            test_mae_kw=0.0,
            test_rmse_kw=0.0,
            epochs_run=1,
        )

    monkeypatch.setattr(aligned, "fit_estimator", fake_fit)
    output_path = tmp_path / "aligned_15min.db"
    manifest_path = tmp_path / "aligned_manifest.json"
    report = aligned.build(
        replay_path,
        DEFAULT_CONFIG,
        output_path,
        manifest_path,
        tmp_path / "weather.json",
        test_days=1,
    )

    assert report["interval_rows"] == 192
    assert report["source_rows"] == 768
    assert report["rows_per_source"] == {kind: 192 for kind in aligned.SOURCE_KINDS}
    assert report["observed_solar_intervals"] == 1
    assert report["observed_ev_intervals"] == 1
    assert report["observed_battery_dc_intervals"] == 1
    assert json.loads(manifest_path.read_text())["aligned_db_sha256"] == report["aligned_db_sha256"]

    with sqlite3.connect(output_path) as db:
        db.row_factory = sqlite3.Row
        sources = db.execute(
            "SELECT * FROM source_interval WHERE raw_time='2026-06-01 12:00' ORDER BY source_kind"
        ).fetchall()
        assert [row["source_kind"] for row in sources] == ["battery", "grid", "solar", "wind"]
        battery, grid, solar, wind = sources
        assert battery["observed_kw"] == -5.0
        assert battery["baseline_kw"] == 0.0
        assert battery["measurement_domain"] == "DC"
        assert grid["observed_kw"] is None
        assert grid["status"] == "scenario_balance"
        assert solar["observed_kw"] == 10.0
        assert solar["status"] == "observed"
        assert wind["observed_kw"] is None
        assert wind["status"] == "era5_power_curve_scenario"
        missing = db.execute(
            "SELECT solar_status, ev_status, battery_dc_charge_observed_kw "
            "FROM aligned_interval WHERE raw_time='2026-06-01 12:15'"
        ).fetchone()
        assert tuple(missing) == ("physicsnemo_estimate", "physicsnemo_estimate", None)
        counts = dict(db.execute(
            "SELECT source_kind, count(*) FROM source_interval GROUP BY source_kind"
        ))
        assert counts == {kind: 192 for kind in aligned.SOURCE_KINDS}
