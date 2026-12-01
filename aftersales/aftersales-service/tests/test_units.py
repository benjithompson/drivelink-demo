"""Unit tests: SOAP templates and parsing, token checks, the lifecycle handler."""

from __future__ import annotations

import datetime as dt
import xml.etree.ElementTree as ET

import pytest

from app.auth import verify_token
from app.dms import BOOK_APPOINTMENT, DmsError, DmsFault, parse_response, render
from app.events import LifecycleHandler, envelope
from app.main import load_plan
from app.problems import Problem
from app.store import MemoryStore
from tests.conftest import EV_VIN, ICE_VIN, OWNER, PACK, SECRET, enrolled, make_token, unenrolled

SOAP = "http://schemas.xmlsoap.org/soap/envelope/"


def test_book_appointment_template_escapes_values():
    xml = render(BOOK_APPOINTMENT, vin=EV_VIN, dealer_code="sc-204", requested_date="2026-12-09", concern="A & B <c>", customer_ref=OWNER)
    root = ET.fromstring(xml)
    req = root.find(f"{{{SOAP}}}Body/{{urn:dms:scheduling:v1}}BookAppointmentRequest")
    values = {c.tag.split("}")[1]: c.text for c in req}
    assert values == {"Vin": EV_VIN, "DealerCode": "sc-204", "RequestedDate": "2026-12-09", "Concern": "A & B <c>", "CustomerRef": OWNER}


def _env(body: str) -> bytes:
    return f'<soap:Envelope xmlns:soap="{SOAP}"><soap:Body>{body}</soap:Body></soap:Envelope>'.encode()


def test_parse_fault():
    content = _env("<soap:Fault><faultcode>soap:Server</faultcode><faultstring>NoAvailability</faultstring></soap:Fault>")
    with pytest.raises(DmsFault) as info:
        parse_response(content, 500, "BookAppointmentResponse")
    assert (info.value.faultcode, info.value.faultstring) == ("soap:Server", "NoAvailability")


@pytest.mark.parametrize("prefix", ["", "d:"])
def test_parse_response_with_and_without_namespace_prefix(prefix):
    body = (
        f'<{prefix}BookAppointmentResponse xmlns{":d" if prefix else ""}="urn:dms:scheduling:v1">'
        f"<{prefix}AppointmentId>APT-1</{prefix}AppointmentId></{prefix}BookAppointmentResponse>"
    )
    answer = parse_response(_env(body), 200, "BookAppointmentResponse")
    assert answer.tag.endswith("BookAppointmentResponse")


@pytest.mark.parametrize("content,status", [(b"not xml", 200), (_env(""), 200), (b"<html/>", 502), (_env("<Other/>"), 503)])
def test_parse_errors(content, status):
    with pytest.raises(DmsError):
        parse_response(content, status, "BookAppointmentResponse")


def test_plans_come_from_the_contract_examples():
    ev = load_plan("maintenance-ev.json", "sc-204")
    ice = load_plan("maintenance-ice.json", "sc-204")
    assert "odometerMi" not in ev
    assert ev["preferredServiceCenter"] == {"id": "sc-204", "distanceMi": 2.4, "openNow": True}
    assert [i["id"] for i in ev["items"]] == ["svc-11", "svc-12"]
    assert ice["recalls"][0]["id"] == "rcl-301"


def test_verify_token():
    assert verify_token(make_token(), SECRET)["sub"] == OWNER
    for token in (make_token(exp_in=-5), make_token(aud="x"), make_token(iss="x"), "garbage"):
        with pytest.raises(Problem) as info:
            verify_token(token, SECRET)
        assert info.value.code == "TOKEN_EXPIRED"


def test_envelope_shape():
    env = envelope("ServiceRequestConfirmed", {"requestId": "srq-1"}, PACK)
    assert env["source"] == "aftersales-service" and env["dataPackId"] == PACK and env["version"] == 1


@pytest.fixture
def handler_and_store():
    store = MemoryStore()
    plans = {"EV": load_plan("maintenance-ev.json", "sc-204"), "ICE": load_plan("maintenance-ice.json", "sc-204")}
    return LifecycleHandler(store, plans), store


async def test_enrolled_cars_get_a_maintenance_record(handler_and_store):
    handler, store = handler_and_store
    await handler.handle(enrolled(EV_VIN, "EV", odometer=1234))
    await handler.handle(enrolled(ICE_VIN, "ICE"))
    ev = await store.get_maintenance(EV_VIN)
    assert ev["odometerMi"] == 1234 and ev["dataPackId"] == PACK and ev["plan"]["items"][0]["id"] == "svc-11"
    assert (await store.get_maintenance(ICE_VIN))["plan"]["items"][0]["id"] == "svc-21"
    assert await store.pack_counts(PACK) == {"maintenance": 2, "serviceRequests": 0, "owners": 2}


async def test_handler_is_idempotent_on_event_id(handler_and_store):
    handler, store = handler_and_store
    first = enrolled(EV_VIN, "EV", event_id="evt-1")
    assert await handler.handle(first) is True
    assert await handler.handle(unenrolled(EV_VIN, event_id="evt-2")) is True
    assert await handler.handle(first) is False
    assert await store.get_owner(EV_VIN) is None and await store.get_maintenance(EV_VIN) is None


async def test_unenroll_removes_the_service_requests_too(handler_and_store):
    handler, store = handler_and_store
    await handler.handle(enrolled(EV_VIN, "EV"))
    await store.insert_service_request(
        {"requestId": "srq-1", "vin": EV_VIN, "ownerUserId": OWNER, "status": "REQUESTED", "serviceCenterId": "sc-204",
         "preferredDate": dt.date(2026, 12, 9), "channel": "APP", "dataPackId": PACK, "createdAt": dt.datetime.now(dt.UTC)}
    )
    await handler.handle(unenrolled(EV_VIN))
    assert await store.list_service_requests(EV_VIN) == []
