"""The baseline pack: fixed ids that match the contract examples (ARCHITECTURE.md section 6).

The vehicle and alert data come from copies of the public contract examples in app/data/
(api-platform/contracts/mobile-api/examples/listVehicles/200.default.json and listAlerts/200.default.json).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .ids import BASELINE_PACK_ID

DATA = Path(__file__).resolve().parent / "data"

BASELINE_USER_ID = "usr-1001"
BASELINE_TRIPS = 3  # listTrips/200.default.json has 3 trips

# Live state from getVehicleStatus/200.default*.json and getVehicleLocation/200.default*.json.
INITIAL_STATE = {
    "DLEV26AURA0000101": {"locked": True, "batteryPct": 72, "rangeMi": 226, "odometerMi": 18452,
                          "lat": 33.6189, "lon": -117.9298},
    "DLGS25SLACE000202": {"locked": True, "fuelPct": 62, "rangeMi": 318, "odometerMi": 27310,
                          "lat": 33.6412, "lon": -117.9187},
}


def _load(name: str) -> Any:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def baseline_plan() -> dict[str, Any]:
    vehicles = []
    for v in _load("listVehicles.200.default.json"):
        vehicles.append({**v, "initialState": INITIAL_STATE[v["vin"]], "trips": BASELINE_TRIPS})
    alerts = [{
        "id": a["id"],
        "userId": BASELINE_USER_ID,
        "vin": a["vin"],
        "type": a["type"],
        "severity": a["severity"],
        "title": a["title"],
        "body": a["body"],
        "createdAt": a["createdAt"],
        "read": a["read"],
    } for a in _load("listAlerts.200.default.json")]
    return {
        "packId": BASELINE_PACK_ID,
        "password": "demo-password",
        "customers": [
            {
                "n": 1,
                "userId": BASELINE_USER_ID,
                "email": "alex.rivera@drivelink.test",
                "password": "demo-password",
                "pin": "1234",
                "name": "Alex Rivera",
                "role": "CUSTOMER",
                "phone": "+1 555 0100",
                "tier": "GOLD",
                "units": {"distance": "MI", "temperature": "F"},
                "vehicles": vehicles,
            },
            {
                "n": 2,
                "email": "agent@drivelink.test",
                "password": "care-demo",
                "pin": None,
                "name": "Casey Morgan",
                "role": "AGENT",
                "phone": "+1 555 0199",
                "tier": None,
                "units": {"distance": "MI", "temperature": "F"},
                "vehicles": [],
            },
        ],
        "alerts": alerts,
    }


BASELINE_REQUEST = {"template": "baseline", "customers": 2, "vehiclesPerCustomer": None, "tripsPerVehicle": BASELINE_TRIPS,
                    "ttlMinutes": None, "label": "baseline pack (fixed ids, never expires)"}
