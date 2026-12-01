"""DMS contract (SOAP 1.1), ARCHITECTURE.md section 7.3."""
import random
import re
import xml.etree.ElementTree as ET

import pytest

from conftest import new_vin

PATH = "/dms/ServiceScheduling.svc"
NS = "urn:dms:scheduling:v1"
SOAP = "http://schemas.xmlsoap.org/soap/envelope/"
DEALERS = {
    "sc-204": "Harborview Auto Service",
    "sc-311": "Northgate Motors Service",
    "sc-415": "Lakeside EV Center",
}


def envelope(operation, fields):
    rows = "".join(f"      <{k}>{v}</{k}>\n" for k, v in fields.items())
    return (f'<?xml version="1.0" encoding="utf-8"?>\n<soap:Envelope xmlns:soap="{SOAP}">\n  <soap:Body>\n'
            f'    <{operation} xmlns="{NS}">\n{rows}    </{operation}>\n  </soap:Body>\n</soap:Envelope>\n')


def call(dms, action, operation, fields, quoted=True, scenario=None):
    value = f'"urn:dms:{action}"' if quoted else f"urn:dms:{action}"
    reply = dms.request("POST", PATH, data=envelope(operation, fields), scenario=scenario,
                        headers={"Content-Type": "text/xml; charset=utf-8", "SOAPAction": value})
    assert reply.header("content-type").startswith("text/xml"), reply.headers
    return reply, ET.fromstring(reply.text)


def child(root, path):
    node = root.find(path, {"s": SOAP, "d": NS})
    assert node is not None, f"{path} not in {ET.tostring(root, encoding='unicode')[:400]}"
    return node.text


def book_fields(dealer="sc-204"):
    day = random.randint(1, 28)
    return {"Vin": new_vin("EV"), "DealerCode": dealer, "RequestedDate": f"2027-03-{day:02d}",
            "Concern": "Conformance check", "CustomerRef": "usr-conformance"}


@pytest.mark.parametrize("dealer", sorted(DEALERS))
def test_book_appointment(dms, dealer):
    fields = book_fields(dealer)
    reply, root = call(dms, "BookAppointment", "BookAppointmentRequest", fields)
    assert reply.status == 200, reply
    base = "s:Body/d:BookAppointmentResponse/d:"
    assert re.match(r"^APT-\d+$", child(root, base + "AppointmentId"))
    assert child(root, base + "Status") == "CONFIRMED"
    assert child(root, base + "ScheduledDate") == fields["RequestedDate"]
    assert child(root, base + "DealerName") == DEALERS[dealer]


def test_book_appointment_without_quotes_in_soapaction(dms):
    fields = book_fields("sc-311")
    reply, root = call(dms, "BookAppointment", "BookAppointmentRequest", fields, quoted=False)
    assert reply.status == 200, reply
    assert child(root, "s:Body/d:BookAppointmentResponse/d:ScheduledDate") == fields["RequestedDate"]


def test_appointment_ids_differ(dms):
    ids = set()
    for _ in range(3):
        reply, root = call(dms, "BookAppointment", "BookAppointmentRequest", book_fields())
        assert reply.status == 200, reply
        ids.add(child(root, "s:Body/d:BookAppointmentResponse/d:AppointmentId"))
    assert len(ids) == 3


def test_dms_no_slots(dms):
    reply, root = call(dms, "BookAppointment", "BookAppointmentRequest", book_fields("sc-415"), scenario="dms-no-slots")
    assert reply.status == 500, reply
    assert child(root, "s:Body/s:Fault/faultcode") == "soap:Server"
    assert child(root, "s:Body/s:Fault/faultstring") == "NoAvailability"


@pytest.mark.parametrize("dealer", sorted(DEALERS))
def test_get_dealer(dms, dealer):
    reply, root = call(dms, "GetDealer", "GetDealerRequest", {"DealerCode": dealer})
    assert reply.status == 200, reply
    base = "s:Body/d:GetDealerResponse/d:"
    assert child(root, base + "DealerCode") == dealer
    assert child(root, base + "Name") == DEALERS[dealer]
    for name in ("Address", "Phone", "Hours"):
        assert child(root, base + name)


def test_unknown_dealer_is_a_client_fault(dms):
    reply, root = call(dms, "GetDealer", "GetDealerRequest", {"DealerCode": "sc-999"})
    assert reply.status == 500, reply
    assert child(root, "s:Body/s:Fault/faultcode") == "soap:Client"
    assert child(root, "s:Body/s:Fault/faultstring") == "UnknownDealer"
    reply, root = call(dms, "BookAppointment", "BookAppointmentRequest", book_fields("sc-999"))
    assert reply.status == 500 and child(root, "s:Body/s:Fault/faultstring") == "UnknownDealer"
