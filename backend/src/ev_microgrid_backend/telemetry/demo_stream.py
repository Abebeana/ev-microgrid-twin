"""Validated MQTT state for the live twin, with one-time historical window hydration."""

from __future__ import annotations

import json
import logging
import os
from collections import deque
from datetime import datetime, timezone
from threading import Lock
from uuid import UUID

import paho.mqtt.client as mqtt
import networkx as nx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from ..settings import load_site_config
from .graph_store import Neo4jGraphStore

TOPIC = "twin/SOFIE/demo/telemetry"
ROLLING_FRAMES = 289
log = logging.getLogger("ev_microgrid.stream")


class ChargerReading(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=80)
    power_kw: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    status: str = Field(min_length=1, max_length=40)
    status_stale: bool = False
    vendor: str | None = None
    model: str | None = None
    firmware: str | None = None
    power_sample_count: int = Field(default=0, ge=0)
    power_raw_time: str | None = None
    error_code: str | None = None


class TelemetryFrame(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: str = Field(pattern="^sofie-historical-demo$")
    run_id: UUID
    sequence: int = Field(ge=0)
    recorded_at: datetime
    emitted_at: datetime
    solar_kw: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    solar_samples: int = Field(default=0, ge=0)
    battery_soc_pct: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    battery_temp_c: float | None = Field(default=None, ge=-50, le=150, allow_inf_nan=False)
    p_sum_kw: float | None = Field(default=None, ge=-1000, le=1000, allow_inf_nan=False)
    active_sessions: int = Field(default=0, ge=0)
    wind_kw: float = Field(ge=0, le=100, allow_inf_nan=False)
    wind_speed_mps: float = Field(ge=0, le=60, allow_inf_nan=False)
    grid_import_kw: float = Field(ge=0, le=1000, allow_inf_nan=False)
    grid_export_kw: float = Field(ge=0, le=1000, allow_inf_nan=False)
    buy_eur_per_kwh: float = Field(ge=0, le=10, allow_inf_nan=False)
    sell_eur_per_kwh: float = Field(default=0.08, ge=0, le=10, allow_inf_nan=False)
    tariff_period: str = Field(default="configured", max_length=80)
    grid_carbon_kg_per_kwh: float = Field(ge=0, le=5, allow_inf_nan=False)
    wallboxes: list[ChargerReading] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def check_frame(self):
        if self.recorded_at.tzinfo is not None or self.emitted_at.tzinfo is None:
            raise ValueError("recorded_at must be unzoned source time and emitted_at must be timezone-aware")
        ids = [box.id for box in self.wallboxes]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate wallbox id")
        return self


class DemoStream:
    def __init__(self, hydrate_initial: bool = True, graph_store: Neo4jGraphStore | None = None):
        self.lock = Lock()
        self.hydrate_initial = hydrate_initial
        self.hydrated = False
        self.hydration_error: str | None = None
        self.broker_connected = False
        self.accepted = 0
        self.rejected = 0
        self.last_error: str | None = None
        self.graph_write_failures = 0
        self.graph_last_error: str | None = None
        self.latest: dict | None = None
        self.history: deque[dict] = deque(maxlen=ROLLING_FRAMES)
        self.alarms: list[dict] = []
        self.sessions: list[dict] = []
        self.changes = {"changed": False, "solar_delta_kw": None, "ev_delta_kw": None,
                        "battery_soc_delta_pct": None, "previous_raw_time": None}
        self.graph = nx.DiGraph()
        self.graph_store = graph_store

    @staticmethod
    def _delta(current: float | None, previous: float | None) -> float | None:
        return round(current - previous, 4) if current is not None and previous is not None else None

    def _snapshot(self, frame: TelemetryFrame, record: dict) -> dict:
        from . import replay

        config = load_site_config()
        raw = frame.recorded_at.strftime("%Y-%m-%d %H:%M")
        observed = [box.power_kw for box in frame.wallboxes if box.power_kw is not None]
        ev_kw = sum(observed) if observed else None
        solar = frame.solar_kw
        renewable = round((solar or 0.0) + frame.wind_kw, 4)
        demand = ev_kw or 0.0
        net = demand - renewable
        imported = frame.grid_import_kw
        exported = frame.grid_export_kw
        rated = config.wind_model["rated_power_kw"]
        wallboxes = []
        for box in frame.wallboxes:
            item = box.model_dump(mode="json")
            power_raw = item["power_raw_time"] or (raw if item["power_kw"] is not None else None)
            item.update({
                "power_raw_time": power_raw,
                "power_site_time": replay.site_time(power_raw, config) if power_raw else None,
                "status_site_time": replay.site_time(raw, config),
            })
            wallboxes.append(item)
        return {
            **record,
            "mode": "live_mqtt_telemetry",
            "raw_time": raw,
            "site_time": replay.site_time(raw, config),
            "source_timezone_interpretation": config.source_timestamp_timezone,
            "solar_samples": frame.solar_samples or (1 if solar is not None else 0),
            "p_sum_kw": frame.p_sum_kw,
            "observed_charging_kw": ev_kw,
            "observed_wallboxes": len(observed),
            "active_sessions": frame.active_sessions,
            "total_wallboxes": len(wallboxes),
            "wallboxes": wallboxes,
            "wind_capacity_factor_pct": round(frame.wind_kw / rated * 100, 2),
            "wind_provenance": "MQTT modeled turbine output",
            "renewable_supply_kw": renewable,
            "grid_net_kw": round(imported - exported, 4),
            "grid_frequency_hz": 50.0,
            "grid_voltage_kv": 0.4,
            "grid_status": "importing" if imported > 0.01 else "exporting" if exported > 0.01 else "balanced",
            "renewable_curtailment_kw": round(max(renewable - demand - exported, 0.0), 4),
            "renewable_self_sufficiency_pct": round(min(renewable, demand) / demand * 100, 2) if demand else 100.0,
            "grid_carbon_kg_per_h": round(imported * frame.grid_carbon_kg_per_kwh, 4),
            "energy_cost_eur_per_h": round(imported * frame.buy_eur_per_kwh - exported * frame.sell_eur_per_kwh, 4),
            "balance_complete": solar is not None and ev_kw is not None and abs(net - (imported - exported)) < 0.01,
            "model_provenance": "Latest MQTT measurements with explicitly modeled wind, tariff, carbon, and grid values",
            "unavailable": {
                "on_site_weather": "No measured weather source; wind remains a modeled MQTT signal",
                "external_forecast": "Short horizons use trained estimates and persistence; no issued weather forecast",
                "live_grid_meter": "Grid exchange is modeled, not measured",
            },
        }

    def _hydrate(self, raw: str, known_wallboxes: set[str]) -> None:
        if self.hydrated:
            return
        try:
            from . import replay

            at = "raw:" + raw.replace(" ", "T")
            initial = replay.trend(at, 72)
            charger_histories = {
                box_id: {row["raw_time"]: row["power_kw"] for row in replay.charger_trend(box_id, at, 72)}
                for box_id in sorted(known_wallboxes)
            }
            for point in initial["points"]:
                point["wallboxes"] = [
                    {"id": box_id, "power_kw": charger_histories[box_id].get(point["raw_time"]),
                     "status": "Unknown", "status_stale": True}
                    for box_id in sorted(known_wallboxes)
                ]
            self.history.extend(initial["points"])
            self.sessions = replay.sessions(at)
            self.alarms = replay.alarms(at)
            self.hydrated = True
            self.hydration_error = None
        except Exception as error:
            self.hydration_error = str(error)
            log.warning("Initial rolling-window hydration failed; continuing from MQTT only: %s", error)

    def _append_live_alarms(self, snapshot: dict, previous: dict | None) -> None:
        from . import replay

        config = load_site_config()
        raw = snapshot["raw_time"]
        low = snapshot["battery_soc_pct"] is not None and snapshot["battery_soc_pct"] < config.battery_low_soc_alarm_pct
        hot = snapshot["battery_temp_c"] is not None and snapshot["battery_temp_c"] > config.battery_high_temp_alarm_c
        was_low = previous and previous.get("battery_soc_pct") is not None and previous["battery_soc_pct"] < config.battery_low_soc_alarm_pct
        was_hot = previous and previous.get("battery_temp_c") is not None and previous["battery_temp_c"] > config.battery_high_temp_alarm_c
        candidates = []
        if low and not was_low:
            candidates.append(("LOW_SOC", "BESS", f"battery_soc_pct crossed threshold: {snapshot['battery_soc_pct']:.1f} (limit {config.battery_low_soc_alarm_pct:g})", "MQTT battery_soc_pct"))
        if hot and not was_hot:
            candidates.append(("BAT_TEMP", "BESS", f"battery_temp_c crossed threshold: {snapshot['battery_temp_c']:.1f} (limit {config.battery_high_temp_alarm_c:g})", "MQTT battery_temp_c"))
        previous_boxes = {box["id"]: box for box in (previous or {}).get("wallboxes", [])}
        for box in snapshot["wallboxes"]:
            fault = box["status"] == "Faulted" and not box["status_stale"]
            was_fault = previous_boxes.get(box["id"], {}).get("status") == "Faulted"
            if fault and not was_fault:
                candidates.append((box["id"], box["id"], f"Faulted · {box.get('error_code') or 'MQTT status event'}", "MQTT connector_status"))
        for code, asset, message, provenance in candidates:
            alarm_id = f"{code}:{raw}"
            if not any(alarm["id"] == alarm_id for alarm in self.alarms):
                self.alarms.append({"id": alarm_id, "asset_id": asset, "severity": "warning", "message": message,
                                    "raw_time": raw, "site_time": replay.site_time(raw, config), "provenance": provenance,
                                    "acknowledgement": None})
        self.alarms = sorted(self.alarms, key=lambda alarm: alarm["raw_time"], reverse=True)[:200]

    def ingest(self, payload: bytes, known_wallboxes: set[str], source_window: tuple[str, str] | None = None) -> bool:
        try:
            frame = TelemetryFrame.model_validate_json(payload)
            if {box.id for box in frame.wallboxes} != known_wallboxes:
                raise ValueError("wallbox inventory differs from SOFIE source")
            recorded = frame.recorded_at.strftime("%Y-%m-%d %H:%M")
            if source_window and not source_window[0] <= recorded <= source_window[1]:
                raise ValueError("recorded timestamp is outside the SOFIE source window")
            with self.lock:
                if self.latest and str(frame.run_id) == self.latest["run_id"] and frame.sequence <= self.latest["sequence"]:
                    raise ValueError("sequence is not newer than the last accepted frame")
                if self.hydrate_initial:
                    self._hydrate(recorded, known_wallboxes)
                observed = [box.power_kw for box in frame.wallboxes if box.power_kw is not None]
                ev_kw = sum(observed) if observed else None
                config = load_site_config()
                alerts = []
                if frame.battery_soc_pct is not None and frame.battery_soc_pct < config.battery_low_soc_alarm_pct:
                    alerts.append("Battery below configured SoC threshold")
                if frame.battery_temp_c is not None and frame.battery_temp_c > config.battery_high_temp_alarm_c:
                    alerts.append("Battery above configured temperature threshold")
                for box in frame.wallboxes:
                    if box.status == "Faulted" and not box.status_stale:
                        alerts.append(f"{box.id} reported a fault")
                if len(observed) < len(frame.wallboxes):
                    alerts.append(f"Only {len(observed)}/{len(frame.wallboxes)} wallboxes reported power")
                record = frame.model_dump(mode="json")
                record.update({"observed_ev_kw": ev_kw, "reporting_wallboxes": len(observed),
                               "pv_minus_observed_ev_kw": frame.solar_kw - ev_kw if frame.solar_kw is not None and ev_kw is not None else None,
                               "alerts": alerts, "received_at": datetime.now(timezone.utc).isoformat()})
                snapshot = self._snapshot(frame, record)
                candidate_graph = self._build_graph(snapshot, config)
                if self.graph_store is not None:
                    try:
                        self.graph_store.replace(candidate_graph)
                    except Exception as error:
                        self.graph_write_failures += 1
                        self.graph_last_error = str(error).splitlines()[0]
                        log.exception("Neo4j graph update failed; MQTT frame was not accepted")
                        return False
                previous = self.latest
                self._append_live_alarms(snapshot, previous)
                self.changes = {
                    "changed": bool(previous and (snapshot["raw_time"] != previous["raw_time"])),
                    "solar_delta_kw": self._delta(snapshot["solar_kw"], previous.get("solar_kw") if previous else None),
                    "ev_delta_kw": self._delta(ev_kw, previous.get("observed_charging_kw") if previous else None),
                    "battery_soc_delta_pct": self._delta(snapshot["battery_soc_pct"], previous.get("battery_soc_pct") if previous else None),
                    "previous_raw_time": previous.get("raw_time") if previous else None,
                }
                self.latest = snapshot
                self.graph = candidate_graph
                self.accepted += 1
                self.last_error = None
                self.graph_last_error = None
                if self.history and self.history[-1].get("raw_time") == snapshot["raw_time"]:
                    self.history.pop()
                self.history.append(snapshot)
            return True
        except (ValidationError, ValueError, json.JSONDecodeError) as error:
            with self.lock:
                self.rejected += 1
                self.last_error = str(error).splitlines()[0]
            return False

    def _build_graph(self, record: dict, config) -> nx.DiGraph:
        graph = nx.DiGraph()
        graph.add_node("site:SOFIE", kind="site", name=config.site_name)
        graph.add_node("sample:latest", kind="telemetry_sample", recorded_at=record["recorded_at"],
                       received_at=record["received_at"])
        graph.add_edge("site:SOFIE", "sample:latest", relation="HAS_SAMPLE")
        box_by_id = {box["id"]: box for box in record["wallboxes"]}
        bus_id = next(asset.id for asset in config.assets if asset.kind == "bus")
        asset_counts = {kind: sum(asset.kind == kind for asset in config.assets) for kind in ("solar", "wind", "battery", "grid")}
        for asset in config.assets:
            node_id = f"asset:{asset.id}"
            value = record["solar_kw"] if asset.kind == "solar" and asset_counts["solar"] == 1 \
                else record["wind_kw"] if asset.kind == "wind" and asset_counts["wind"] == 1 \
                else record["battery_soc_pct"] if asset.kind == "battery" and asset_counts["battery"] == 1 \
                else record["grid_import_kw"] - record["grid_export_kw"] if asset.kind == "grid" and asset_counts["grid"] == 1 else None
            graph.add_node(node_id, kind=asset.kind, name=asset.name, value=value)
            graph.add_edge("site:SOFIE", node_id, relation="HAS_ASSET")
            graph.add_edge(node_id, "sample:latest", relation="OBSERVED_IN")
            if asset.connected_to:
                graph.add_edge(node_id, f"asset:{asset.connected_to}", relation="CONNECTED_TO")
        for box_id, box in box_by_id.items():
            node_id = f"wallbox:{box_id}"
            graph.add_node(node_id, kind="charger", name=box_id, value=box["power_kw"], status=box["status"])
            graph.add_edge("site:SOFIE", node_id, relation="HAS_ASSET")
            graph.add_edge(f"asset:{bus_id}", node_id, relation="CONNECTED_TO")
            graph.add_edge(node_id, "sample:latest", relation="OBSERVED_IN")
        for index, alert in enumerate(record["alerts"]):
            node_id = f"alert:{index}"
            graph.add_node(node_id, kind="alert", name=alert)
            graph.add_edge("sample:latest", node_id, relation="RAISED")
        return graph

    def graph_status(self) -> dict:
        if self.graph_store is not None:
            return self.graph_store.status()
        with self.lock:
            return {"mode": "simulated_live_stream", "store": "NetworkX in memory",
                    "nodes": [{"id": node_id, **properties} for node_id, properties in self.graph.nodes(data=True)],
                    "edges": [{"source": source, "target": target, **properties}
                              for source, target, properties in self.graph.edges(data=True)]}

    def status(self) -> dict:
        with self.lock:
            latest = self.latest.copy() if self.latest else None
            age = max(0, (datetime.now(timezone.utc) - datetime.fromisoformat(latest["received_at"])).total_seconds()) if latest else None
            return {"mode": "simulated_live_stream", "presentation_mode": "live_mqtt", "topic": TOPIC,
                    "broker_connected": self.broker_connected, "fresh": bool(self.broker_connected and age is not None and age < 10),
                    "age_seconds": round(age, 1) if age is not None else None,
                    "accepted": self.accepted, "rejected": self.rejected, "last_error": self.last_error,
                    "graph_store": "Neo4j" if self.graph_store is not None else "NetworkX in memory",
                    "graph_write_failures": self.graph_write_failures, "graph_last_error": self.graph_last_error,
                    "history_hours": 72, "initial_window_hydrated": self.hydrated,
                    "hydration_error": self.hydration_error, "latest": latest, "history": list(self.history),
                    "alarms": list(self.alarms), "sessions": list(self.sessions), "changes": self.changes.copy()}


stream = DemoStream(graph_store=Neo4jGraphStore.from_environment())
client: mqtt.Client | None = None


def start_subscriber(known_wallboxes: set[str], source_window: tuple[str, str]) -> None:
    global client
    host = os.environ.get("TWIN_MQTT_HOST")
    if not host:
        return
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="sofie-twin-api")

    def on_connect(_client, _userdata, _flags, reason_code, _properties):
        with stream.lock:
            stream.broker_connected = not reason_code.is_failure
        if not reason_code.is_failure:
            _client.subscribe(TOPIC, qos=1)

    def on_disconnect(_client, _userdata, _flags, _reason_code, _properties):
        with stream.lock:
            stream.broker_connected = False

    def on_message(_client, _userdata, message):
        stream.ingest(message.payload, known_wallboxes, source_window)

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.connect_async(host, int(os.environ.get("TWIN_MQTT_PORT", "1883")), keepalive=30)
    client.loop_start()


def stop_subscriber() -> None:
    global client
    if client is not None:
        client.disconnect()
        client.loop_stop()
        client = None
    with stream.lock:
        stream.broker_connected = False
