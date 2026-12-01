"""Fake Dealer DMS upstream for tests (SOAP 1.1, ARCHITECTURE.md section 7.3).

In component tests it runs in process (httpx.ASGITransport). For a manual end-to-end check run it as a server:

    .venv/bin/python -m tests.fakes.fake_dms --port 17392

`GET /_calls` returns the received requests. `DELETE /_calls` clears them.
Scenario `dms-no-slots` answers BookAppointment with a SOAP Fault `NoAvailability`.
"""

from __future__ import annotations

import argparse
import itertools
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

from fastapi import FastAPI, Request
from fastapi.responses import Response

SOAP = "http://schemas.xmlsoap.org/soap/envelope/"
NS = "urn:dms:scheduling:v1"
# Same dealers as quality-engineering/virtual-services/upstreams/data/dms/dealers.csv.
DEALERS = {
    "sc-204": ("Harborview Auto Service", "120 Marina Way, Harbor District", "+1 555 0142", "7am - 6pm"),
    "sc-311": ("Northgate Motors Service", "88 Northgate Parkway, Northgate", "+1 555 0177", "8am - 7pm"),
    "sc-415": ("Lakeside EV Center", "2210 Lakeshore Drive, Lakeside", "+1 555 0195", "7am - 5pm"),
}


def _envelope(body: str) -> str:
    return f'<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="{SOAP}"><soap:Body>{body}</soap:Body></soap:Envelope>'


def _fault(faultstring: str) -> Response:
    body = f"<soap:Fault><faultcode>soap:Server</faultcode><faultstring>{escape(faultstring)}</faultstring></soap:Fault>"
    return Response(_envelope(body), status_code=500, media_type="text/xml; charset=utf-8")


def _ok(body: str) -> Response:
    return Response(_envelope(body), status_code=200, media_type="text/xml; charset=utf-8")


def _values(request_el: ET.Element) -> dict[str, str]:
    return {child.tag.rsplit("}", 1)[-1]: (child.text or "").strip() for child in request_el}


def create_fake_dms() -> FastAPI:
    app = FastAPI(title="fake DMS")
    app.state.calls = []
    numbers = itertools.count(500001)

    @app.post("/dms/ServiceScheduling.svc")
    async def scheduling(request: Request) -> Response:
        raw = await request.body()
        action = request.headers.get("soapaction", "").strip('"')
        try:
            body = ET.fromstring(raw).find(f"{{{SOAP}}}Body")
            request_el = next(iter(body))
            values = _values(request_el)
        except Exception:
            return _fault("BadRequest")
        app.state.calls.append({"action": action, "headers": dict(request.headers), "values": values, "body": raw.decode()})
        if action == "urn:dms:GetDealer":
            dealer = DEALERS.get(values.get("DealerCode", ""))
            if dealer is None:
                return _fault("UnknownDealer")
            name, address, phone, hours = (escape(v) for v in dealer)
            return _ok(
                f'<GetDealerResponse xmlns="{NS}"><DealerCode>{escape(values["DealerCode"])}</DealerCode><Name>{name}</Name>'
                f"<Address>{address}</Address><Phone>{phone}</Phone><Hours>{hours}</Hours></GetDealerResponse>"
            )
        if action == "urn:dms:BookAppointment":
            if request.headers.get("x-scenario") == "dms-no-slots":
                return _fault("NoAvailability")
            dealer = DEALERS.get(values.get("DealerCode", ""))
            if dealer is None:
                return _fault("UnknownDealer")
            return _ok(
                f'<BookAppointmentResponse xmlns="{NS}"><AppointmentId>APT-{next(numbers)}</AppointmentId>'
                f"<Status>CONFIRMED</Status><ScheduledDate>{escape(values.get('RequestedDate', ''))}</ScheduledDate>"
                f"<DealerName>{escape(dealer[0])}</DealerName></BookAppointmentResponse>"
            )
        return _fault("UnknownAction")

    @app.get("/_calls")
    async def calls():
        return app.state.calls

    @app.delete("/_calls")
    async def clear():
        app.state.calls.clear()
        return {"cleared": True}

    return app


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=17392)
    args = parser.parse_args()
    uvicorn.run(create_fake_dms(), host="127.0.0.1", port=args.port, log_level="warning")
