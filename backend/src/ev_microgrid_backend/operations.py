"""Local prototype decisions and audit history."""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = Path(os.environ.get("TWIN_MIGRATION_SQL", ROOT / "migrations/001_operations.sql"))


def path() -> Path:
    return Path(os.environ.get("TWIN_OPERATIONS_DB", ROOT / "data/operations.db"))


def database() -> sqlite3.Connection:
    destination = path()
    destination.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(destination)
    db.row_factory = sqlite3.Row
    return db


def migrate() -> None:
    with database() as db:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            db.executescript(MIGRATION.read_text())
            db.execute("PRAGMA user_version=1")
            db.commit()


LOCAL_ACTOR = {"username": "local", "role": "operator"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _audit(db: sqlite3.Connection, user: dict, action: str, target: str, details: dict) -> None:
    db.execute("INSERT INTO audit_event (occurred_at,actor,action,target,details_json) VALUES (?,?,?,?,?)",
               (_now(), user["username"], action, target, json.dumps(details, sort_keys=True)))


def acknowledge(alarm_id: str, note: str, user: dict) -> dict:
    if not note.strip():
        raise HTTPException(422, "A note is required to acknowledge an alarm")
    with database() as db:
        db.execute("INSERT OR REPLACE INTO alarm_acknowledgement VALUES (?,?,?,?)",
                   (alarm_id, user["username"], _now(), note.strip()))
        _audit(db, user, "alarm.acknowledge", alarm_id, {"note": note.strip()})
    return {"alarm_id": alarm_id, "acknowledged_by": user["username"]}


def acknowledgements(ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    with database() as db:
        rows = db.execute(f"SELECT * FROM alarm_acknowledgement WHERE alarm_id IN ({','.join('?' for _ in ids)})", ids).fetchall()
    return {r["alarm_id"]: dict(r) for r in rows}


def save_scenario(request: dict, result: dict, user: dict) -> dict:
    run_hash = result["run_hash"]
    with database() as db:
        db.execute("INSERT OR REPLACE INTO scenario_run VALUES (?,?,?,?,?)",
                   (run_hash, user["username"], _now(), json.dumps(request, sort_keys=True), json.dumps(result, sort_keys=True)))
        _audit(db, user, "scenario.save", run_hash, {"request": request, "totals": result["totals"]})
    return {"run_hash": run_hash, "saved_by": user["username"]}


def saved_scenarios() -> list[dict]:
    with database() as db:
        rows = db.execute("SELECT run_hash,actor,created_at,request_json,result_json FROM scenario_run ORDER BY created_at DESC LIMIT 50").fetchall()
    return [{"run_hash": r["run_hash"], "actor": r["actor"], "created_at": r["created_at"],
             "request": json.loads(r["request_json"]), "totals": json.loads(r["result_json"])["totals"]} for r in rows]


def saved_scenario(run_hash: str) -> dict | None:
    with database() as db:
        row = db.execute("SELECT run_hash,actor,created_at,request_json,result_json FROM scenario_run WHERE run_hash=?", (run_hash,)).fetchone()
    if row is None:
        return None
    return {"run_hash": row["run_hash"], "actor": row["actor"], "created_at": row["created_at"],
            "request": json.loads(row["request_json"]), "result": json.loads(row["result_json"])}
