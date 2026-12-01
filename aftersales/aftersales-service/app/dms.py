"""SOAP 1.1 client for the Dealer DMS upstream (ARCHITECTURE.md section 7.3).

Requests are string templates with escaped values. Answers are parsed with xml.etree.
The parser matches elements by local name, so it accepts qualified and unqualified children.
"""

from __future__ import annotations

import datetime as dt
import time
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

import httpx

from .context import outbound_headers
from .logs import fields, log

SOAP_ENV_NS = "http://schemas.xmlsoap.org/soap/envelope/"
DMS_NS = "urn:dms:scheduling:v1"
DMS_PATH = "/dms/ServiceScheduling.svc"

_ENVELOPE = (
    '<?xml version="1.0" encoding="utf-8"?>\n'
    f'<soap:Envelope xmlns:soap="{SOAP_ENV_NS}" xmlns:dms="{DMS_NS}">\n'
    "  <soap:Body>\n{body}\n  </soap:Body>\n"
    "</soap:Envelope>\n"
)

BOOK_APPOINTMENT = """    <dms:BookAppointmentRequest>
      <dms:Vin>{vin}</dms:Vin>
      <dms:DealerCode>{dealer_code}</dms:DealerCode>
      <dms:RequestedDate>{requested_date}</dms:RequestedDate>
      <dms:Concern>{concern}</dms:Concern>
      <dms:CustomerRef>{customer_ref}</dms:CustomerRef>
    </dms:BookAppointmentRequest>"""

GET_DEALER = """    <dms:GetDealerRequest>
      <dms:DealerCode>{dealer_code}</dms:DealerCode>
    </dms:GetDealerRequest>"""


class DmsFault(Exception):
    """The DMS answered with a SOAP Fault (for example `NoAvailability`)."""

    def __init__(self, faultcode: str, faultstring: str) -> None:
        super().__init__(f"{faultcode}: {faultstring}")
        self.faultcode = faultcode
        self.faultstring = faultstring


class DmsError(Exception):
    """The DMS call failed without a SOAP Fault (network error, bad HTTP status, unreadable XML)."""


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, name: str) -> ET.Element | None:
    for child in el:
        if _local(child.tag) == name:
            return child
    return None


def _text(el: ET.Element, name: str) -> str | None:
    child = _child(el, name)
    return None if child is None or child.text is None else child.text.strip()


def render(template: str, **values: object) -> str:
    return _ENVELOPE.format(body=template.format(**{k: escape(str(v)) for k, v in values.items()}))


def parse_response(content: bytes, status_code: int, expected: str) -> ET.Element:
    """Return the `expected` response element, or raise DmsFault / DmsError."""
    try:
        root = ET.fromstring(content)
    except ET.ParseError as exc:
        raise DmsError(f"HTTP {status_code}: answer is not XML ({exc})") from None
    body = _child(root, "Body") if _local(root.tag) == "Envelope" else None
    if body is None:
        raise DmsError(f"HTTP {status_code}: no SOAP Body")
    fault = _child(body, "Fault")
    if fault is not None:
        raise DmsFault(_text(fault, "faultcode") or "", _text(fault, "faultstring") or "")
    if status_code != 200:
        raise DmsError(f"HTTP {status_code} without a SOAP Fault")
    answer = _child(body, expected)
    if answer is None:
        raise DmsError(f"no {expected} in the SOAP Body")
    return answer


class DmsClient:
    def __init__(self, base_url: str, timeout_s: float, cache_ttl_s: float, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._http = httpx.AsyncClient(base_url=base_url, timeout=timeout_s, transport=transport)
        self._cache_ttl_s = cache_ttl_s
        self._dealers: dict[str, tuple[float, dict]] = {}

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _call(self, action: str, envelope: str, expected: str) -> ET.Element:
        headers = {
            "Content-Type": "text/xml; charset=utf-8",
            "SOAPAction": f'"urn:dms:{action}"',
            **outbound_headers(),
        }
        start = time.perf_counter()
        status: int | None = None
        try:
            resp = await self._http.post(DMS_PATH, content=envelope.encode(), headers=headers)
            status = resp.status_code
        except httpx.HTTPError as exc:
            raise DmsError(f"{type(exc).__name__}: {exc}") from exc
        finally:
            ms = round((time.perf_counter() - start) * 1000, 1)
            log.info("upstream call", extra=fields(upstream="dms", method="POST", path=DMS_PATH, action=action, status=status, ms=ms))
        return parse_response(resp.content, resp.status_code, expected)

    async def book_appointment(self, vin: str, dealer_code: str, requested_date: dt.date, concern: str, customer_ref: str) -> dict:
        envelope = render(
            BOOK_APPOINTMENT, vin=vin, dealer_code=dealer_code, requested_date=requested_date.isoformat(),
            concern=concern, customer_ref=customer_ref,
        )
        answer = await self._call("BookAppointment", envelope, "BookAppointmentResponse")
        appointment_id = _text(answer, "AppointmentId")
        if not appointment_id:
            raise DmsError("BookAppointmentResponse has no AppointmentId")
        scheduled = _text(answer, "ScheduledDate")
        return {
            "appointmentId": appointment_id,
            "status": _text(answer, "Status"),
            "scheduledDate": dt.date.fromisoformat(scheduled[:10]) if scheduled else requested_date,
            "dealerName": _text(answer, "DealerName"),
        }

    async def get_dealer(self, dealer_code: str) -> dict:
        """Dealer from `GetDealer`, cached for `cache_ttl_s` seconds."""
        cached = self._dealers.get(dealer_code)
        if cached and cached[0] > time.monotonic():
            return dict(cached[1])
        answer = await self._call("GetDealer", render(GET_DEALER, dealer_code=dealer_code), "GetDealerResponse")
        dealer = {
            "id": _text(answer, "DealerCode") or dealer_code,
            "name": _text(answer, "Name") or dealer_code,
            "address": _text(answer, "Address") or "",
            "phone": _text(answer, "Phone"),
            "hours": _text(answer, "Hours"),
        }
        self._dealers[dealer_code] = (time.monotonic() + self._cache_ttl_s, dealer)
        return dict(dealer)
