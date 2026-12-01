"""TSP — Telematics Service Provider (ARCHITECTURE.md section 7.1)."""

from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from .common import now_iso, problem, scenario
from .state import SimState

router = APIRouter(prefix="/tsp/v1")

POWERTRAINS = {"EV", "ICE", "HYBRID"}
COMMAND_TYPES = {"LOCK", "UNLOCK", "START", "STOP", "HORN_LIGHTS", "LIGHTS", "CHARGE_START", "CHARGE_STOP"}
STATE_EFFECTS = {
    "LOCK": ("locked", True),
    "UNLOCK": ("locked", False),
    "START": ("engineOn", True),
    "STOP": ("engineOn", False),
}
# In these scenarios the command never succeeds, so the car state does not change.
NO_EFFECT_SCENARIOS = {"command-fails", "command-timeout"}
DEFAULT_LAT, DEFAULT_LON = 33.6189, -117.9298


def poll_result(scn: str, attempt: int) -> tuple[str, str | None]:
    """Status and reason of a command for poll number `attempt` (1-based)."""
    if scn == "command-timeout":
        return "PENDING", None
    if scn == "command-fails":
        return ("PENDING", None) if attempt <= 1 else ("FAILED", "DOOR_OPEN")
    if scn == "slow-vehicle":
        return ("PENDING", None) if attempt <= 8 else ("SUCCEEDED", None)
    if scn == "vehicle-asleep":
        if attempt <= 2:
            return "PENDING", "WAKING"
        if attempt <= 4:
            return "PENDING", None
        return "SUCCEEDED", None
    return ("PENDING", None) if attempt <= 2 else ("SUCCEEDED", None)


def _state(request: Request) -> SimState:
    return request.app.state.sim


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _pct(value: Any) -> bool:
    return _num(value) and 0 <= value <= 100


@router.post("/enrollments")
async def enroll(request: Request):
    try:
        body = await request.json()
    except ValueError:
        return problem(request, 400, "INVALID_REQUEST", "Body is not JSON")
    if not isinstance(body, dict):
        return problem(request, 400, "INVALID_REQUEST", "Body must be an object")
    vin = body.get("vin")
    powertrain = body.get("powertrain")
    if not isinstance(vin, str) or len(vin) != 17:
        return problem(request, 400, "INVALID_REQUEST", "vin must be a 17-character string")
    if powertrain not in POWERTRAINS:
        return problem(request, 400, "INVALID_REQUEST", "powertrain must be EV, ICE or HYBRID")
    electric = powertrain != "ICE"
    car = {
        "vin": vin,
        "powertrain": powertrain,
        "locked": bool(body.get("locked", True)),
        "engineOn": False,
        "batteryPct": body.get("batteryPct", 80 if electric else None),
        "rangeMi": body.get("rangeMi", 250 if electric else 350),
        "fuelPct": body.get("fuelPct", None if powertrain == "EV" else 60),
        "odometerMi": body.get("odometerMi", 0),
        "acTargetPct": body.get("acTargetPct", 80 if electric else None),
        "dcTargetPct": body.get("dcTargetPct", 90 if electric else None),
        "lat": body.get("lat", DEFAULT_LAT),
        "lon": body.get("lon", DEFAULT_LON),
        "enrollmentId": f"enr-{vin}",
        "enrolledAt": now_iso(),
    }
    _state(request).vehicles[vin] = car
    return JSONResponse({"vin": vin, "enrollmentId": car["enrollmentId"], "status": "ACTIVE"}, status_code=201)


@router.delete("/enrollments/{vin}")
async def unenroll(vin: str, request: Request):
    sim = _state(request)
    sim.vehicles.pop(vin, None)
    for cid in [c for c, cmd in sim.commands.items() if cmd["vin"] == vin]:
        del sim.commands[cid]
    return Response(status_code=204)


@router.get("/vehicles/{vin}/state")
async def vehicle_state(vin: str, request: Request):
    car = _state(request).vehicles.get(vin)
    if car is None:
        return problem(request, 404, "NOT_FOUND", "Vehicle is not enrolled", f"No enrollment for VIN {vin}")
    offline = scenario(request) == "vehicle-offline"
    return {
        "vin": car["vin"],
        "powertrain": car["powertrain"],
        "locked": car["locked"],
        "engineOn": car["engineOn"],
        "connectivity": "OFFLINE" if offline else "ONLINE",
        "batteryPct": car["batteryPct"],
        "rangeMi": car["rangeMi"],
        "fuelPct": car["fuelPct"],
        "odometerMi": car["odometerMi"],
        "acTargetPct": car["acTargetPct"],
        "dcTargetPct": car["dcTargetPct"],
        "lat": car["lat"],
        "lon": car["lon"],
        "capturedAt": now_iso(),
    }


@router.post("/vehicles/{vin}/commands")
async def send_command(vin: str, request: Request):
    sim = _state(request)
    car = sim.vehicles.get(vin)
    if car is None:
        return problem(request, 404, "NOT_FOUND", "Vehicle is not enrolled", f"No enrollment for VIN {vin}")
    scn = scenario(request)
    if scn == "vehicle-offline":
        return problem(request, 409, "VEHICLE_OFFLINE", "Vehicle is offline", "The vehicle does not answer.")
    try:
        body = await request.json()
    except ValueError:
        return problem(request, 400, "INVALID_REQUEST", "Body is not JSON")
    ctype = body.get("type") if isinstance(body, dict) else None
    if ctype not in COMMAND_TYPES:
        return problem(request, 400, "INVALID_REQUEST", "Unknown command type", f"type must be one of {sorted(COMMAND_TYPES)}")
    command_id = f"tsp-{secrets.token_hex(6)}"
    sim.commands[command_id] = {
        "tspCommandId": command_id,
        "vin": vin,
        "type": ctype,
        "params": body.get("params"),
        "scenario": scn,
        "createdAt": now_iso(),
        "polls": 0,
        "status": "QUEUED",
    }
    effect = STATE_EFFECTS.get(ctype)
    if effect and scn not in NO_EFFECT_SCENARIOS:
        car[effect[0]] = effect[1]
    return JSONResponse({"tspCommandId": command_id, "vin": vin, "type": ctype, "status": "QUEUED"}, status_code=202)


@router.get("/commands/{command_id}")
async def poll_command(command_id: str, request: Request):
    cmd = _state(request).commands.get(command_id)
    if cmd is None:
        return problem(request, 404, "NOT_FOUND", "Unknown command", f"No command {command_id}")
    cmd["polls"] += 1
    try:
        attempt = int(request.headers.get("x-poll-attempt", ""))
    except ValueError:
        attempt = cmd["polls"]
    attempt = max(attempt, 1)
    scn = scenario(request) or cmd["scenario"]
    status, reason = poll_result(scn, attempt)
    cmd["status"] = status
    out: dict[str, Any] = {"tspCommandId": command_id, "status": status}
    if reason:
        out["reason"] = reason
    return out


@router.put("/vehicles/{vin}/charge-limits")
async def charge_limits(vin: str, request: Request):
    car = _state(request).vehicles.get(vin)
    if car is None:
        return problem(request, 404, "NOT_FOUND", "Vehicle is not enrolled", f"No enrollment for VIN {vin}")
    try:
        body = await request.json()
    except ValueError:
        return problem(request, 400, "INVALID_REQUEST", "Body is not JSON")
    if not isinstance(body, dict) or not _pct(body.get("acTargetPct")) or not _pct(body.get("dcTargetPct")):
        return problem(request, 400, "INVALID_REQUEST", "acTargetPct and dcTargetPct must be numbers from 0 to 100")
    car["acTargetPct"] = body["acTargetPct"]
    car["dcTargetPct"] = body["dcTargetPct"]
    return {"acTargetPct": car["acTargetPct"], "dcTargetPct": car["dcTargetPct"]}
