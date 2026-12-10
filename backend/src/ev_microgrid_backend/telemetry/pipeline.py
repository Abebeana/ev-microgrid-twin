"""Build the indexed replay store from the read-only SOFIE JSON export."""

from __future__ import annotations

import hashlib
import json
import math
import os
import sqlite3
from collections import defaultdict
from pathlib import Path

from ..settings import SOURCE_CONTRACT, derived_path, load_site_config, raw_path
from .split_json import SplitJSON


SCHEMA_VERSION = "8"
# A broad per-system quality ceiling, not a certified equipment rating. The
# recorded powers are much smaller. Positive DC power tracks increasing
# per-system SoC in the source, so it means charging in this measured series.
BATTERY_DC_VALIDATION_MAX_KW = 18.0


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _missing(value: object) -> bool:
    return value is None or value == "None"


def _nullable(value: object) -> object | None:
    return None if _missing(value) else value


def _number(value: object) -> float | None:
    if _missing(value):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def build(source_path: Path | None = None, output_path: Path | None = None) -> dict:
    source_path = source_path or raw_path()
    if source_path.resolve() != raw_path().resolve():
        raise ValueError("SOFIE source path differs from the pinned JSON")
    output_path = output_path or derived_path()
    if output_path.resolve() == source_path.resolve():
        raise ValueError("Derived output must not overwrite the source JSON")
    config = load_site_config()
    if not source_path.is_file():
        raise FileNotFoundError(source_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = output_path.with_suffix(".building")
    temporary.unlink(missing_ok=True)
    source_hash = sha256(source_path)
    if source_hash != SOURCE_CONTRACT["sha256"]:
        raise ValueError("SOFIE source SHA-256 differs from the pinned JSON")
    target = sqlite3.connect(temporary)
    try:
        target.executescript("""
            PRAGMA journal_mode=OFF;
            PRAGMA synchronous=OFF;
            CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE microgrid_minute (
                raw_minute TEXT PRIMARY KEY, sample_count INTEGER NOT NULL,
                solar_kw REAL, solar_samples INTEGER NOT NULL,
                battery_soc_pct REAL,
                battery_1_dc_kw REAL, battery_1_dc_samples INTEGER NOT NULL,
                battery_1_dc_bad_samples INTEGER NOT NULL,
                battery_2_dc_kw REAL, battery_2_dc_samples INTEGER NOT NULL,
                battery_2_dc_bad_samples INTEGER NOT NULL,
                battery_temp_c REAL, p_sum_kw REAL,
                soc_bad_samples INTEGER NOT NULL, solar_bad_samples INTEGER NOT NULL
            );
            CREATE TABLE charger_minute (
                raw_minute TEXT NOT NULL, wallbox_id TEXT NOT NULL,
                power_kw REAL NOT NULL, sample_count INTEGER NOT NULL,
                last_raw_timestamp TEXT NOT NULL,
                PRIMARY KEY (raw_minute, wallbox_id)
            );
            CREATE INDEX charger_box_time ON charger_minute(wallbox_id, raw_minute);
            CREATE TABLE wallbox (
                id TEXT PRIMARY KEY, vendor TEXT, model TEXT, firmware TEXT
            );
            CREATE TABLE connector_event (
                connector_pk INTEGER NOT NULL, wallbox_id TEXT NOT NULL,
                raw_timestamp TEXT NOT NULL, status TEXT NOT NULL,
                error_code TEXT, PRIMARY KEY(connector_pk, raw_timestamp, status)
            );
            CREATE INDEX connector_event_time ON connector_event(raw_timestamp);
            CREATE INDEX connector_event_box_time ON connector_event(wallbox_id, raw_timestamp);
            CREATE TABLE charging_session (
                transaction_id INTEGER PRIMARY KEY, wallbox_id TEXT NOT NULL,
                start_raw TEXT NOT NULL, stop_raw TEXT,
                start_meter_raw REAL, stop_meter_raw REAL, stop_reason TEXT
            );
            CREATE INDEX charging_session_time ON charging_session(start_raw, stop_raw);
            CREATE TABLE quality_check (
                code TEXT PRIMARY KEY, count INTEGER NOT NULL, detail TEXT NOT NULL
            );
        """)
        with SplitJSON(source_path) as source:
            # The SCN table is documented but not yet used by the replay API.
            source.indices("scn_values", ("timestamp", "SCN_L1", "SCN_L2", "SCN_L3"))
            box = source.indices("charge_box", ("charge_box_id", "charge_point_vendor", "charge_point_model", "fw_version"))
            target.executemany("INSERT INTO wallbox VALUES (?,?,?,?)", (
                (row[box["charge_box_id"]], _nullable(row[box["charge_point_vendor"]]),
                 _nullable(row[box["charge_point_model"]]), _nullable(row[box["fw_version"]]))
                for row in source.rows("charge_box")
            ))
            connector = source.indices("connector", ("connector_pk", "charge_box_id", "connector_id"))
            connectors = {int(row[connector["connector_pk"]]): row[connector["charge_box_id"]]
                          for row in source.rows("connector") if row[connector["connector_id"]] == 1}
            if not connectors:
                raise ValueError("No SOFIE charging connectors found")

            logging = source.indices("logging", (
                "timestamp", "p_actual", "bat_soc", "bat_temp", "P_sum",
                "SBHS_1_bat_P", "SBHS_2_bat_P",
            ))
            first_raw = last_raw = minute = group = None
            missing_solar = 0
            missing_battery_1_dc = missing_battery_2_dc = 0
            microgrid_batch = []

            def flush_minute() -> None:
                if group is None:
                    return
                (count, solar_sum, solar_n, soc_sum, soc_n, temp_sum, temp_n,
                 power_sum, power_n, bad_soc, bad_solar,
                 battery_1_sum, battery_1_n, battery_1_bad,
                 battery_2_sum, battery_2_n, battery_2_bad) = group
                microgrid_batch.append((
                    minute, count, solar_sum / solar_n / 1000 if solar_n else None, solar_n,
                    soc_sum / soc_n if soc_n else None,
                    battery_1_sum / battery_1_n / 1000 if battery_1_n else None,
                    battery_1_n, battery_1_bad,
                    battery_2_sum / battery_2_n / 1000 if battery_2_n else None,
                    battery_2_n, battery_2_bad,
                    temp_sum / temp_n / 10 if temp_n else None,
                    power_sum / power_n * 0.01 if power_n else None, bad_soc, bad_solar,
                ))
                if len(microgrid_batch) >= 10_000:
                    target.executemany("INSERT INTO microgrid_minute VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", microgrid_batch)
                    microgrid_batch.clear()

            for row in source.rows("logging"):
                stamp = row[logging["timestamp"]]
                if not isinstance(stamp, str) or len(stamp) < 19:
                    raise ValueError("Invalid logging timestamp")
                first_raw = stamp if first_raw is None else min(first_raw, stamp)
                last_raw = stamp if last_raw is None else max(last_raw, stamp)
                row_minute = stamp[:16]
                if minute != row_minute:
                    if minute is not None and row_minute < minute:
                        raise ValueError("SOFIE logging rows must be ordered by timestamp")
                    flush_minute()
                    minute = row_minute
                    group = [0, 0.0, 0, 0.0, 0, 0.0, 0, 0.0, 0, 0, 0,
                             0.0, 0, 0, 0.0, 0, 0]
                assert group is not None
                group[0] += 1
                solar_raw = row[logging["p_actual"]]
                solar = _number(solar_raw)
                if _missing(solar_raw):
                    missing_solar += 1
                elif solar is None or not 0 <= solar <= config.solar_validation_max_kw * 1000:
                    group[10] += 1
                else:
                    group[1] += solar
                    group[2] += 1
                soc_raw = row[logging["bat_soc"]]
                soc = _number(soc_raw)
                if not _missing(soc_raw) and (soc is None or not 0 <= soc <= 100):
                    group[9] += 1
                elif soc is not None:
                    group[3] += soc
                    group[4] += 1
                for column, sum_index, count_index, bad_index in (
                    ("SBHS_1_bat_P", 11, 12, 13),
                    ("SBHS_2_bat_P", 14, 15, 16),
                ):
                    raw_battery_power = row[logging[column]]
                    if _missing(raw_battery_power):
                        if column == "SBHS_1_bat_P":
                            missing_battery_1_dc += 1
                        else:
                            missing_battery_2_dc += 1
                        continue
                    battery_power = _number(raw_battery_power)
                    if (battery_power is None or
                            abs(battery_power) > BATTERY_DC_VALIDATION_MAX_KW * 1000):
                        group[bad_index] += 1
                        continue
                    group[sum_index] += battery_power
                    group[count_index] += 1
                temperature = _number(row[logging["bat_temp"]])
                if temperature is not None and config.battery_temperature_min_c * 10 <= temperature <= config.battery_temperature_max_c * 10:
                    group[5] += temperature
                    group[6] += 1
                p_sum = _number(row[logging["P_sum"]])
                if p_sum is not None:
                    group[7] += p_sum
                    group[8] += 1
            flush_minute()
            if first_raw is None:
                raise ValueError("SOFIE logging table is empty")
            if microgrid_batch:
                target.executemany("INSERT INTO microgrid_minute VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", microgrid_batch)

            meter = source.indices("connector_meter_value", ("connector_pk", "value_timestamp", "value", "measurand", "unit"))
            readings: dict[tuple[str, str], list] = defaultdict(lambda: [0.0, 0, ""])
            invalid_power = 0
            for row in source.rows("connector_meter_value"):
                box_id = connectors.get(row[meter["connector_pk"]])
                if box_id is None or row[meter["measurand"]] != "Power.Active.Import" or row[meter["unit"]] != "W":
                    continue
                watts = _number(row[meter["value"]])
                if watts is None or not 0 <= watts <= config.charger_validation_max_kw * 1000:
                    invalid_power += 1
                    continue
                stamp = row[meter["value_timestamp"]]
                if not isinstance(stamp, str) or len(stamp) < 19:
                    raise ValueError("Invalid charger timestamp")
                key = (stamp[:16], box_id)
                reading = readings[key]
                reading[0] += watts
                reading[1] += 1
                reading[2] = max(reading[2], stamp)
            target.executemany("INSERT INTO charger_minute VALUES (?,?,?,?,?)", (
                (minute, box_id, total / count / 1000, count, last)
                for (minute, box_id), (total, count, last) in readings.items()
            ))
            del readings

            status = source.indices("connector_status", ("connector_pk", "status_timestamp", "status", "error_code"))
            target.executemany("INSERT OR IGNORE INTO connector_event VALUES (?,?,?,?,?)", (
                (row[status["connector_pk"]], connectors[row[status["connector_pk"]]],
                 row[status["status_timestamp"]], row[status["status"]], _nullable(row[status["error_code"]]))
                for row in source.rows("connector_status") if row[status["connector_pk"]] in connectors
            ))

            stop = source.indices("transaction_stop", ("transaction_pk", "stop_timestamp", "stop_value", "stop_reason"))
            stops = {}
            stop_count = 0
            for row in source.rows("transaction_stop"):
                stop_count += 1
                transaction = int(row[stop["transaction_pk"]])
                stamp = row[stop["stop_timestamp"]]
                if transaction not in stops or stamp >= stops[transaction][0]:
                    stops[transaction] = (stamp, _number(row[stop["stop_value"]]), _nullable(row[stop["stop_reason"]]))
            start = source.indices("transaction_start", ("transaction_pk", "connector_pk", "start_timestamp", "start_value"))
            sessions = []
            start_ids = set()
            for row in source.rows("transaction_start"):
                if row[start["connector_pk"]] not in connectors:
                    continue
                transaction = int(row[start["transaction_pk"]])
                start_ids.add(transaction)
                ending = stops.get(transaction)
                sessions.append((transaction, connectors[row[start["connector_pk"]]],
                                 row[start["start_timestamp"]], ending[0] if ending else None,
                                 _number(row[start["start_value"]]), ending[1] if ending else None,
                                 ending[2] if ending else None))
            target.executemany("INSERT OR REPLACE INTO charging_session VALUES (?,?,?,?,?,?,?)", sessions)

        checks = [
            ("invalid_charger_power", invalid_power, f"Power.Active.Import outside 0–{config.charger_validation_max_kw:g} kW or nonnumeric"),
            ("invalid_solar_power", target.execute("SELECT coalesce(sum(solar_bad_samples),0) FROM microgrid_minute").fetchone()[0], f"p_actual outside 0–{config.solar_validation_max_kw:g} kW or nonnumeric"),
            ("invalid_battery_soc", target.execute("SELECT coalesce(sum(soc_bad_samples),0) FROM microgrid_minute").fetchone()[0], "bat_soc outside 0–100% or nonnumeric"),
            ("invalid_battery_1_dc_power", target.execute("SELECT coalesce(sum(battery_1_dc_bad_samples),0) FROM microgrid_minute").fetchone()[0], f"SBHS_1_bat_P outside ±{BATTERY_DC_VALIDATION_MAX_KW:g} kW or nonnumeric"),
            ("invalid_battery_2_dc_power", target.execute("SELECT coalesce(sum(battery_2_dc_bad_samples),0) FROM microgrid_minute").fetchone()[0], f"SBHS_2_bat_P outside ±{BATTERY_DC_VALIDATION_MAX_KW:g} kW or nonnumeric"),
            ("missing_battery_1_dc_samples", missing_battery_1_dc, "Null or JSON 'None' in SBHS_1_bat_P remains unknown"),
            ("missing_battery_2_dc_samples", missing_battery_2_dc, "Null or JSON 'None' in SBHS_2_bat_P remains unknown"),
            ("missing_solar_samples", missing_solar, "Null or JSON 'None' is unknown; nighttime gaps are not converted to zero"),
            ("open_sessions", target.execute("SELECT count(*) FROM charging_session WHERE stop_raw IS NULL").fetchone()[0], "Starts with no matching stop in this file"),
            ("duplicate_stop_ids", stop_count - len(stops), "Latest stop timestamp retained per transaction ID"),
            ("unmatched_stop_ids", len(stops.keys() - start_ids), "Stops without a start in this JSON period; no session is invented"),
        ]
        target.executemany("INSERT INTO quality_check VALUES (?,?,?)", checks)
        metadata = {
            "schema_version": SCHEMA_VERSION,
            "battery_dc_power_sign": "positive_means_charging_empirically_verified_against_per_system_soc",
            "battery_dc_power_validation_max_kw": BATTERY_DC_VALIDATION_MAX_KW,
            "source_sha256": source_hash,
            "source_filename": source_path.name,
            "source_timezone_interpretation": config.source_timestamp_timezone,
            "source_timezone_evidence": config.source_timezone_evidence,
            "site_timezone": config.site_timezone,
            "first_raw": first_raw,
            "last_raw": last_raw,
            "wallbox_count": target.execute("SELECT count(*) FROM wallbox").fetchone()[0],
            "microgrid_minutes": target.execute("SELECT count(*) FROM microgrid_minute").fetchone()[0],
            "charger_minutes": target.execute("SELECT count(*) FROM charger_minute").fetchone()[0],
        }
        target.executemany("INSERT INTO metadata VALUES (?,?)", ((key, str(value)) for key, value in metadata.items()))
        target.commit()
        target.close()
        os.replace(temporary, output_path)
        return {**metadata, "quality": {code: count for code, count, _ in checks}}
    except Exception:
        target.close()
        temporary.unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    print(json.dumps(build(), indent=2))
