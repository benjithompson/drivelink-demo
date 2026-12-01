"""Consumer contract of the Perfectum Patient API. It runs against any implementation.

PERFECTUM_API_URL is the base URL including /perfectum/api/v1, for example
  http://localhost:18080/perfectum/api/v1                 (perfectum-api through the gateway)
  https://<virtual service host>/perfectum/api/v1         (the virtual service perfectum-patient-api)

The tests change only the Demo Patient p10 (shart) and reset it at the start and the end. Standard library
and pytest only:  PERFECTUM_API_URL=... uv run --with pytest pytest -q conformance
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
import uuid
from datetime import date

import pytest

BASE = os.environ.get("PERFECTUM_API_URL", "http://localhost:18080/perfectum/api/v1").rstrip("/")
USER, PID = "shart", "p10"
PASSWORD, CODE = "Demo2026!", "123456"
USERNAMES = ["tmorgan", "jellis", "cnguyen", "rpatel", "mbrooks", "achen", "qramirez", "dkowalski", "jokoro", "shart"]


def call(method: str, path: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    data = json.dumps(body).encode() if body is not None else (b"{}" if method == "POST" else None)
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Accept", "application/json")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            return e.code, {"raw": raw.decode(errors="replace")}


def sign_in(username: str = USER) -> str:
    s, ch = call("POST", "/session", {"username": username, "password": PASSWORD})
    assert s == 200, ch
    s, sess = call("POST", "/session/verify", {"challengeId": ch["challengeId"], "code": CODE})
    assert s == 200, sess
    return sess["token"]


def record(token: str, pid: str = PID) -> dict:
    s, rec = call("GET", f"/patients/{pid}/record", token=token)
    assert s == 200, rec
    return rec


@pytest.fixture(scope="module")
def token():
    t = sign_in()
    s, body = call("POST", f"/patients/{PID}/reset", token=t)
    assert s == 200, body
    yield t
    call("POST", f"/patients/{PID}/reset", token=t)


# --- session ------------------------------------------------------------------------------------------


def test_health():
    s, body = call("GET", "/health")
    assert s == 200 and body["status"] == "UP"


@pytest.mark.parametrize("username", USERNAMES)
def test_every_demo_patient_signs_in(username):
    s, ch = call("POST", "/session", {"username": username, "password": PASSWORD})
    assert s == 200, ch
    assert ch["challengeId"].startswith("chl-p")
    assert ch["maskedPhone"].startswith("***-***-01")
    s, sess = call("POST", "/session/verify", {"challengeId": ch["challengeId"], "code": CODE})
    assert s == 200, sess
    assert sess["patientId"] == ch["challengeId"].removeprefix("chl-")
    assert sess["token"] and sess["firstName"] and sess["lastName"]


def test_taylor_is_p01():
    s, ch = call("POST", "/session", {"username": "tmorgan", "password": PASSWORD})
    assert s == 200 and ch == {"challengeId": "chl-p01", "maskedPhone": "***-***-0142"}


def test_wrong_password():
    s, body = call("POST", "/session", {"username": USER, "password": "wrong"})
    assert s == 401 and body["code"] == "INVALID_CREDENTIALS"


def test_unknown_user():
    s, body = call("POST", "/session", {"username": "nobody", "password": PASSWORD})
    assert s == 401 and body["code"] == "INVALID_CREDENTIALS"


def test_wrong_code():
    s, body = call("POST", "/session/verify", {"challengeId": f"chl-{PID}", "code": "111111"})
    assert s == 401 and body["code"] == "INVALID_CODE"


def test_record_needs_a_token():
    s, body = call("GET", f"/patients/{PID}/record")
    assert s == 401 and body["code"] == "UNAUTHORIZED"


# --- record --------------------------------------------------------------------------------------------


def test_seed_record(token):
    rec = record(token)
    assert rec["patient"] == {"id": PID, "firstName": "Skyler", "lastName": "Hart", "maskedPhone": "***-***-0151"}
    date.fromisoformat(rec["seededOn"])
    assert [m["id"] for m in rec["medications"]] == ["atorvastatin", "lisinopril", "metformin", "albuterol"]
    assert all(m["refillRequestedOn"] == "" and m["refillPharmacyId"] == "" for m in rec["medications"])
    assert [m["refillable"] for m in rec["medications"]] == [True, True, True, False]
    appts = {a["id"]: a for a in rec["appointments"]}
    assert set(appts) == {f"{PID}-appt-1", f"{PID}-appt-2", f"{PID}-appt-3"}
    assert appts[f"{PID}-appt-1"]["status"] == "Scheduled" and appts[f"{PID}-appt-1"]["time"] == "8:20 AM"
    assert appts[f"{PID}-appt-1"]["providerId"] == "bell" and appts[f"{PID}-appt-1"]["favorite"] is False
    assert appts[f"{PID}-appt-2"]["status"] == "Completed"
    assert {m["id"] for m in rec["messages"]} == {f"{PID}-msg-1", f"{PID}-msg-2"}
    assert all(m["read"] is True for m in rec["messages"])
    hi = next(m for m in rec["messages"] if m["id"] == f"{PID}-msg-1")
    assert hi["body"].startswith("Hi Skyler,\n\n") and hi["from"] == "Priya Raman, MD"
    labs = {r["id"]: r for r in rec["labResults"]}
    assert set(labs) == {"lipid", "a1c", "cmp", "tsh"}
    assert labs["a1c"]["components"] == [{"name": "Hemoglobin A1c", "value": "6.8 %", "range": "4.0 - 5.6 %", "flag": "High"}]
    assert len(labs["lipid"]["components"]) == 4 and labs["lipid"]["components"][0]["flag"] == ""


def test_refill(token):
    rid = f"t-{uuid.uuid4().hex[:12]}"
    s, body = call("POST", f"/patients/{PID}/medications/atorvastatin/refill",
                   {"requestId": rid, "pharmacyId": "aspen", "comments": "conformance"}, token)
    assert s == 201, body
    assert body["medicationId"] == "atorvastatin" and body["refillPharmacyId"] == "aspen"
    date.fromisoformat(body["refillRequestedOn"])
    rec = record(token)
    med = next(m for m in rec["medications"] if m["id"] == "atorvastatin")
    assert med["refillRequestedOn"] == body["refillRequestedOn"] and med["refillPharmacyId"] == "aspen"
    msg = next(m for m in rec["messages"] if m["id"] == f"msg-{rid}")
    assert msg["subject"] == "Refill request received" and msg["read"] is False and msg["folder"] == "automated"
    assert "atorvastatin 20 MG tablet" in msg["body"]


def test_book_and_cancel(token):
    aid = f"appt-{uuid.uuid4().hex[:12]}"
    appt = {"id": aid, "visitType": "Annual Physical", "providerId": "raman", "locationId": "riverside",
            "date": "2026-12-02", "time": "9:30 AM", "notes": "conformance", "favorite": True}
    s, body = call("POST", f"/patients/{PID}/appointments", appt, token)
    assert s == 201, body
    assert body["id"] == aid and body["status"] == "Scheduled" and body["durationMin"] == 30
    rec = record(token)
    stored = next(a for a in rec["appointments"] if a["id"] == aid)
    assert stored["status"] == "Scheduled" and stored["time"] == "9:30 AM" and stored["favorite"] is True
    assert stored["notes"] == "conformance" and stored["cancelComments"] == ""
    msg = next(m for m in rec["messages"] if m["id"] == f"msg-{aid}")
    assert msg["subject"] == "Appointment Scheduled" and msg["folder"] == "appointments"

    rid = f"t-{uuid.uuid4().hex[:12]}"
    s, body = call("POST", f"/patients/{PID}/appointments/{aid}/cancel", {"requestId": rid, "comments": "conflict"}, token)
    assert s == 200 and body == {"id": aid, "status": "Canceled"}
    rec = record(token)
    stored = next(a for a in rec["appointments"] if a["id"] == aid)
    assert stored["status"] == "Canceled" and stored["cancelComments"] == "conflict"
    msg = next(m for m in rec["messages"] if m["id"] == f"msg-{rid}")
    assert msg["subject"] == "Appointment Canceled" and "Annual Physical" in msg["body"]


def test_cancel_seeded_appointment(token):
    rid = f"t-{uuid.uuid4().hex[:12]}"
    s, body = call("POST", f"/patients/{PID}/appointments/{PID}-appt-1/cancel", {"requestId": rid, "comments": ""}, token)
    assert s == 200, body
    rec = record(token)
    assert next(a for a in rec["appointments"] if a["id"] == f"{PID}-appt-1")["status"] == "Canceled"


def test_mark_read(token):
    rid = f"t-{uuid.uuid4().hex[:12]}"
    call("POST", f"/patients/{PID}/medications/metformin/refill", {"requestId": rid, "pharmacyId": "main-street", "comments": ""}, token)
    s, body = call("POST", f"/patients/{PID}/messages/msg-{rid}/read", token=token)
    assert s == 200 and body == {"id": f"msg-{rid}", "read": True}
    rec = record(token)
    assert next(m for m in rec["messages"] if m["id"] == f"msg-{rid}")["read"] is True


def test_other_patients_do_not_change(token):
    other = sign_in("jokoro")
    rec = record(other, "p09")
    assert all(m["refillRequestedOn"] == "" for m in rec["medications"])
    assert len(rec["appointments"]) == 3


def test_reset_restores_the_seed(token):
    s, body = call("POST", f"/patients/{PID}/reset", token=token)
    assert s == 200 and body["patientId"] == PID
    rec = record(token)
    assert len(rec["appointments"]) == 3 and len(rec["messages"]) == 2
    assert all(m["refillRequestedOn"] == "" for m in rec["medications"])
    assert next(a for a in rec["appointments"] if a["id"] == f"{PID}-appt-1")["status"] == "Scheduled"
    assert all(m["read"] for m in rec["messages"])
