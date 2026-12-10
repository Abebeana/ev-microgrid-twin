"""Verified policy-evaluation HTTP endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from ...analytics import policy

router = APIRouter(tags=["reinforcement-learning"])


@router.get("/api/rl/experiment")
def rl_experiment():
    return policy.rl_experiment()
