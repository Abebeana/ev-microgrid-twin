"""Point-in-time queries over validated SOFIE rollups."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from ..analytics.hybrid import residual_exchange
from ..settings import SOURCE_CONTRACT, SiteConfig, derived_path, load_site_config
from .pipeline import SCHEMA_VERSION


def connection() -> sqlite3.Connection:
    path = derived_path()
    if not path.exists():
        raise HTTPException(503, "Replay data is unavailable. Run the SOFIE pipeline.")
    db = sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True)
    meta = dict(db.execute("SELECT key, value FROM metadata"))
    if meta.get("source_sha256") != SOURCE_CONTRACT["sha256"]:
        db.close()
        raise HTTPException(503, "Replay uses a different SOFIE source; rebuild from the pinned JSON")
    db.row_factory = sqlite3.Row
    return db


def source_time(value: str | None, config: SiteConfig) -> datetime:
    if value is None:
        value = config.default_replay_at
    if value.startswith("raw:"):
        try:
            raw = datetime.fromisoformat(value[4:])
        except ValueError as error:
            raise HTTPException(422, "Invalid recorded source timestamp") from error
        if raw.tzinfo is not None:
            raise HTTPException(422, "raw: timestamps must not include an offset")
        _check_unambiguous(raw, config)
        return raw
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise HTTPException(422, "Use an ISO timestamp with a timezone offset") from error
    if parsed.tzinfo is None:
        raise HTTPException(422, "Replay timestamps require an explicit timezone offset")
    raw = parsed.astimezone(ZoneInfo(config.source_timestamp_timezone)).replace(tzinfo=None)
    _check_unambiguous(raw, config)
    return raw


def _check_unambiguous(raw: datetime, config: SiteConfig) -> None:
    zone = ZoneInfo(config.source_timestamp_timezone)
    if raw.replace(tzinfo=zone, fold=0).utcoffset() != raw.replace(tzinfo=zone, fold=1).utcoffset():
        raise HTTPException(422, "Source clock repeats this local time; the unzoned file cannot distinguish its occurrence")


def raw_string(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%d %H:%M")


def site_time(raw: str | None, config: SiteConfig) -> str | None:
    if raw is None:
        return None
    source = datetime.fromisoformat(raw)
    _check_unambiguous(source, config)
    return (source.replace(tzinfo=ZoneInfo(config.source_timestamp_timezone))
            .astimezone(ZoneInfo(config.site_timezone)).isoformat())


def metadata() -> dict[str, str]:
    with connection() as db:
        return {r["key"]: r["value"] for r in db.execute("SELECT * FROM metadata")}


def site() -> dict:
    config = load_site_config()
    with connection() as db:
        boxes = [dict(r) for r in db.execute("SELECT * FROM wallbox ORDER BY id")]
        meta = {r["key"]: r["value"] for r in db.execute("SELECT * FROM metadata")}
    if meta["schema_version"] != SCHEMA_VERSION:
        raise HTTPException(503, "Replay schema changed; rebuild the derived database")
    if meta["source_timezone_interpretation"] != config.source_timestamp_timezone:
        raise HTTPException(503, "Timezone configuration changed; rebuild the replay database")
    return {"config": config.model_dump(), "wallboxes": boxes, "metadata": meta,
            "default_raw": raw_string(source_time(config.default_replay_at, config)),
            "mode": "simulated_live_twin", "live_connected": False}


def snapshot(at: str | None = None) -> dict:
    config = load_site_config()
    moment = source_time(at, config)
    minute = raw_string(moment)
    with connection() as db:
        meta = {r["key"]: r["value"] for r in db.execute("SELECT * FROM metadata")}
        if minute < meta["first_raw"][:16] or minute > meta["last_raw"][:16]:
            raise HTTPException(422, "Replay time is outside the SOFIE observation window")
        row = db.execute("SELECT * FROM microgrid_minute WHERE raw_minute<=? ORDER BY raw_minute DESC LIMIT 1", (minute,)).fetchone()
        boxes = []
        for box in db.execute("SELECT * FROM wallbox ORDER BY id"):
            power = db.execute("SELECT * FROM charger_minute WHERE wallbox_id=? AND raw_minute<=? ORDER BY raw_minute DESC LIMIT 1", (box["id"], minute)).fetchone()
            event = db.execute("SELECT * FROM connector_event WHERE wallbox_id=? AND raw_timestamp<=? ORDER BY raw_timestamp DESC LIMIT 1", (box["id"], minute + ":59.999999")).fetchone()
            power_fresh = bool(power and datetime.fromisoformat(power["raw_minute"]) >= moment - timedelta(minutes=config.charger_stale_minutes))
            event_fresh = bool(event and datetime.fromisoformat(event["raw_timestamp"]) >= moment - timedelta(minutes=config.charger_stale_minutes))
            boxes.append({"id": box["id"], "vendor": box["vendor"], "model": box["model"],
                          "firmware": box["firmware"], "power_kw": power["power_kw"] if power_fresh else None,
                          "power_sample_count": power["sample_count"] if power_fresh else 0,
                          "power_raw_time": power["last_raw_timestamp"] if power_fresh else None,
                          "power_site_time": site_time(power["last_raw_timestamp"], config) if power_fresh else None,
                          "status": event["status"] if event else "Unknown",
                          "status_stale": not event_fresh,
                          "error_code": event["error_code"] if event else None,
                          "status_site_time": site_time(event["raw_timestamp"], config) if event else None})
        active_sessions = db.execute("SELECT count(*) FROM charging_session WHERE start_raw<=? AND stop_raw>?", (minute + ":59", minute)).fetchone()[0]
    observed = [box["power_kw"] for box in boxes if box["power_kw"] is not None]
    solar = row["solar_kw"] if row and row["raw_minute"] == minute else None
    ev_kw = sum(observed) if observed else None
    hybrid = residual_exchange(minute, solar, ev_kw, config)
    return {"mode": "hybrid_simulated_telemetry", "raw_time": minute, "site_time": site_time(minute, config),
            "source_timezone_interpretation": config.source_timestamp_timezone,
            "solar_kw": solar, "solar_samples": row["solar_samples"] if row and row["raw_minute"] == minute else 0,
            "battery_soc_pct": row["battery_soc_pct"] if row and row["raw_minute"] == minute else None,
            "battery_temp_c": row["battery_temp_c"] if row and row["raw_minute"] == minute else None,
            "p_sum_kw": row["p_sum_kw"] if row and row["raw_minute"] == minute else None,
            "observed_charging_kw": ev_kw,
            "observed_wallboxes": len(observed), "active_sessions": active_sessions,
            "total_wallboxes": len(boxes), "wallboxes": boxes, **hybrid,
            "unavailable": {"on_site_weather": "No measured weather source; wind uses nearby ERA5 reanalysis",
                            "external_forecast": "No weather forecast issued at decision time; ERA5 is retrospective reanalysis",
                            "live_grid_meter": "Grid exchange is modeled, not measured"}}


def trend(at: str | None, hours: int) -> dict:
    if hours not in (6, 24, 72):
        raise HTTPException(422, "hours must be 6, 24, or 72")
    config = load_site_config()
    moment = source_time(at, config)
    start = raw_string(moment - timedelta(hours=hours))
    end = raw_string(moment)
    with connection() as db:
        solar_rows = db.execute("SELECT * FROM microgrid_minute WHERE raw_minute BETWEEN ? AND ? ORDER BY raw_minute", (start, end)).fetchall()
        charger_rows = db.execute("SELECT raw_minute,sum(power_kw) power_kw,count(*) boxes FROM charger_minute WHERE raw_minute BETWEEN ? AND ? GROUP BY raw_minute ORDER BY raw_minute", (start, end)).fetchall()
    charging = {r["raw_minute"]: (r["power_kw"], r["boxes"]) for r in charger_rows}
    stride = 5 if hours == 6 else 15 if hours == 24 else 30
    bins: dict[str, dict] = {}
    for row in solar_rows:
        minute = row["raw_minute"]
        bucket = minute[:14] + f"{(int(minute[14:16]) // stride) * stride:02d}"
        group = bins.setdefault(bucket, {"solar_sum": 0.0, "solar_n": 0, "soc_sum": 0.0, "soc_n": 0, "charge_sum": 0.0, "charge_n": 0, "observed_boxes": 0})
        if row["solar_kw"] is not None:
            group["solar_sum"] += row["solar_kw"]
            group["solar_n"] += 1
        if row["battery_soc_pct"] is not None:
            group["soc_sum"] += row["battery_soc_pct"]
            group["soc_n"] += 1
        if minute in charging:
            group["charge_sum"] += charging[minute][0]
            group["charge_n"] += 1
            group["observed_boxes"] = max(group["observed_boxes"], charging[minute][1])
    return {"hours": hours, "bin_minutes": stride, "points": [
        {"raw_time": key, "site_time": site_time(key, config),
         "solar_kw": val["solar_sum"] / val["solar_n"] if val["solar_n"] else None,
         "battery_soc_pct": val["soc_sum"] / val["soc_n"] if val["soc_n"] else None,
         "observed_charging_kw": val["charge_sum"] / val["charge_n"] if val["charge_n"] else None,
         "observed_wallboxes": val["observed_boxes"], "solar_minutes": val["solar_n"], "charging_minutes": val["charge_n"],
         **residual_exchange(key, val["solar_sum"] / val["solar_n"] if val["solar_n"] else None,
                             val["charge_sum"] / val["charge_n"] if val["charge_n"] else None, config)}
        for key, val in sorted(bins.items())]}


def sessions(at: str | None, wallbox_id: str | None = None, limit: int = 50) -> list[dict]:
    config = load_site_config()
    minute = raw_string(source_time(at, config))
    if limit < 1 or limit > 200:
        raise HTTPException(422, "limit must be 1–200")
    with connection() as db:
        if wallbox_id:
            rows = db.execute("SELECT * FROM charging_session WHERE wallbox_id=? AND start_raw<=? ORDER BY start_raw DESC LIMIT ?", (wallbox_id, minute + ":59", limit)).fetchall()
        else:
            rows = db.execute("SELECT * FROM charging_session WHERE start_raw<=? ORDER BY start_raw DESC LIMIT ?", (minute + ":59", limit)).fetchall()
    return [{**dict(row), "start_site_time": site_time(row["start_raw"], config),
             "stop_site_time": site_time(row["stop_raw"], config),
             "meter_delta_raw": row["stop_meter_raw"] - row["start_meter_raw"]
             if row["stop_meter_raw"] is not None and row["start_meter_raw"] is not None and row["stop_meter_raw"] >= row["start_meter_raw"] else None}
            for row in rows]


def charger_trend(wallbox_id: str, at: str | None, hours: int = 24) -> list[dict]:
    if hours not in (6, 24, 72):
        raise HTTPException(422, "hours must be 6, 24, or 72")
    config = load_site_config()
    moment = source_time(at, config)
    with connection() as db:
        if not db.execute("SELECT 1 FROM wallbox WHERE id=?", (wallbox_id,)).fetchone():
            raise HTTPException(404, "Unknown wallbox")
        rows = db.execute("""SELECT raw_minute,power_kw,sample_count FROM charger_minute
            WHERE wallbox_id=? AND raw_minute BETWEEN ? AND ? ORDER BY raw_minute""",
            (wallbox_id, raw_string(moment - timedelta(hours=hours)), raw_string(moment))).fetchall()
    stride = 5 if hours == 6 else 15 if hours == 24 else 30
    bins: dict[str, list[float]] = {}
    for row in rows:
        minute = row["raw_minute"]
        bucket = minute[:14] + f"{(int(minute[14:16]) // stride) * stride:02d}"
        bins.setdefault(bucket, []).append(row["power_kw"])
    return [{"raw_time": key, "site_time": site_time(key, config),
             "power_kw": sum(values) / len(values), "observed_minutes": len(values)}
            for key, values in sorted(bins.items())]


def alarms(at: str | None) -> list[dict]:
    config = load_site_config()
    moment = source_time(at, config)
    start = (moment - timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")
    end = moment.strftime("%Y-%m-%d %H:%M:%S")
    with connection() as db:
        events = db.execute("""SELECT * FROM connector_event WHERE raw_timestamp BETWEEN ? AND ?
            AND (status='Faulted' OR (error_code IS NOT NULL AND error_code!='NoError'))
            ORDER BY raw_timestamp DESC LIMIT 100""", (start, end)).fetchall()
        battery_rows = db.execute("""SELECT raw_minute,battery_soc_pct,battery_temp_c FROM microgrid_minute
            WHERE raw_minute BETWEEN ? AND ? ORDER BY raw_minute""",
            (raw_string(moment - timedelta(hours=24, minutes=1)), end[:16])).fetchall()
    result = [{"id": f"{r['wallbox_id']}:{r['raw_timestamp']}", "asset_id": r["wallbox_id"],
               "severity": "warning", "message": f"{r['status']} · {r['error_code'] or 'status event'}",
               "raw_time": r["raw_timestamp"], "site_time": site_time(r["raw_timestamp"], config),
               "provenance": "connector_status"} for r in events]
    previous_low = previous_hot = None
    for row in battery_rows:
        low = row["battery_soc_pct"] is not None and row["battery_soc_pct"] < config.battery_low_soc_alarm_pct
        hot = row["battery_temp_c"] is not None and row["battery_temp_c"] > config.battery_high_temp_alarm_c
        if row["raw_minute"] >= start[:16]:
            for triggered, previous, code, field, threshold in (
                (low, previous_low, "LOW_SOC", "battery_soc_pct", config.battery_low_soc_alarm_pct),
                (hot, previous_hot, "BAT_TEMP", "battery_temp_c", config.battery_high_temp_alarm_c),
            ):
                if triggered and previous is False:
                    result.append({"id": f"{code}:{row['raw_minute']}", "asset_id": "BESS",
                                   "severity": "warning", "message": f"{field} crossed threshold: {row[field]:.1f} (limit {threshold:g})",
                                   "raw_time": row["raw_minute"], "site_time": site_time(row["raw_minute"], config),
                                   "provenance": "logging"})
        previous_low, previous_hot = low, hot
    return sorted(result, key=lambda alarm: alarm["raw_time"], reverse=True)


def quality() -> dict:
    with connection() as db:
        checks = [dict(r) for r in db.execute("SELECT * FROM quality_check ORDER BY code")]
        meta = {r["key"]: r["value"] for r in db.execute("SELECT * FROM metadata")}
        period = db.execute("SELECT count(*) minutes, sum(solar_samples>0) solar_minutes, sum(soc_bad_samples) bad_soc FROM microgrid_minute").fetchone()
    return {"checks": checks, "metadata": meta, "minutes": dict(period)}
