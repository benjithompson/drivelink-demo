"""In-memory state of the three upstreams. One process, one event loop: no locks needed."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class SimState:
    # TSP
    vehicles: dict[str, dict[str, Any]] = field(default_factory=dict)  # vin -> car state
    commands: dict[str, dict[str, Any]] = field(default_factory=dict)  # tspCommandId -> command
    # CRM
    contacts: dict[str, dict[str, Any]] = field(default_factory=dict)  # contact id -> contact
    cases: dict[str, dict[str, Any]] = field(default_factory=dict)  # caseNumber -> case
    case_seq: int = 100000
    # DMS
    appointments: dict[str, dict[str, Any]] = field(default_factory=dict)  # AppointmentId -> booking
    appointment_seq: int = 50000000

    def reset(self) -> None:
        fresh = SimState()
        self.__dict__.update(fresh.__dict__)

    def dump(self) -> dict[str, Any]:
        return {
            "tsp": {"vehicles": self.vehicles, "commands": self.commands},
            "crm": {"contacts": self.contacts, "cases": self.cases},
            "dms": {"appointments": self.appointments},
            "counts": {
                "tspVehicles": len(self.vehicles),
                "tspCommands": len(self.commands),
                "crmContacts": len(self.contacts),
                "crmCases": len(self.cases),
                "dmsAppointments": len(self.appointments),
            },
        }
