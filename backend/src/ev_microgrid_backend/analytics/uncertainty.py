"""Chronological split-conformal intervals around fixed PhysicsNeMo estimates."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path

import numpy as np
from sklearn.base import BaseEstimator, RegressorMixin

from ..settings import derived_path

CONFIDENCE_LEVEL = 0.8
MINIMUM_CALIBRATION_ROWS = 24


class _StoredEstimate(BaseEstimator, RegressorMixin):
    def fit(self, features, _observed=None):
        self.n_features_in_ = np.asarray(features).shape[1]
        return self

    def predict(self, features):
        return np.asarray(features, dtype=float)[:, 0]


def conformal_intervals(
    calibration_estimates: list[float],
    calibration_observed: list[float],
    query_estimates: list[float],
) -> dict:
    count = len(calibration_observed)
    if count < MINIMUM_CALIBRATION_ROWS or len(calibration_estimates) != count:
        return {"calibrated": False, "calibration_samples": count}
    from mapie.regression import SplitConformalRegressor

    estimator = _StoredEstimate().fit(np.asarray(calibration_estimates).reshape(-1, 1))
    model = SplitConformalRegressor(estimator, confidence_level=CONFIDENCE_LEVEL, prefit=True)
    model.conformalize(
        np.asarray(calibration_estimates, dtype=float).reshape(-1, 1),
        np.asarray(calibration_observed, dtype=float),
    )
    _, bounds = model.predict_interval(np.asarray(query_estimates, dtype=float).reshape(-1, 1))
    return {
        "calibrated": True,
        "calibration_samples": count,
        "lower": np.clip(bounds[:, 0, 0], 0, None),
        "upper": np.clip(bounds[:, 1, 0], 0, None),
    }


def _aligned_path() -> Path:
    return Path(os.environ.get("SOFIE_ALIGNED_DB", derived_path().with_name("aligned_15min.db")))


def forecast_intervals(source_sha256: str) -> dict[str, dict]:
    path = _aligned_path()
    empty = {"solar": _unavailable(), "ev": _unavailable()}
    if not path.is_file():
        return empty
    with sqlite3.connect(f"file:{path.resolve()}?mode=ro&immutable=1", uri=True) as db:
        db.row_factory = sqlite3.Row
        metadata = dict(db.execute("SELECT key,value FROM metadata"))
        if metadata.get("source_sha256") != source_sha256:
            raise ValueError("Forecast intervals use a different SOFIE source")
        rows = db.execute(
            """SELECT raw_time,split,solar_observed_kw,solar_estimated_kw,
                      ev_observed_kw,ev_estimated_kw
               FROM aligned_interval ORDER BY raw_time"""
        ).fetchall()
    result = {}
    for kind in ("solar", "ev"):
        observed_name = f"{kind}_observed_kw"
        estimate_name = f"{kind}_estimated_kw"
        usable = [row for row in rows if row[observed_name] is not None and row[estimate_name] is not None]
        pretest = [row for row in usable if row["split"] == "train"]
        calibration = pretest[int(len(pretest) * 0.8):]
        test = [row for row in usable if row["split"] == "test"]
        estimates = [float(row[estimate_name]) for row in calibration]
        observed = [float(row[observed_name]) for row in calibration]
        test_estimates = [float(row[estimate_name]) for row in test]
        fitted = conformal_intervals(estimates, observed, estimates + test_estimates)
        coverage = None
        if fitted["calibrated"] and test:
            lower = fitted["lower"][len(calibration):]
            upper = fitted["upper"][len(calibration):]
            actual = np.asarray([float(row[observed_name]) for row in test])
            coverage = round(float(np.mean((actual >= lower) & (actual <= upper))) * 100, 2)
        result[kind] = {
            "method": "MAPIE split-conformal around PhysicsNeMo",
            "confidence_level": CONFIDENCE_LEVEL,
            "calibrated": fitted["calibrated"],
            "calibration_samples": fitted["calibration_samples"],
            "calibration_last_raw": calibration[-1]["raw_time"] if calibration else None,
            "held_out_samples": len(test),
            "held_out_coverage_pct": coverage,
            "calibration_scope": "Chronological final 20% of observed pre-test rows; held-out coverage is evaluation, not calibration",
        }
    return result


def apply_intervals(targets: list[dict], estimate_key: str, metadata: dict) -> None:
    if not targets:
        return
    estimates = [target.get("estimated_kw") for target in targets]
    available = [value for value in estimates if value is not None]
    if len(available) != len(estimates) or not metadata["calibrated"]:
        return
    calibration_path = _aligned_path()
    with sqlite3.connect(f"file:{calibration_path.resolve()}?mode=ro&immutable=1", uri=True) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute(
            f"SELECT {estimate_key},{estimate_key.replace('estimated', 'observed')} "
            "FROM aligned_interval WHERE split='train' AND "
            f"{estimate_key.replace('estimated', 'observed')} IS NOT NULL AND {estimate_key} IS NOT NULL "
            "ORDER BY raw_time"
        ).fetchall()
    calibration = rows[int(len(rows) * 0.8):]
    fitted = conformal_intervals(
        [float(row[estimate_key]) for row in calibration],
        [float(row[estimate_key.replace("estimated", "observed")]) for row in calibration],
        [float(value) for value in available],
    )
    for target, lower, upper in zip(targets, fitted["lower"], fitted["upper"]):
        target["lower_kw"] = round(float(lower), 4)
        target["upper_kw"] = round(float(upper), 4)
        target["interval_status"] = "calibrated_split_conformal"


def _unavailable() -> dict:
    return {
        "method": "MAPIE split-conformal around PhysicsNeMo",
        "confidence_level": CONFIDENCE_LEVEL,
        "calibrated": False,
        "calibration_samples": 0,
        "calibration_last_raw": None,
        "held_out_samples": 0,
        "held_out_coverage_pct": None,
        "calibration_scope": "Aligned observed estimates are unavailable",
    }
