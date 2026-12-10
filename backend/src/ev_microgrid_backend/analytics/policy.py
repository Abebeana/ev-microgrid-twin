"""Hash-verified aligned data and held-out policy evaluation evidence."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from pathlib import Path

from fastapi import HTTPException

from ..settings import DEFAULT_CONFIG, load_site_config
from ..telemetry import replay
from ..telemetry.weather import DEFAULT_WEATHER, PINNED_SHA256

def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _rl_report_path() -> Path:
    configured = os.environ.get("POWERWISE_RL_REPORT")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[4] / "data/derived/rl_experiment.json"


def _verified_aligned_manifest() -> dict:
    """Reject stale aligned data before exposing it or its RL result."""
    path = Path(os.environ.get("SOFIE_ALIGNED_MANIFEST", _rl_report_path().with_name("aligned_manifest.json")))
    if not path.is_file():
        raise HTTPException(503, "Aligned dataset manifest is unavailable; build the aligned dataset")
    try:
        manifest = json.loads(path.read_text())
        db_name = manifest["aligned_db"]
        if Path(db_name).name != db_name or str(manifest["schema_version"]) != "1":
            raise ValueError("Unexpected aligned dataset path or schema")
        db_path = path.parent / db_name
        config_path = Path(os.environ.get("SOFIE_SITE_CONFIG", DEFAULT_CONFIG))
        if not db_path.is_file() or not DEFAULT_WEATHER.is_file():
            raise HTTPException(503, "Aligned dataset or pinned ERA5 archive is unavailable")
        actual = {
            "source_sha256": replay.metadata()["source_sha256"],
            "site_config_sha256": _file_sha256(config_path),
            "weather_sha256": _file_sha256(DEFAULT_WEATHER),
            "aligned_db_sha256": _file_sha256(db_path),
        }
        if actual["weather_sha256"] != PINNED_SHA256:
            raise HTTPException(409, "Pinned ERA5 archive changed; rebuild the aligned dataset")
        for key, value in actual.items():
            if manifest.get(key) != value:
                raise HTTPException(409, f"Aligned dataset {key} changed; rebuild the aligned dataset")
        for name in ("solar", "ev"):
            model = manifest["models"][name]
            relative = Path(model["checkpoint"])
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError("Invalid model checkpoint path")
            checkpoint = path.parent / relative
            if not checkpoint.is_file():
                raise HTTPException(503, f"Aligned {name} model checkpoint is unavailable")
            key = f"{name}_model_sha256"
            actual[key] = _file_sha256(checkpoint)
            if model["checkpoint_sha256"] != actual[key]:
                raise HTTPException(409, f"Aligned {name} model changed; rebuild the aligned dataset")
        with sqlite3.connect(f"file:{db_path.resolve()}?mode=ro&immutable=1", uri=True) as db:
            metadata = dict(db.execute("SELECT key,value FROM metadata"))
            interval_rows = db.execute("SELECT count(*) FROM aligned_interval").fetchone()[0]
            rows_per_source = dict(db.execute(
                "SELECT source_kind,count(*) FROM source_interval GROUP BY source_kind"))
        expected_meta = {key: actual[key] for key in (
            "source_sha256", "site_config_sha256", "weather_sha256",
            "solar_model_sha256", "ev_model_sha256")}
        expected_meta["schema_version"] = "1"
        if any(metadata.get(key) != value for key, value in expected_meta.items()):
            raise HTTPException(409, "Aligned dataset metadata changed; rebuild the aligned dataset")
        if interval_rows != manifest["interval_rows"] or rows_per_source != manifest["rows_per_source"]:
            raise HTTPException(409, "Aligned dataset row counts changed; rebuild the aligned dataset")
        return manifest
    except (OSError, sqlite3.DatabaseError, json.JSONDecodeError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(503, "Aligned dataset manifest is invalid; rebuild the aligned dataset") from error


def aligned_data():
    return _verified_aligned_manifest()


def rl_experiment():
    report_path = _rl_report_path()
    if not report_path.is_file():
        raise HTTPException(503, "PowerWise RL experiment has not been generated")
    try:
        report = json.loads(report_path.read_text())
        if report["source"]["sha256"] != replay.metadata()["source_sha256"]:
            raise HTTPException(409, "PowerWise RL report uses a different SOFIE source; rerun the experiment")
        current_config_hash = hashlib.sha256(json.dumps(load_site_config().model_dump(), sort_keys=True).encode()).hexdigest()
        if report["source"]["site_config_sha256"] != current_config_hash:
            raise HTTPException(409, "PowerWise RL report uses different site settings; rerun the experiment")
        manifest = _verified_aligned_manifest()
        for key in ("aligned_db_sha256", "weather_sha256", "solar_model_sha256", "ev_model_sha256"):
            expected = manifest["models"][key.removesuffix("_model_sha256")]["checkpoint_sha256"] if key.endswith("_model_sha256") else manifest[key]
            if report["source"].get(key) != expected:
                raise HTTPException(409, f"PowerWise RL report uses different {key}; rerun the experiment")
        if report["source"].get("aligned_site_config_sha256") != manifest["site_config_sha256"]:
            raise HTTPException(409, "PowerWise RL report uses different aligned site settings; rerun the experiment")
        if report["mode"] != "simulated_current_replay" or not report["advisory_only"]:
            raise ValueError("Unexpected report mode")
    except (OSError, json.JSONDecodeError, KeyError, ValueError) as error:
        raise HTTPException(503, "PowerWise RL report is invalid; rerun the experiment") from error
    return report
