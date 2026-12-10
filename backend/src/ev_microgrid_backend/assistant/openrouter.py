"""Minimal OpenRouter streaming client using the OpenAI-compatible chat API."""

from __future__ import annotations

import json
import os
from collections.abc import AsyncIterator
from pathlib import Path

import httpx

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"


def _ensure_openrouter_env() -> None:
    if os.environ.get("OPENROUTER_API_KEY"):
        return
    for parent in Path(__file__).resolve().parents:
        env_file = parent / ".env"
        if not (env_file.is_file() and (parent / "compose.yaml").is_file()):
            continue
        for raw in env_file.read_text().splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = line.split("=", 1)
            name = name.strip()
            if name.startswith("OPENROUTER_") and name not in os.environ:
                os.environ[name] = value.strip().strip('"').strip("'")
        return


async def stream_chat(messages: list[dict], tools: list[dict], tool_choice: str = "auto") -> AsyncIterator[dict]:
    _ensure_openrouter_env()
    api_key = os.environ.get("OPENROUTER_API_KEY")
    if not api_key:
        raise RuntimeError("OpenRouter is not configured on the API service")
    payload = {
        "model": os.environ.get("OPENROUTER_MODEL", "openai/gpt-4o-mini"),
        "messages": messages,
        "tools": tools,
        "tool_choice": tool_choice,
        "stream": True,
        "temperature": 0.1,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "HTTP-Referer": "https://microgrid.34.18.119.111.sslip.io",
        "X-Title": "SOFIE Microgrid Assistant",
    }
    timeout = httpx.Timeout(75.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("POST", OPENROUTER_URL, json=payload, headers=headers) as response:
            if response.status_code >= 400:
                await response.aread()
                raise RuntimeError(f"OpenRouter returned HTTP {response.status_code}: {response.text[:300]}")
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    return
                if data:
                    yield json.loads(data)
