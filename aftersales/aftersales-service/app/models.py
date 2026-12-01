"""Bodies of the maintenance and service request operations (public contract schemas)."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class _Body(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ServicePoint(_Body):
    odometerMi: int
    date: dt.date


class ServiceItem(_Body):
    id: str
    name: str
    dueMi: int | None = None
    dueDate: dt.date | None = None
    status: Literal["UPCOMING", "DUE", "OVERDUE"]


class Recall(_Body):
    id: str
    campaign: str
    title: str
    description: str | None = None
    status: Literal["OPEN", "REMEDIED"]
    issuedDate: dt.date | None = None


class ServiceCenter(_Body):
    id: str
    name: str
    address: str
    phone: str | None = None
    distanceMi: float | None = None
    hours: str | None = None
    openNow: bool | None = None


class Maintenance(_Body):
    odometerMi: int
    lastService: ServicePoint | None = None
    nextService: ServicePoint | None = None
    intervalMi: int | None = None
    items: list[ServiceItem]
    recalls: list[Recall]
    preferredServiceCenter: ServiceCenter | None = None


class ServiceRequestCreate(_Body):
    serviceCenterId: Annotated[str, Field(min_length=1, examples=["sc-204"])]
    preferredDate: dt.date
    itemIds: list[str] | None = None
    notes: Annotated[str, Field(max_length=500)] | None = None


ServiceRequestStatus = Literal["REQUESTED", "CONFIRMED", "DECLINED"]


class ServiceRequest(_Body):
    requestId: str
    status: ServiceRequestStatus


class ServiceRequestRecord(_Body):
    requestId: str
    vin: str
    status: ServiceRequestStatus
    serviceCenterId: str
    preferredDate: dt.date
    dmsAppointmentId: str | None = None
    createdAt: dt.datetime
    channel: Literal["APP", "CARE"]


class Health(BaseModel):
    status: Literal["UP", "DOWN"]
    service: str
    version: str
    dependencies: dict[str, Literal["UP", "DOWN"]]


class PackCounts(BaseModel):
    packId: str
    service: str
    counts: dict[str, int]


class PackDeleted(BaseModel):
    packId: str
    service: str
    deleted: dict[str, int]


class ProblemBody(BaseModel):
    type: str
    title: str
    status: int
    code: str
    detail: str | None = None
    correlationId: str | None = None
