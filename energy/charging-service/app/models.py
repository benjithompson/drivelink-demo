"""Bodies of the charge settings and climate presets (public contract schemas)."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator
from pydantic_core import PydanticCustomError

DayOfWeek = Literal["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]
LocalTime = Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$", examples=["07:30"])]
TargetPct = Annotated[StrictInt, Field(ge=50, le=100, multiple_of=10)]
TempF = Annotated[StrictInt, Field(ge=62, le=82)]
HeatedSeats = Annotated[StrictInt, Field(ge=0, le=3)]
TempMode = Literal["OFF", "LO", "SET", "HI"]


class _Body(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ChargeSchedule(_Body):
    id: str
    days: list[DayOfWeek]
    startTime: LocalTime
    endTime: LocalTime
    enabled: StrictBool


class ClimateState(_Body):
    on: StrictBool
    tempMode: TempMode
    setTempF: TempF | None = None
    frontDefrost: StrictBool | None = None
    rearDefrost: StrictBool | None = None
    heatedSteeringWheel: StrictBool | None = None
    heatedSeats: HeatedSeats | None = None


class Departure(_Body):
    enabled: StrictBool
    days: list[DayOfWeek]
    time: LocalTime
    climate: ClimateState | None = None


class ChargeSettings(_Body):
    acTargetPct: TargetPct
    dcTargetPct: TargetPct
    offPeakMode: Literal["OFF_PEAK_PRIORITY", "OFF_PEAK_ONLY"] | None = None
    schedules: list[ChargeSchedule]
    departure: Departure | None = None


class ClimateParams(_Body):
    tempMode: TempMode
    tempF: TempF | None = None
    frontDefrost: StrictBool | None = None
    rearDefrost: StrictBool | None = None
    heatedSteeringWheel: StrictBool | None = None
    heatedSeats: HeatedSeats | None = None
    durationMin: Annotated[StrictInt, Field(ge=1, le=10)]
    presetId: str | None = None

    @model_validator(mode="after")
    def _temp_for_set(self) -> "ClimateParams":
        if self.tempMode == "SET" and self.tempF is None:
            raise PydanticCustomError("temp_required", "tempF is required when tempMode is SET")
        return self


class ClimatePreset(_Body):
    id: str
    name: str
    params: ClimateParams


class ClimatePresets(_Body):
    presets: Annotated[list[ClimatePreset], Field(max_length=4)]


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
