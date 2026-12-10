"""Publish a time-compressed SOFIE replay through MQTT for classroom demonstration."""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import paho.mqtt.client as mqtt

from . import replay
from .demo_stream import TOPIC


def make_frame(snapshot: dict, recorded_at: datetime, run_id: str, sequence: int) -> dict:
    return {"source": "sofie-historical-demo", "run_id": run_id, "sequence": sequence,
            "recorded_at": recorded_at.isoformat(timespec="minutes"),
            "emitted_at": datetime.now(timezone.utc).isoformat(),
            "solar_kw": snapshot["solar_kw"], "solar_samples": snapshot["solar_samples"],
            "battery_soc_pct": snapshot["battery_soc_pct"], "battery_temp_c": snapshot["battery_temp_c"],
            "p_sum_kw": snapshot["p_sum_kw"], "active_sessions": snapshot["active_sessions"],
            "wind_kw": snapshot["wind_kw"], "wind_speed_mps": snapshot["wind_speed_mps"],
            "grid_import_kw": snapshot["grid_import_kw"], "grid_export_kw": snapshot["grid_export_kw"],
            "buy_eur_per_kwh": snapshot["buy_eur_per_kwh"], "sell_eur_per_kwh": snapshot["sell_eur_per_kwh"],
            "tariff_period": snapshot["tariff_period"], "grid_carbon_kg_per_kwh": snapshot["grid_carbon_kg_per_kwh"],
            "wallboxes": [{"id": box["id"], "vendor": box["vendor"], "model": box["model"],
                           "firmware": box["firmware"], "power_kw": box["power_kw"],
                           "power_sample_count": box["power_sample_count"], "power_raw_time": box["power_raw_time"],
                           "status": box["status"], "status_stale": box["status_stale"], "error_code": box["error_code"]}
                          for box in snapshot["wallboxes"]]}


def _wait_until_connected(client: mqtt.Client) -> None:
    while not client.is_connected():
        time.sleep(0.1)


def next_source_time(current: datetime, last: datetime, first: datetime) -> datetime:
    candidate = current + timedelta(minutes=15)
    return candidate if candidate <= last else first


def run() -> None:
    site = replay.site()
    first = datetime.fromisoformat(site["default_raw"])
    last = datetime.fromisoformat(site["metadata"]["last_raw"][:16])
    current = first
    interval = max(0.5, float(os.environ.get("TWIN_DEMO_INTERVAL_SECONDS", "3")))
    host = os.environ.get("TWIN_MQTT_HOST", "mqtt")
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="sofie-demo-publisher")
    client.loop_start()
    while True:
        try:
            client.connect(host, int(os.environ.get("TWIN_MQTT_PORT", "1883")), keepalive=30)
            _wait_until_connected(client)
            break
        except OSError:
            time.sleep(2)
    run_id = str(uuid4())
    sequence = 0
    try:
        while True:
            snapshot = replay.snapshot("raw:" + current.isoformat(timespec="minutes"))
            payload = make_frame(snapshot, current, run_id, sequence)
            while True:
                _wait_until_connected(client)
                try:
                    client.publish(TOPIC, json.dumps(payload, allow_nan=False), qos=1).wait_for_publish()
                    break
                except RuntimeError:
                    time.sleep(1)
            sequence += 1
            current = next_source_time(current, last, first)
            time.sleep(interval)
    finally:
        client.disconnect()
        client.loop_stop()


if __name__ == "__main__":
    run()
