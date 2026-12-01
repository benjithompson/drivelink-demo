"""battery-insights-service stand-in (internal API, service in development).

Contract: vehicle-data/contracts/battery-insights/openapi.yaml. The values are the example files of the
contract; the conformance suite (quality-engineering/virtual-services/internal/conformance/) checks that
they stay the same. No state.
"""

from __future__ import annotations

import asyncio
import random
import re

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from .common import now_iso, problem, scenario

router = APIRouter()

EV_VIN = re.compile(r"^DLEV[A-Z0-9]{13}$")

READY = {
    "status": "READY",
    "stateOfHealthPct": 94,
    "fullChargeRangeMi": 296,
    "rangeConfidence": "HIGH",
    "degradationPctPerYear": 1.8,
    "modelVersion": "bi-1.3.0",
}
BAD_DATA = {
    "status": "READY",
    "stateOfHealthPct": 112,
    "fullChargeRangeMi": -12,
    "rangeConfidence": None,
    "degradationPctPerYear": -3.5,
    "computedAt": "2019-03-01T00:00:00Z",
    "modelVersion": "bi-1.3.0",
}
V2_PREVIEW = {
    "status": "READY",
    "sohPct": 94,
    "fullChargeRangeKm": 476,
    "rangeConfidence": "HIGH",
    "degradationPctPerYear": 1.8,
    "modelVersion": "bi-2.0.0-preview",
}


@router.get("/internal/vehicles/{vin}/battery-insights")
async def battery_insights(vin: str, request: Request):
    scn = scenario(request)
    settings = request.app.state.settings
    if scn == "insights-unavailable":
        return problem(request, 503, "UNAVAILABLE", "Service unavailable",
                       "Scenario insights-unavailable: battery-insights-service is not available.")
    if not EV_VIN.match(vin):
        return problem(request, 404, "NOT_FOUND", "Not found",
                       "No battery insights for this VIN. Only EVs have battery insights.")
    if scn == "insights-slow":
        lo = settings.insights_slow_min_ms
        await asyncio.sleep(random.randint(lo, max(lo, settings.insights_slow_max_ms)) / 1000)
    if scn == "insights-not-ready":
        return JSONResponse({"vin": vin, "status": "COMPUTING", "retryAfterS": 300}, status_code=202)
    if scn == "insights-bad-data":
        return {"vin": vin, **BAD_DATA}
    if scn == "insights-v2-preview":
        return {"vin": vin, **V2_PREVIEW, "computedAt": now_iso()}
    return {"vin": vin, **READY, "computedAt": now_iso()}
