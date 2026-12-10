"""Advisory scenario evaluation and locally saved runs."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ... import operations
from ...analytics import analysis

router = APIRouter(tags=["scenarios"])


@router.post("/api/scenarios/evaluate")
def evaluate_scenario(request: analysis.ScenarioInput):
    return analysis.evaluate(request)


class SaveScenarioRequest(BaseModel):
    scenario: analysis.ScenarioInput


@router.post("/api/scenarios/save")
def save_scenario(request: SaveScenarioRequest):
    result = analysis.evaluate(request.scenario)
    return operations.save_scenario(request.scenario.model_dump(), result, operations.LOCAL_ACTOR)


@router.get("/api/scenarios/saved")
def saved_scenarios():
    return operations.saved_scenarios()


@router.get("/api/scenarios/saved/{run_hash}")
def saved_scenario(run_hash: str):
    result = operations.saved_scenario(run_hash)
    if result is None:
        raise HTTPException(404, "Saved scenario not found")
    return result
