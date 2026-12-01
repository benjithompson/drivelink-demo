"""Flow (b): the agent books a service in the Care Console API. The customer then sees the
confirmation in the public API.

Path of the data: care-bff -> aftersales-service -> DMS stand-in (SOAP BookAppointment);
aftersales publishes ServiceRequestConfirmed -> notification-service makes the SERVICE_DUE alert.
"""
from __future__ import annotations

import datetime as dt

import pytest

from care import EVENT_TIMEOUT_S, service_requests, vehicle_360
from testkit import assert_status, wait_for

pytestmark = pytest.mark.slow

DEALER = ("sc-415", "Lakeside EV Center")


def test_agent_booking_reaches_the_customer(gateway, contract, care, ev_owner):
    customer = ev_owner.customers[0]
    vin = customer.vehicles[0].vin
    api = gateway.signed_in(customer.email, customer.password)
    date = (dt.date.today() + dt.timedelta(days=12)).isoformat()

    resp = care.book_service(vin, {"serviceCenterId": DEALER[0], "preferredDate": date,
                                   "notes": "qe-e2e: booked by the agent"})
    assert_status(resp, 201)
    booking = resp.json()
    assert booking["status"] == "CONFIRMED", booking

    def customer_alert():
        r = api.get("/v1/alerts", params={"vin": vin})
        assert_status(r, 200)
        return next((a for a in r.json() if a["type"] == "SERVICE_DUE"
                     and a["title"] == "Service appointment confirmed"), None)

    alert = wait_for(customer_alert, timeout_s=EVENT_TIMEOUT_S, what="SERVICE_DUE alert for the customer")
    contract.validate_schema("Alert", alert)
    assert date in alert["body"] and DEALER[1] in alert["body"], alert["body"]

    maintenance = api.get(f"/v1/vehicles/{vin}/maintenance")
    assert_status(maintenance, 200)
    contract.validate_response("getMaintenance", maintenance)

    # The agent sees the booking with channel CARE in Customer 360.
    rows = service_requests(vehicle_360(care.customer_360(customer.user_id), vin))
    row = next((r for r in rows if r.get("requestId") == booking["requestId"]), None)
    assert row is not None, f"booking {booking['requestId']} not in Customer 360: {rows}"
    assert row.get("status") == "CONFIRMED"
    assert row.get("channel") == "CARE"
    assert row.get("dmsAppointmentId", "APT-").startswith("APT-")
