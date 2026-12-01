"""CRM contract, ARCHITECTURE.md section 7.2."""
import re

import pytest

from conftest import expect_baseline, is_problem, new_user_id

CASE_NUMBER = re.compile(r"^CS-\d+$")
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")


def contact_body(external_id, **over):
    body = {"externalId": external_id, "email": f"{external_id}@drivelink.test", "firstName": "Casey",
            "lastName": "Conformance", "phone": "+1 555 0100", "tier": "STANDARD", "marketingOptIn": False}
    body.update(over)
    return body


@pytest.fixture(scope="module")
def contact(crm):
    """A new contact for this module, deleted after it."""
    external_id = new_user_id()
    reply = crm.post("/crm/v2/contacts", contact_body(external_id))
    assert reply.status == 201, reply
    contact_id = reply.json()["id"]
    yield contact_id
    crm.delete(f"/crm/v2/contacts/{contact_id}")


def test_create_contact(crm):
    external_id = new_user_id()
    reply = crm.post("/crm/v2/contacts", contact_body(external_id, marketingOptIn=True, phone=None))
    try:
        assert reply.status == 201, reply
        body = reply.json()
        assert body["id"] == f"C-{external_id}"
        assert body["externalId"] == external_id and body["email"] == f"{external_id}@drivelink.test"
        assert (body["firstName"], body["lastName"], body["tier"]) == ("Casey", "Conformance", "STANDARD")
        assert body["phone"] is None and body["marketingOptIn"] is True
        assert body["lifetimeValueUsd"] == 0 and ISO.match(body["createdAt"]), body
    finally:
        crm.delete(f"/crm/v2/contacts/C-{external_id}")


def test_get_contact(crm, contact):
    reply = crm.get(f"/crm/v2/contacts/{contact}")
    assert reply.status == 200, reply
    body = reply.json()
    assert body["id"] == contact and body["externalId"] == contact[2:]
    assert body["phone"] == "+1 555 0100" and body["marketingOptIn"] is False and body["lifetimeValueUsd"] == 0


def test_unknown_contact_gives_404(crm):
    unknown = f"C-{new_user_id()}"
    is_problem(crm.get(f"/crm/v2/contacts/{unknown}"), 404)
    is_problem(crm.get(f"/crm/v2/contacts/{unknown}/cases"), 404)
    is_problem(crm.post("/crm/v2/cases", {"contactId": unknown, "subject": "x", "description": "x", "channel": "CARE"}), 404)


def test_cases(crm, contact):
    reply = crm.get(f"/crm/v2/contacts/{contact}/cases")
    assert reply.status == 200 and reply.json() == [], reply
    created = []
    for subject, vin in (("Door will not lock", "DLEV26CONF0000001"), ("Charging question", None)):
        body = {"contactId": contact, "subject": subject, "description": f"{subject} (conformance)", "channel": "CARE"}
        if vin:
            body["vin"] = vin
        reply = crm.post("/crm/v2/cases", body)
        assert reply.status == 201, reply
        case = reply.json()
        assert CASE_NUMBER.match(case["caseNumber"]), case
        assert (case["contactId"], case["subject"], case["status"]) == (contact, subject, "NEW")
        assert ISO.match(case["createdAt"]), case
        created.append(case["caseNumber"])
    assert created[0] != created[1]
    reply = crm.get(f"/crm/v2/contacts/{contact}/cases")
    assert reply.status == 200, reply
    listed = reply.json()
    assert sorted(c["caseNumber"] for c in listed) == sorted(created)
    assert all(c["contactId"] == contact and c["status"] == "NEW" for c in listed)


def test_text_with_quotes_and_new_lines_is_valid_json(crm):
    external_id = new_user_id()
    reply = crm.post("/crm/v2/contacts", contact_body(external_id, lastName='O"Brien \\ Jr'))
    assert reply.status == 201 and reply.json()["lastName"] == 'O"Brien \\ Jr', reply
    contact_id = reply.json()["id"]
    try:
        assert crm.get(f"/crm/v2/contacts/{contact_id}").json()["lastName"] == 'O"Brien \\ Jr'
        text = 'Customer said "it beeps"\nSecond line'
        reply = crm.post("/crm/v2/cases", {"contactId": contact_id, "subject": text, "description": text, "channel": "CARE"})
        assert reply.status == 201 and reply.json()["subject"] == text, reply
        listed = crm.get(f"/crm/v2/contacts/{contact_id}/cases").json()
        assert [(c["subject"], c["description"]) for c in listed] == [(text, text)]
    finally:
        crm.delete(f"/crm/v2/contacts/{contact_id}")


def test_cases_are_per_contact(crm, contact):
    other = crm.post("/crm/v2/contacts", contact_body(new_user_id())).json()["id"]
    try:
        assert crm.post("/crm/v2/cases", {"contactId": other, "subject": "Other", "description": "d",
                                          "channel": "CARE"}).status == 201
        numbers = [c["contactId"] for c in crm.get(f"/crm/v2/contacts/{contact}/cases").json()]
        assert other not in numbers
        assert [c["contactId"] for c in crm.get(f"/crm/v2/contacts/{other}/cases").json()] == [other]
    finally:
        crm.delete(f"/crm/v2/contacts/{other}")


def test_delete_contact(crm):
    contact_id = crm.post("/crm/v2/contacts", contact_body(new_user_id())).json()["id"]
    assert crm.post("/crm/v2/cases", {"contactId": contact_id, "subject": "s", "description": "d",
                                      "channel": "CARE"}).status == 201
    reply = crm.delete(f"/crm/v2/contacts/{contact_id}")
    assert reply.status == 204 and reply.text == "", reply
    is_problem(crm.get(f"/crm/v2/contacts/{contact_id}"), 404)
    is_problem(crm.get(f"/crm/v2/contacts/{contact_id}/cases"), 404)
    assert crm.delete(f"/crm/v2/contacts/{contact_id}").status == 204  # idempotent


def test_crm_unavailable(crm, contact):
    is_problem(crm.get(f"/crm/v2/contacts/{contact}", scenario="crm-unavailable"), 503)
    is_problem(crm.post("/crm/v2/contacts", contact_body(new_user_id()), scenario="crm-unavailable"), 503)
    is_problem(crm.post("/crm/v2/cases", {"contactId": contact, "subject": "s"}, scenario="crm-unavailable"), 503)
    assert crm.get(f"/crm/v2/contacts/{contact}").status == 200


@pytest.mark.skipif(not expect_baseline(), reason="EXPECT_BASELINE=1 is not set")
def test_baseline_contact(crm):
    reply = crm.get("/crm/v2/contacts/C-usr-1001")
    assert reply.status == 200, reply
    body = reply.json()
    assert (body["externalId"], body["email"]) == ("usr-1001", "alex.rivera@drivelink.test")
    assert (body["firstName"], body["lastName"]) == ("Alex", "Rivera")
