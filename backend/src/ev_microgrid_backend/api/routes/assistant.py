"""Streaming grounded-assistant endpoint."""

from __future__ import annotations

from fastapi import APIRouter

from ...assistant.agent import stream_assistant
from ...assistant.contracts import AssistantRequest

router = APIRouter(tags=["assistant"])


@router.post("/api/assistant/stream")
def assistant_stream(request: AssistantRequest):
    return stream_assistant(request)
