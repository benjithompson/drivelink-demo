"""CRM — contacts and cases (ARCHITECTURE.md section 7.2)."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from .common import now_iso, problem
from .state import SimState

router = APIRouter(prefix="/crm/v2")

CONTACT_FIELDS = ("externalId", "email", "firstName", "lastName", "phone", "tier", "marketingOptIn")


def _state(request: Request) -> SimState:
    return request.app.state.sim


async def _json_object(request: Request):
    try:
        body = await request.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


@router.post("/contacts")
async def create_contact(request: Request):
    body = await _json_object(request)
    if body is None:
        return problem(request, 400, "INVALID_REQUEST", "Body must be a JSON object")
    external_id = body.get("externalId")
    email = body.get("email")
    if not isinstance(external_id, str) or not external_id or not isinstance(email, str) or "@" not in email:
        return problem(request, 400, "INVALID_REQUEST", "externalId and email are required")
    contact = {"id": f"C-{external_id}"}
    for key in CONTACT_FIELDS:
        contact[key] = body.get(key)
    contact["marketingOptIn"] = bool(body.get("marketingOptIn", False))
    contact["lifetimeValueUsd"] = 0
    contact["createdAt"] = now_iso()
    _state(request).contacts[contact["id"]] = contact
    return JSONResponse(contact, status_code=201)


@router.get("/contacts/{contact_id}")
async def get_contact(contact_id: str, request: Request):
    contact = _state(request).contacts.get(contact_id)
    if contact is None:
        return problem(request, 404, "NOT_FOUND", "Unknown contact", f"No contact {contact_id}")
    return contact


@router.delete("/contacts/{contact_id}")
async def delete_contact(contact_id: str, request: Request):
    sim = _state(request)
    sim.contacts.pop(contact_id, None)
    for number in [n for n, case in sim.cases.items() if case["contactId"] == contact_id]:
        del sim.cases[number]
    return Response(status_code=204)


@router.post("/cases")
async def create_case(request: Request):
    body = await _json_object(request)
    if body is None:
        return problem(request, 400, "INVALID_REQUEST", "Body must be a JSON object")
    sim = _state(request)
    contact_id = body.get("contactId")
    subject = body.get("subject")
    if not isinstance(contact_id, str) or not isinstance(subject, str) or not subject:
        return problem(request, 400, "INVALID_REQUEST", "contactId and subject are required")
    if contact_id not in sim.contacts:
        return problem(request, 404, "NOT_FOUND", "Unknown contact", f"No contact {contact_id}")
    sim.case_seq += 1
    case = {
        "caseNumber": f"CS-{sim.case_seq}",
        "contactId": contact_id,
        "subject": subject,
        "status": "NEW",
        "createdAt": now_iso(),
        "description": body.get("description"),
        "channel": body.get("channel"),
        "vin": body.get("vin"),
    }
    sim.cases[case["caseNumber"]] = case
    return JSONResponse(case, status_code=201)


@router.get("/contacts/{contact_id}/cases")
async def list_cases(contact_id: str, request: Request):
    sim = _state(request)
    if contact_id not in sim.contacts:
        return problem(request, 404, "NOT_FOUND", "Unknown contact", f"No contact {contact_id}")
    cases = [c for c in sim.cases.values() if c["contactId"] == contact_id]
    cases.sort(key=lambda c: c["caseNumber"], reverse=True)
    return cases
