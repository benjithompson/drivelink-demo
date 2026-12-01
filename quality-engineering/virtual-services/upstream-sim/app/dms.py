"""DMS — Dealer Management System, SOAP 1.1 (ARCHITECTURE.md section 7.3)."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape

from fastapi import APIRouter, Request
from fastapi.responses import Response

from .common import now_iso, problem, scenario
from .state import SimState

router = APIRouter()

PATH = "/dms/ServiceScheduling.svc"
NS = "urn:dms:scheduling:v1"
SOAP_NS = "http://schemas.xmlsoap.org/soap/envelope/"
XML_TYPE = "text/xml; charset=utf-8"
WSDL_FILE = Path(__file__).resolve().parent.parent / "contracts" / "dms-samples" / "ServiceScheduling.wsdl"

DEALERS = {
    "sc-204": {
        "Name": "Harborview Auto Service",
        "Address": "120 Marina Way, Harbor District",
        "Phone": "+1 555 0142",
        "Hours": "7am - 6pm",
    },
    "sc-311": {
        "Name": "Northgate Motors Service",
        "Address": "88 Northgate Parkway, Northgate",
        "Phone": "+1 555 0177",
        "Hours": "8am - 7pm",
    },
    "sc-415": {
        "Name": "Lakeside EV Center",
        "Address": "2210 Lakeshore Drive, Lakeside",
        "Phone": "+1 555 0195",
        "Hours": "7am - 5pm",
    },
}

BOOK_FIELDS = ("Vin", "DealerCode", "RequestedDate", "Concern", "CustomerRef")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def envelope(inner: str) -> str:
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<soap:Envelope xmlns:soap="{SOAP_NS}">\n'
        f"  <soap:Body>\n{inner}  </soap:Body>\n"
        "</soap:Envelope>\n"
    )


def operation_response(name: str, fields: dict[str, str]) -> str:
    rows = "".join(f"      <{k}>{escape(str(v))}</{k}>\n" for k, v in fields.items())
    return envelope(f'    <{name} xmlns="{NS}">\n{rows}    </{name}>\n')


def fault(code: str, string: str, detail_code: str, message: str) -> str:
    return envelope(
        "    <soap:Fault>\n"
        f"      <faultcode>{code}</faultcode>\n"
        f"      <faultstring>{escape(string)}</faultstring>\n"
        "      <detail>\n"
        f'        <DmsFault xmlns="{NS}">\n'
        f"          <Code>{escape(detail_code)}</Code>\n"
        f"          <Message>{escape(message)}</Message>\n"
        "        </DmsFault>\n"
        "      </detail>\n"
        "    </soap:Fault>\n"
    )


def _xml(body: str, status: int = 200) -> Response:
    return Response(content=body, status_code=status, media_type=XML_TYPE)


def _client_fault(string: str, message: str) -> Response:
    return _xml(fault("soap:Client", string, string, message), 500)


def parse_operation(raw: bytes) -> tuple[str, dict[str, str]]:
    """Return the body element local name and its child values (by local name)."""
    root = ET.fromstring(raw)
    if _local(root.tag) != "Envelope":
        raise ValueError("root element is not a SOAP Envelope")
    body = next((c for c in root if _local(c.tag) == "Body"), None)
    if body is None or len(body) == 0:
        raise ValueError("SOAP Body is missing or empty")
    op = body[0]
    values = {_local(child.tag): (child.text or "").strip() for child in op}
    return _local(op.tag), values


@router.get(PATH)
async def wsdl(request: Request):
    if "wsdl" in {k.lower() for k in request.query_params.keys()} and WSDL_FILE.is_file():
        return Response(content=WSDL_FILE.read_bytes(), media_type=XML_TYPE)
    return problem(request, 405, "METHOD_NOT_ALLOWED", "Use POST with a SOAP 1.1 envelope, or GET ?wsdl")


@router.post(PATH)
async def soap(request: Request):
    sim: SimState = request.app.state.sim
    action = (request.headers.get("soapaction") or "").strip().strip('"').strip()
    try:
        element, values = parse_operation(await request.body())
    except (ET.ParseError, ValueError) as exc:
        return _client_fault("InvalidRequest", f"The request is not a valid SOAP 1.1 envelope: {exc}")
    expected = f"urn:dms:{element.removesuffix('Request')}"
    if not action:
        action = expected
    if action != expected:
        return _client_fault("ActionMismatch", f"SOAPAction {action} does not match body element {element}")

    if action == "urn:dms:BookAppointment":
        missing = [f for f in ("Vin", "DealerCode", "RequestedDate") if not values.get(f)]
        if missing:
            return _client_fault("InvalidRequest", f"Missing elements: {', '.join(missing)}")
        dealer = DEALERS.get(values["DealerCode"])
        if dealer is None:
            return _client_fault("UnknownDealer", f"Dealer {values['DealerCode']} does not exist")
        if scenario(request) == "dms-no-slots":
            return _xml(fault("soap:Server", "NoAvailability", "NO_AVAILABILITY",
                              f"{dealer['Name']} has no free slot on {values['RequestedDate']}"), 500)
        sim.appointment_seq += 1
        appointment_id = f"APT-{sim.appointment_seq}"
        sim.appointments[appointment_id] = {
            "AppointmentId": appointment_id,
            **{f: values.get(f, "") for f in BOOK_FIELDS},
            "Status": "CONFIRMED",
            "DealerName": dealer["Name"],
            "bookedAt": now_iso(),
        }
        return _xml(operation_response("BookAppointmentResponse", {
            "AppointmentId": appointment_id,
            "Status": "CONFIRMED",
            "ScheduledDate": values["RequestedDate"],
            "DealerName": dealer["Name"],
        }))

    if action == "urn:dms:GetDealer":
        code = values.get("DealerCode", "")
        dealer = DEALERS.get(code)
        if dealer is None:
            return _client_fault("UnknownDealer", f"Dealer {code or '(empty)'} does not exist")
        return _xml(operation_response("GetDealerResponse", {"DealerCode": code, **dealer}))

    return _client_fault("UnknownAction", f"SOAPAction {action} is not supported")
