import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest
import yaml

NS = {"soap": "http://schemas.xmlsoap.org/soap/envelope/", "d": "urn:dms:scheduling:v1"}
ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "contracts" / "dms-samples"


def new_contact(client):
    external_id = f"usr-{uuid.uuid4()}"
    r = client.post("/crm/v2/contacts", json={
        "externalId": external_id, "email": f"{external_id}@drivelink.test", "firstName": "Alex",
        "lastName": "Rivera", "phone": "+1 555 0100", "tier": "GOLD", "marketingOptIn": False})
    assert r.status_code == 201, r.text
    return r.json()


def test_contact_lifecycle(client):
    contact = new_contact(client)
    assert contact["id"] == f"C-{contact['externalId']}"
    assert contact["lifetimeValueUsd"] == 0 and contact["createdAt"]
    assert client.get(f"/crm/v2/contacts/{contact['id']}").json()["email"] == contact["email"]
    assert client.delete(f"/crm/v2/contacts/{contact['id']}").status_code == 204
    assert client.get(f"/crm/v2/contacts/{contact['id']}").status_code == 404


def test_cases(client):
    contact = new_contact(client)
    r = client.post("/crm/v2/cases", json={"contactId": contact["id"], "subject": "Remote unlock",
                                           "description": "Agent sent UNLOCK", "channel": "CARE",
                                           "vin": "DLEV26AURA0000101"})
    assert r.status_code == 201
    case = r.json()
    assert case["caseNumber"].startswith("CS-") and case["caseNumber"][3:].isdigit()
    assert case["status"] == "NEW" and case["contactId"] == contact["id"]
    cases = client.get(f"/crm/v2/contacts/{contact['id']}/cases").json()
    assert [c["caseNumber"] for c in cases] == [case["caseNumber"]]


def test_crm_unavailable(client):
    r = client.get("/crm/v2/contacts/C-nobody", headers={"X-Scenario": "crm-unavailable"})
    assert r.status_code == 503


def soap(client, action, element, fields, scenario=None):
    inner = "".join(f"<{k}>{v}</{k}>" for k, v in fields.items())
    body = (f'<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="{NS["soap"]}"><soap:Body>'
            f'<{element} xmlns="{NS["d"]}">{inner}</{element}></soap:Body></soap:Envelope>')
    headers = {"Content-Type": "text/xml; charset=utf-8", "SOAPAction": f'"urn:dms:{action}"'}
    if scenario:
        headers["X-Scenario"] = scenario
    r = client.post("/dms/ServiceScheduling.svc", content=body.encode(), headers=headers)
    return r, ET.fromstring(r.content)


BOOK = {"Vin": "DLEV26AURA0000101", "DealerCode": "sc-415", "RequestedDate": "2026-12-01",
        "Concern": "Annual service", "CustomerRef": "usr-1001"}


def test_book_appointment(client):
    r, doc = soap(client, "BookAppointment", "BookAppointmentRequest", BOOK)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/xml")
    resp = doc.find("soap:Body/d:BookAppointmentResponse", NS)
    assert resp is not None
    assert resp.findtext("d:AppointmentId", namespaces=NS).startswith("APT-")
    assert resp.findtext("d:AppointmentId", namespaces=NS)[4:].isdigit()
    assert resp.findtext("d:Status", namespaces=NS) == "CONFIRMED"
    assert resp.findtext("d:ScheduledDate", namespaces=NS) == "2026-12-01"
    assert resp.findtext("d:DealerName", namespaces=NS) == "Lakeside EV Center"


def test_book_appointment_no_slots(client):
    r, doc = soap(client, "BookAppointment", "BookAppointmentRequest", BOOK, scenario="dms-no-slots")
    assert r.status_code == 500
    fault = doc.find("soap:Body/soap:Fault", NS)
    assert fault.findtext("faultcode") == "soap:Server"
    assert fault.findtext("faultstring") == "NoAvailability"


@pytest.mark.parametrize("code,name", [("sc-204", "Harborview Auto Service"),
                                       ("sc-311", "Northgate Motors Service"),
                                       ("sc-415", "Lakeside EV Center")])
def test_get_dealer(client, code, name):
    r, doc = soap(client, "GetDealer", "GetDealerRequest", {"DealerCode": code})
    assert r.status_code == 200
    resp = doc.find("soap:Body/d:GetDealerResponse", NS)
    assert resp.findtext("d:DealerCode", namespaces=NS) == code
    assert resp.findtext("d:Name", namespaces=NS) == name
    for key in ("Address", "Phone", "Hours"):
        assert resp.findtext(f"d:{key}", namespaces=NS)


def test_unknown_dealer_is_client_fault(client):
    r, doc = soap(client, "GetDealer", "GetDealerRequest", {"DealerCode": "sc-999"})
    assert r.status_code == 500
    assert doc.find("soap:Body/soap:Fault", NS).findtext("faultcode") == "soap:Client"


@pytest.mark.sim_only
def test_samples_replay(client):
    """The request samples give the response samples (ids differ)."""
    for action in ("BookAppointment", "GetDealer"):
        raw = (SAMPLES / f"{action}.request.xml").read_bytes()
        r = client.post("/dms/ServiceScheduling.svc", content=raw,
                        headers={"Content-Type": "text/xml; charset=utf-8", "SOAPAction": f'"urn:dms:{action}"'})
        assert r.status_code == 200, r.text
        expected = ET.parse(SAMPLES / (f"{action}.response.xml" if action == "BookAppointment"
                                       else "GetDealer.response.sc-204.xml")).getroot()
        got = ET.fromstring(r.content)
        exp_el = expected.find("soap:Body", NS)[0]
        got_el = got.find("soap:Body", NS)[0]
        assert exp_el.tag == got_el.tag
        assert [c.tag for c in exp_el] == [c.tag for c in got_el]


def test_all_sample_files_parse():
    for path in SAMPLES.glob("*.xml"):
        ET.parse(path)
    ET.parse(SAMPLES / "ServiceScheduling.wsdl")
    for name in ("tsp.openapi.yaml", "crm.openapi.yaml"):
        assert yaml.safe_load((ROOT / "contracts" / name).read_text())["openapi"].startswith("3.")


@pytest.mark.sim_only
def test_sim_hooks(client, vin):
    client.post("/tsp/v1/enrollments", json={"vin": vin, "powertrain": "ICE"})
    state = client.get("/__sim/state").json()
    assert vin in state["tsp"]["vehicles"]
    assert client.post("/__sim/reset").status_code == 200
    assert client.get("/__sim/state").json()["counts"]["tspVehicles"] == 0


def test_health_and_unknown_path(client):
    health = client.get("/healthz").json()
    assert health["status"] == "UP" and health["service"] == "upstream-sim"
    r = client.get("/nope")
    assert r.status_code == 404
    assert r.headers["content-type"].startswith("application/problem+json")


def test_correlation_id_echo(client):
    r = client.get("/healthz", headers={"X-Correlation-Id": "corr-123"})
    assert r.headers["x-correlation-id"] == "corr-123"
