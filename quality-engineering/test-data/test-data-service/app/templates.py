"""Templates and the realistic data of a data pack (ARCHITECTURE.md section 6)."""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any

from . import ids

FIRST_NAMES = ["Alex", "Sam", "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Jamie", "Avery", "Quinn",
               "Priya", "Mateo", "Hana", "Liam", "Sofia", "Noah", "Amara", "Kenji", "Elena", "Omar",
               "Grace", "Diego", "Maya", "Lucas", "Zoe", "Ethan", "Nina", "Ravi", "Chloe", "Felix"]
LAST_NAMES = ["Rivera", "Chen", "Patel", "Nguyen", "Garcia", "Okafor", "Kim", "Johnson", "Silva", "Novak",
              "Haddad", "Larsen", "Moreau", "Tanaka", "Brooks", "Ortiz", "Fischer", "Murphy", "Ali", "Rossi",
              "Kowalski", "Bennett", "Sato", "Mensah", "Clarke", "Dubois", "Reyes", "Lindqvist", "Hughes", "Park"]
TIERS = ["STANDARD", "STANDARD", "STANDARD", "GOLD", "PLATINUM"]

# The imageKey is "<body>-<paint>". The app knows the bodies "crossover" and "sedan"
# and these paints (mobile/android/app/.../home/HomeState.kt, artFor()).
COLORS = ["Glacier Blue", "Ember Red", "Arctic White", "Graphite Gray", "Midnight Black", "Sage Green"]

MODELS: dict[str, list[dict[str, Any]]] = {
    "EV": [
        {"model": "Aurora EV", "body": "crossover", "years": [2025, 2026], "maxRangeMi": 310,
         "trims": ["Standard RWD", "Long Range AWD", "Limited AWD · Long Range"]},
        {"model": "Lumen EV", "body": "sedan", "years": [2026], "maxRangeMi": 330,
         "trims": ["Standard", "Long Range", "Performance AWD"]},
    ],
    "ICE": [
        {"model": "Solace", "body": "sedan", "years": [2024, 2025, 2026], "maxRangeMi": 430,
         "trims": ["S · 2.0L", "SE · 2.0L", "SEL · 2.5L"]},
        {"model": "Solace Cross", "body": "crossover", "years": [2025, 2026], "maxRangeMi": 400,
         "trims": ["LX · 1.5T", "EX · 1.5T", "Touring · 2.0T"]},
    ],
}
NICKNAMES = ["Daily Driver", "Blue Comet", "Weekend Cruiser", "Road Runner", "The Commuter", "Juniper",
             "Nova", "Atlas", "Pebble", "Voyager", "Maple", "Sparky", "Big Red", "Ghost", "Biscuit", "Comet"]
HOME = (33.6189, -117.9298)  # Harbor District, as in the contract examples


@dataclass(frozen=True)
class Template:
    name: str
    description: str
    role: str
    fixed_powertrains: tuple[str, ...] | None  # one entry per vehicle of a customer; None = vehiclesPerCustomer x powertrain
    powertrain: str | None
    default_customers: int
    max_customers: int
    default_vehicles: int
    max_vehicles: int

    def powertrains(self, vehicles_per_customer: int) -> list[str]:
        if self.fixed_powertrains is not None:
            return list(self.fixed_powertrains)
        return [self.powertrain] * vehicles_per_customer if self.powertrain else []

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "role": self.role,
            "vehiclesPerCustomer": self.powertrains(self.default_vehicles),
            "defaults": {"customers": self.default_customers, "vehiclesPerCustomer": self.default_vehicles,
                         "tripsPerVehicle": DEFAULT_TRIPS, "ttlMinutes": DEFAULT_TTL},
            "limits": {"customers": [1, self.max_customers],
                       "vehiclesPerCustomer": [self.default_vehicles if self.fixed_powertrains is not None else 1,
                                               self.max_vehicles],
                       "tripsPerVehicle": [0, MAX_TRIPS], "ttlMinutes": [MIN_TTL, MAX_TTL]},
        }


DEFAULT_TRIPS, MAX_TRIPS = 5, 50
DEFAULT_TTL, MIN_TTL, MAX_TTL = 120, 5, 10080

TEMPLATES: dict[str, Template] = {t.name: t for t in [
    Template("ev-owner", "One customer with one EV.", "CUSTOMER", None, "EV", 1, 50, 1, 5),
    Template("ice-owner", "One customer with one ICE car.", "CUSTOMER", None, "ICE", 1, 50, 1, 5),
    Template("two-car-household", "One customer with one EV and one ICE car.", "CUSTOMER", ("EV", "ICE"), None,
             1, 50, 2, 2),
    Template("fleet", "n customers, each with EVs. For performance tests: export the pack as CSV.", "CUSTOMER",
             None, "EV", 10, 500, 1, 5),
    Template("agent", "One customer care agent (role AGENT), no vehicles.", "AGENT", (), None, 1, 10, 0, 0),
]}


class RequestError(ValueError):
    pass


def _int_field(body: dict, key: str, default: int, low: int, high: int) -> int:
    value = body.get(key, default)
    if value is None:
        value = default
    if isinstance(value, bool) or not isinstance(value, int):
        raise RequestError(f"{key} must be an integer")
    if not low <= value <= high:
        raise RequestError(f"{key} must be from {low} to {high}")
    return value


def normalize_request(body: Any, max_customers: int = 500) -> dict[str, Any]:
    """Validate a create-pack body and fill in the defaults of the template."""
    if not isinstance(body, dict):
        raise RequestError("Body must be a JSON object")
    name = body.get("template")
    template = TEMPLATES.get(name) if isinstance(name, str) else None
    if template is None:
        raise RequestError(f"template must be one of {', '.join(TEMPLATES)}")
    customers = _int_field(body, "customers", template.default_customers, 1, min(template.max_customers, max_customers))
    if template.fixed_powertrains is not None:
        vpc = len(template.fixed_powertrains)
        if body.get("vehiclesPerCustomer") not in (None, vpc):
            raise RequestError(f"template {name} has exactly {vpc} vehicles per customer")
    else:
        vpc = _int_field(body, "vehiclesPerCustomer", template.default_vehicles, 1, template.max_vehicles)
    trips = _int_field(body, "tripsPerVehicle", DEFAULT_TRIPS, 0, MAX_TRIPS)
    ttl = _int_field(body, "ttlMinutes", DEFAULT_TTL, MIN_TTL, MAX_TTL)
    label = body.get("label")
    if label is not None and (not isinstance(label, str) or len(label) > 200):
        raise RequestError("label must be a string of at most 200 characters")
    return {"template": name, "customers": customers, "vehiclesPerCustomer": vpc, "tripsPerVehicle": trips,
            "ttlMinutes": ttl, "label": label}


def _vehicle(rng: random.Random, pack_id: str, powertrain: str, serial: int, first_name: str, trips: int) -> dict:
    spec = rng.choice(MODELS[powertrain])
    color = rng.choice(COLORS)
    short_model = spec["model"].split()[0]
    nickname = rng.choice(NICKNAMES + [f"{first_name}'s {short_model}", short_model])
    lat = round(HOME[0] + rng.uniform(-0.06, 0.06), 4)
    lon = round(HOME[1] + rng.uniform(-0.06, 0.06), 4)
    state: dict[str, Any] = {"locked": rng.random() < 0.9, "lat": lat, "lon": lon}
    if powertrain == "EV":
        battery = rng.randint(35, 95)
        state.update(batteryPct=battery, rangeMi=round(spec["maxRangeMi"] * battery / 100),
                     odometerMi=rng.randint(500, 40000))
    else:
        fuel = rng.randint(20, 95)
        state.update(fuelPct=fuel, rangeMi=round(spec["maxRangeMi"] * fuel / 100),
                     odometerMi=rng.randint(2000, 80000))
    return {
        "vin": ids.vin(pack_id, powertrain, serial),
        "model": spec["model"],
        "trim": rng.choice(spec["trims"]),
        "year": rng.choice(spec["years"]),
        "color": color,
        "powertrain": powertrain,
        "nickname": nickname,
        "imageKey": f"{spec['body']}-{color.lower().replace(' ', '-')}",
        "initialState": state,
        "trips": trips,
    }


def build_plan(pack_id: str, request: dict[str, Any], rng: random.Random | None = None) -> dict[str, Any]:
    """Make all ids and records of a pack (step 1). Nothing is called here."""
    rng = rng or random.SystemRandom()
    template = TEMPLATES[request["template"]]
    password = ids.password()
    serial = 0
    customers = []
    for n in range(1, request["customers"] + 1):
        first, last = rng.choice(FIRST_NAMES), rng.choice(LAST_NAMES)
        vehicles = []
        for powertrain in template.powertrains(request["vehiclesPerCustomer"]):
            serial += 1
            vehicles.append(_vehicle(rng, pack_id, powertrain, serial, first, request["tripsPerVehicle"]))
        customers.append({
            "n": n,
            "email": ids.email(pack_id, n),
            "password": password,
            "pin": ids.pin(),
            "name": f"{first} {last}",
            "role": template.role,
            "phone": f"+1 555 01{rng.randint(0, 99):02d}",
            "tier": rng.choice(TIERS),
            "units": {"distance": "MI", "temperature": "F"},
            "vehicles": vehicles,
        })
    return {"packId": pack_id, "password": password, "customers": customers, "alerts": []}


def expected_counts(plan: dict[str, Any]) -> dict[str, dict[str, int]]:
    """What each service must have when the pack is consistent (step 4)."""
    vehicles = [v for c in plan["customers"] for v in c["vehicles"]]
    evs = sum(1 for v in vehicles if v["powertrain"] == "EV")
    return {
        "identity": {"customers": len(plan["customers"])},
        "vehicle": {"vehicles": len(vehicles)},
        "charging": {"chargeSettings": evs},
        "aftersales": {"maintenance": len(vehicles)},
        "notification": {"alerts": len(plan.get("alerts", []))},
    }
