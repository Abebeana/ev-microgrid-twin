"""Application entry point, lifecycle, and cross-cutting HTTP middleware."""

from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .api.router import router
from . import operations
from .telemetry import demo_stream, replay

log = logging.getLogger("ev_microgrid.api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    operations.migrate()
    if demo_stream.stream.graph_store is not None:
        demo_stream.stream.graph_store.verify_connectivity()
    if os.environ.get("TWIN_MQTT_HOST"):
        source = replay.site()
        demo_stream.start_subscriber(
            {box["id"] for box in source["wallboxes"]},
            (source["metadata"]["first_raw"][:16], source["metadata"]["last_raw"][:16]),
        )
    log.info("SOFIE API started with historical replay and optional simulated MQTT stream")
    try:
        yield
    finally:
        demo_stream.stop_subscriber()
        if demo_stream.stream.graph_store is not None:
            demo_stream.stream.graph_store.close()


async def log_errors(request: Request, call_next):
    try:
        return await call_next(request)
    except Exception:
        log.exception("Request failed: %s %s", request.method, request.url.path)
        raise


def create_app() -> FastAPI:
    application = FastAPI(title="SOFIE EV Microgrid Twin", version="1.0.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    application.middleware("http")(log_errors)
    application.include_router(router)
    return application


app = create_app()
