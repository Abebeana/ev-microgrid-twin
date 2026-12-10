import sqlite3

import pytest

from ev_microgrid_backend.analytics import battery, electrical, solar, uncertainty
from ev_microgrid_backend.settings import load_site_config


def test_clear_sky_pv_is_physical_and_explicitly_modeled():
    rows = solar.clear_sky(["2026-06-01 12:00", "2026-06-01 00:00"], load_site_config())
    assert rows[0]["clearsky_kw"] > 0
    assert rows[1]["clearsky_kw"] == 0
    assert all(row["status"] == "physical_clear_sky_reference" for row in rows)


def test_clear_sky_scale_uses_pretest_observations(tmp_path, monkeypatch):
    path = tmp_path / "aligned.db"
    monkeypatch.setenv("SOFIE_ALIGNED_DB", str(path))
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE metadata (key TEXT, value TEXT)")
        db.execute("INSERT INTO metadata VALUES ('source_sha256','fixture')")
        db.execute("CREATE TABLE aligned_interval (raw_time TEXT, split TEXT, solar_observed_kw REAL)")
        for index in range(40):
            db.execute("INSERT INTO aligned_interval VALUES (?,?,?)", (f"2026-06-01 12:{index:02d}", "train", 5.0))
    monkeypatch.setattr(solar, "clear_sky", lambda raw_times, config: [
        {"clearsky_kw": 10.0, "status": "physical_clear_sky_reference"} for _ in raw_times
    ])
    rows, metadata = solar.scaled_clear_sky(["2026-06-01 12:00"], load_site_config(), "fixture")
    assert rows[0]["clearsky_kw"] == 5.0
    assert metadata["scaled"] is True
    assert metadata["calibration_samples"] == 40
    assert metadata["scale"] == 0.5


def test_conformal_intervals_cover_estimate_and_report_calibration_size():
    observed = [10 + (index % 5) * 0.1 for index in range(40)]
    estimates = [value - 0.2 for value in observed]
    result = uncertainty.conformal_intervals(estimates, observed, [10.0, 12.0])
    assert result["calibrated"] is True
    assert result["calibration_samples"] == 40
    assert all(lower <= upper for lower, upper in zip(result["lower"], result["upper"]))
    assert result["lower"][0] <= 10 <= result["upper"][0]


def test_forecast_interval_metadata_never_calibrates_on_test_rows(tmp_path, monkeypatch):
    path = tmp_path / "aligned.db"
    monkeypatch.setenv("SOFIE_ALIGNED_DB", str(path))
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE metadata (key TEXT, value TEXT)")
        db.execute("INSERT INTO metadata VALUES ('source_sha256','fixture')")
        db.execute("""CREATE TABLE aligned_interval (
            raw_time TEXT, split TEXT, solar_observed_kw REAL, solar_estimated_kw REAL,
            ev_observed_kw REAL, ev_estimated_kw REAL
        )""")
        for index in range(200):
            split = "train" if index < 160 else "test"
            db.execute(
                "INSERT INTO aligned_interval VALUES (?,?,?,?,?,?)",
                (f"2026-06-01 {index // 60:02d}:{index % 60:02d}", split, 10.0, 9.0, 5.0, 4.0),
            )
    result = uncertainty.forecast_intervals("fixture")
    assert result["solar"]["calibrated"] is True
    assert result["solar"]["calibration_samples"] == 32
    assert result["solar"]["calibration_last_raw"] == "2026-06-01 02:39"
    assert result["solar"]["held_out_samples"] == 40
    assert result["solar"]["held_out_coverage_pct"] == 100.0
    targets = [{"estimated_kw": 9.0}, {"estimated_kw": 10.0}]
    uncertainty.apply_intervals(targets, "solar_estimated_kw", result["solar"])
    assert all(row["interval_status"] == "calibrated_split_conformal" for row in targets)
    assert all(row["lower_kw"] <= row["upper_kw"] for row in targets)
    with pytest.raises(ValueError, match="different SOFIE source"):
        uncertainty.forecast_intervals("stale")


def test_pybamm_pack_step_has_trace_limits_and_provenance():
    result = battery.simulate(battery.BatterySimulationInput(
        initial_soc_pct=60, power_kw=10, minutes=5, ambient_c=25,
    ))
    assert result["direction"] == "discharge"
    assert result["ending_soc_pct"] < result["starting_soc_pct"]
    assert 0 < result["ending_pack_voltage_v"] < 500
    assert result["maximum_cell_temperature_c"] >= 25
    assert 2 <= len(result["points"]) <= 121
    assert len(result["simulation_hash"]) == 64
    assert "measured SOFIE DC" in result["assumptions"]["power_sign"]


def test_pandapower_live_study_preserves_unknown_loads_and_returns_thermal_state():
    result = electrical.solve(electrical.PowerFlowInput(
        raw_time="2026-06-01 12:00", solar_kw=5, wind_kw=3,
        reported_grid_net_kw=2,
        wallboxes=[
            electrical.ElectricalWallboxInput(id="WB1", power_kw=10),
            electrical.ElectricalWallboxInput(id="WB2", power_kw=None),
        ],
    ))
    assert result["converged"] is True
    assert result["solved_grid_net_kw"] > 2
    assert result["unmeasured_wallboxes"] == ["WB2"]
    assert len(result["buses"]) == 3
    assert len(result["feeders"]) == 2
    assert result["losses_kw"] > 0
    assert result["minimum_voltage_pu"] > 0
    assert len(result["study_hash"]) == 64
