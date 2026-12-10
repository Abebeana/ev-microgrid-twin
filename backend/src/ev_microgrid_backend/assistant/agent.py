"""Tool-calling loop and server-sent events for grounded streaming answers."""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator

from fastapi.responses import StreamingResponse

from .contracts import AssistantRequest
from .openrouter import stream_chat
from .tools import TOOLS, ToolContext, execute_tool

log = logging.getLogger("ev_microgrid.assistant")
SYSTEM_PROMPT = """You are the SOFIE microgrid workbench assistant. Help users understand what happened and what the current page shows.

Use structured tools before answering anything about the current twin, including whether a value is measured, modeled, estimated, or missing. Never invent a value or hide missing data. Distinguish measured SOFIE values, PhysicsNeMo estimates, ERA5-derived modeled wind, and configured grid/tariff scenarios. MQTT carries a simulated historical source, not physical live telemetry. The assistant is read-only and cannot control equipment.

Answer in concise, readable Markdown. Use short bullets or a small table for comparisons. Include relevant source times and units. For scenario choices, consider cost together with unserved EV, curtailment, emissions, and risk; do not declare a winner from cost alone. If evidence is unavailable or runs use different windows, say so plainly. Match the user's language.
"""


def _event(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


def _messages(request: AssistantRequest) -> list[dict]:
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        *({"role": message.role, "content": message.content} for message in request.history),
        {"role": "user", "content": f"Current page: {request.path}\n\nQuestion: {request.question}"},
    ]


async def _generate(request: AssistantRequest) -> AsyncIterator[str]:
    messages = _messages(request)
    context = ToolContext(request.path, request.scenarios or {})
    try:
        for turn in range(4):
            tool_calls: dict[int, dict] = {}
            async for chunk in stream_chat(messages, TOOLS, "required" if turn == 0 else "auto"):
                for choice in chunk.get("choices", []):
                    delta = choice.get("delta", {})
                    content = delta.get("content")
                    if content:
                        yield _event("token", {"text": content})
                    for item in delta.get("tool_calls") or []:
                        index = item.get("index", 0)
                        call = tool_calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                        call["id"] = item.get("id") or call["id"]
                        function = item.get("function") or {}
                        call["name"] = function.get("name") or call["name"]
                        call["arguments"] += function.get("arguments") or ""
            if not tool_calls:
                yield _event("done", {})
                return
            ordered = [tool_calls[index] for index in sorted(tool_calls)]
            messages.append({
                "role": "assistant",
                "content": None,
                "tool_calls": [
                    {"id": call["id"], "type": "function", "function": {"name": call["name"], "arguments": call["arguments"]}}
                    for call in ordered
                ],
            })
            for call in ordered:
                yield _event("tool", {"name": call["name"], "status": "started"})
                try:
                    arguments = json.loads(call["arguments"] or "{}")
                    result = execute_tool(call["name"], arguments, context)
                except Exception as error:
                    result = {"error": str(error)}
                yield _event("tool", {"name": call["name"], "status": "completed"})
                messages.append({
                    "role": "tool",
                    "tool_call_id": call["id"],
                    "name": call["name"],
                    "content": json.dumps(result, default=str),
                })
        yield _event("error", {"message": "The assistant reached its tool-use limit before answering."})
    except Exception as error:
        log.exception("Assistant stream failed")
        yield _event("error", {"message": str(error)})


def stream_assistant(request: AssistantRequest) -> StreamingResponse:
    return StreamingResponse(
        _generate(request),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
