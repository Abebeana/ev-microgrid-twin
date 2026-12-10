"""Validated assistant request and conversation contracts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ConversationMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=6000)


class AssistantRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    path: str = Field(default="/", max_length=100)
    history: list[ConversationMessage] = Field(default_factory=list, max_length=8)
    scenarios: dict[str, dict] | None = None
