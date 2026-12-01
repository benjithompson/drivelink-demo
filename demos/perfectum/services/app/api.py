"""perfectum-api: the Patient API of the Perfectum demo (a fictional patient portal).

Owner: Perfectum demo. The gateway routes /perfectum/api here. Both Demo Apps (the Web Demo App
and the Android Demo App, separate projects) call it. The gateway can send the same prefix to the BlazeMeter
virtual service perfectum-patient-api instead (seam "Patient API"), which keeps the same state per Demo Patient.

Design rules that keep the API servable by a stateful virtual service:
- Every record is keyed by the patient id in the path. One record per Demo Patient; 10 Demo Patients.
- The record has a fixed shape. "No value" is an empty string, never null or a missing field.
- The client makes the ids of new objects (requestId, appointment id). A new message has the id "msg-<that id>".
- A refill request is for one medication. Clients send one request for each selected medication.
- The service never computes names for a message body from reference data; the texts below use only the
  fields of the stored row or the request.

Database: perfectum (Postgres, shared with the DriveLink platform). Without DATABASE_URL the records live in
memory (local runs and tests).
"""

from __future__ import annotations

import copy
import json
import os
import time
from contextlib import asynccontextmanager
from datetime import date

import jwt
from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import seed
from .common import Problem, env, log, make_app, pg_pool

DB_URL = env("DATABASE_URL")
JWT_SECRET = env("JWT_SECRET", "dev-only-change-me")
ISSUER = "perfectum-api"
API = "/perfectum/api/v1"

SCHEMA = """
CREATE TABLE IF NOT EXISTS records (
  patient_id text PRIMARY KEY,
  doc        jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
"""


class Store:
    """The records of the Demo Patients: in Postgres when DATABASE_URL is set, else in memory."""

    def __init__(self):
        self.pool = None
        self.mem: dict[str, dict] = {}

    async def start(self):
        if DB_URL:
            self.pool = await pg_pool(DB_URL, SCHEMA)
        for pid, *_ in seed.PATIENTS:
            if await self.get(pid) is None:
                await self.put(pid, seed.record(pid, date.today()))

    async def get(self, pid: str) -> dict | None:
        if self.pool is None:
            doc = self.mem.get(pid)
            return copy.deepcopy(doc) if doc else None
        async with self.pool.acquire() as c:
            raw = await c.fetchval("SELECT doc FROM records WHERE patient_id = $1", pid)
        return json.loads(raw) if raw else None

    async def put(self, pid: str, doc: dict) -> None:
        if self.pool is None:
            self.mem[pid] = copy.deepcopy(doc)
            return
        async with self.pool.acquire() as c:
            await c.execute(
                "INSERT INTO records (patient_id, doc, updated_at) VALUES ($1, $2::jsonb, now()) "
                "ON CONFLICT (patient_id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = now()",
                pid, json.dumps(doc))

    async def close(self):
        if self.pool is not None:
            await self.pool.close()


STORE = Store()


@asynccontextmanager
async def lifespan(_app):
    await STORE.start()
    log("INFO", "records ready", patients=len(seed.PATIENTS), storage="postgres" if DB_URL else "memory")
    yield
    await STORE.close()


app = make_app("perfectum patient api", lifespan)


# --- models (the contract) ---------------------------------------------------------------------------


class SignIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=100, examples=["tmorgan"])
    password: str = Field(..., min_length=1, max_length=200, examples=["Demo2026!"])


class Challenge(BaseModel):
    challengeId: str = Field(..., examples=["chl-p01"])
    maskedPhone: str = Field(..., examples=["***-***-0142"])


class Verify(BaseModel):
    challengeId: str = Field(..., min_length=1, max_length=50)
    code: str = Field(..., min_length=1, max_length=20, examples=["123456"])


class Session(BaseModel):
    token: str
    patientId: str = Field(..., examples=["p01"])
    firstName: str
    lastName: str


class RefillIn(BaseModel):
    requestId: str = Field(..., min_length=1, max_length=64, description="Made by the client; the message id is msg-<requestId>.")
    pharmacyId: str = Field(..., min_length=1, max_length=40, examples=["main-street"])
    comments: str = Field("", max_length=1000)


class RefillOut(BaseModel):
    medicationId: str
    refillRequestedOn: str
    refillPharmacyId: str


class AppointmentIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=64, description="Made by the client; the message id is msg-<id>.")
    visitType: str = Field(..., min_length=1, max_length=80)
    providerId: str = Field(..., min_length=1, max_length=40)
    locationId: str = Field(..., min_length=1, max_length=40)
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str = Field(..., pattern=r"^\d{1,2}:\d{2} (AM|PM)$", examples=["9:30 AM"])
    notes: str = Field("", max_length=1000)
    favorite: bool = False


class Appointment(BaseModel):
    id: str
    visitType: str
    providerId: str
    locationId: str
    date: str
    time: str
    durationMin: int
    status: str = Field(..., description="Scheduled, Canceled or Completed")
    notes: str
    favorite: bool
    cancelComments: str


class CancelIn(BaseModel):
    requestId: str = Field(..., min_length=1, max_length=64, description="Made by the client; the message id is msg-<requestId>.")
    comments: str = Field("", max_length=1000)


class CancelOut(BaseModel):
    id: str
    status: str


class ReadOut(BaseModel):
    id: str
    read: bool


class ResetOut(BaseModel):
    status: str = "RESET"
    patientId: str


class Medication(BaseModel):
    id: str
    name: str
    commonName: str
    instructions: str
    prescribedOn: str
    approvedBy: str
    quantity: str
    refillable: bool
    pharmacyId: str
    refillRequestedOn: str = Field(..., description="Empty when no refill was requested since the last reset.")
    refillPharmacyId: str


class Message(BaseModel):
    id: str
    folder: str = Field(..., description="conversations, appointments or automated")
    from_: str = Field(..., alias="from")
    subject: str
    body: str
    date: str
    read: bool


class LabComponent(BaseModel):
    name: str
    value: str
    range: str
    flag: str = Field(..., description="High, Low or empty")


class LabResult(BaseModel):
    id: str
    name: str
    orderedBy: str
    date: str
    comment: str
    components: list[LabComponent]


class PatientInfo(BaseModel):
    id: str
    firstName: str
    lastName: str
    maskedPhone: str


class PatientRecord(BaseModel):
    patient: PatientInfo
    seededOn: str
    medications: list[Medication]
    appointments: list[Appointment]
    messages: list[Message]
    labResults: list[LabResult]


# --- session -----------------------------------------------------------------------------------------


def issue(pid: str) -> str:
    now = int(time.time())
    return jwt.encode({"iss": ISSUER, "sub": pid, "iat": now, "exp": now + 12 * 3600}, JWT_SECRET, algorithm="HS256")


def authorize(request: Request, pid: str) -> None:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise Problem(401, "UNAUTHORIZED", "Sign in first")
    try:
        claims = jwt.decode(auth[7:], JWT_SECRET, algorithms=["HS256"], issuer=ISSUER)
    except jwt.PyJWTError:
        raise Problem(401, "UNAUTHORIZED", "The session expired. Sign in again.") from None
    if claims.get("sub") != pid:
        raise Problem(403, "FORBIDDEN", "This record belongs to another patient")


@app.post(f"{API}/session", response_model=Challenge, tags=["session"])
async def sign_in(body: SignIn):
    """Step 1 of sign-in. A correct username and password start a two-step verification challenge."""
    p = seed.by_username(body.username)
    if p is None or body.password != seed.PASSWORD:
        raise Problem(401, "INVALID_CREDENTIALS", "The username or password you entered is incorrect.")
    return {"challengeId": f"chl-{p['id']}", "maskedPhone": p["maskedPhone"]}


@app.post(f"{API}/session/verify", response_model=Session, tags=["session"])
async def verify(body: Verify):
    """Step 2 of sign-in: the 6-digit code (the same fixed code for every Demo Patient)."""
    pid = body.challengeId.removeprefix("chl-")
    p = seed.patient(pid)
    if p is None:
        raise Problem(401, "INVALID_CHALLENGE", "Sign in again.")
    if body.code.strip() != seed.CODE:
        raise Problem(401, "INVALID_CODE", "The code you entered is incorrect.")
    return {"token": issue(pid), "patientId": pid, "firstName": p["firstName"], "lastName": p["lastName"]}


# --- record ------------------------------------------------------------------------------------------


async def load(request: Request, pid: str) -> dict:
    if seed.patient(pid) is None:
        raise Problem(404, "PATIENT_NOT_FOUND", "No Demo Patient has this id")
    authorize(request, pid)
    doc = await STORE.get(pid)
    if doc is None:
        doc = seed.record(pid, date.today())
        await STORE.put(pid, doc)
    return doc


def message(doc: dict, mid: str, folder: str, sender: str, subject: str, body: str) -> None:
    if any(m["id"] == mid for m in doc["messages"]):
        return  # the same request again: one message only
    doc["messages"].insert(0, {"id": mid, "folder": folder, "from": sender, "subject": subject, "body": body,
                               "date": date.today().isoformat(), "read": False})


@app.get(f"{API}/patients/{{pid}}/record", response_model=PatientRecord, response_model_by_alias=True, tags=["record"])
async def get_record(pid: str, request: Request):
    """The whole record of one Demo Patient. Clients sort the lists themselves (dates, then times)."""
    return JSONResponse(await load(request, pid))


@app.post(f"{API}/patients/{{pid}}/medications/{{mid}}/refill", status_code=201, response_model=RefillOut, tags=["record"])
async def refill(pid: str, mid: str, body: RefillIn, request: Request):
    """Request a refill of one medication. Adds the message "Refill request received"."""
    doc = await load(request, pid)
    med = next((m for m in doc["medications"] if m["id"] == mid), None)
    if med is None:
        raise Problem(404, "MEDICATION_NOT_FOUND", "The patient has no such medication")
    if not med["refillable"]:
        raise Problem(409, "NOT_REFILLABLE", "This medication cannot be refilled online.")
    today = date.today().isoformat()
    med["refillRequestedOn"], med["refillPharmacyId"] = today, body.pharmacyId
    message(doc, f"msg-{body.requestId}", "automated", "Perfectum", "Refill request received",
            f"We received your refill request for {med['name']}.\n\n"
            "You will receive a message in Messages when your prescription refill is processed.")
    await STORE.put(pid, doc)
    return {"medicationId": mid, "refillRequestedOn": today, "refillPharmacyId": body.pharmacyId}


@app.post(f"{API}/patients/{{pid}}/appointments", status_code=201, response_model=Appointment, tags=["record"])
async def book(pid: str, body: AppointmentIn, request: Request):
    """Book an appointment. Adds the message "Appointment Scheduled". The client checks the open times."""
    doc = await load(request, pid)
    existing = next((a for a in doc["appointments"] if a["id"] == body.id), None)
    if existing:
        return existing  # the same request again
    appt = {**body.model_dump(), "durationMin": 30, "status": "Scheduled", "cancelComments": ""}
    doc["appointments"].append(appt)
    message(doc, f"msg-{body.id}", "appointments", "Perfectum Scheduling", "Appointment Scheduled",
            f"Appointment Information: Visit Type: {body.visitType} on {body.date} at {body.time}.")
    await STORE.put(pid, doc)
    return appt


@app.post(f"{API}/patients/{{pid}}/appointments/{{aid}}/cancel", response_model=CancelOut, tags=["record"])
async def cancel(pid: str, aid: str, body: CancelIn, request: Request):
    """Cancel an appointment. Adds the message "Appointment Canceled"."""
    doc = await load(request, pid)
    appt = next((a for a in doc["appointments"] if a["id"] == aid), None)
    if appt is None:
        raise Problem(404, "APPOINTMENT_NOT_FOUND", "The patient has no such appointment")
    appt["status"], appt["cancelComments"] = "Canceled", body.comments
    message(doc, f"msg-{body.requestId}", "appointments", "Perfectum Scheduling", "Appointment Canceled",
            f"Your {appt['visitType']} on {appt['date']} at {appt['time']} has been canceled.")
    await STORE.put(pid, doc)
    return {"id": aid, "status": "Canceled"}


@app.post(f"{API}/patients/{{pid}}/messages/{{msg}}/read", response_model=ReadOut, tags=["record"])
async def mark_read(pid: str, msg: str, request: Request):
    doc = await load(request, pid)
    m = next((m for m in doc["messages"] if m["id"] == msg), None)
    if m is None:
        raise Problem(404, "MESSAGE_NOT_FOUND", "The patient has no such message")
    m["read"] = True
    await STORE.put(pid, doc)
    return {"id": msg, "read": True}


@app.post(f"{API}/patients/{{pid}}/reset", response_model=ResetOut, tags=["record"])
async def reset(pid: str, request: Request):
    """Demo Reset of one Demo Patient: the record goes back to the seed, with today as the seed date."""
    await load(request, pid)
    await STORE.put(pid, seed.record(pid, date.today()))
    return {"status": "RESET", "patientId": pid}


@app.get(f"{API}/health", tags=["session"])
async def health():
    return {"status": "UP", "service": "perfectum-api", "patients": len(seed.PATIENTS)}


if os.environ.get("PERFECTUM_PRINT_OPENAPI"):
    print(json.dumps(app.openapi(), indent=2))
