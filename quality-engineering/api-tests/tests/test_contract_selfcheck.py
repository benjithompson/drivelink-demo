"""Check the validator itself against the contract examples. Needs no environment.

Every named example in examples/ must pass, and the raw bad payload must fail.
If this file fails, the other tests cannot trust their schema checks.
"""
from __future__ import annotations

import json

import pytest

from testkit import load_contract, settings

pytestmark = pytest.mark.offline

EXAMPLES = settings.contract_path.parent / "examples"
INDEX = json.loads((EXAMPLES / "index.json").read_text()) if (EXAMPLES / "index.json").is_file() else []


class FakeResponse:
    def __init__(self, status: int, content_type: str | None, body: bytes):
        self.status_code = status
        self.headers = {"Content-Type": content_type} if content_type else {}
        self.content = body
        self.text = body.decode()

    def json(self):
        return json.loads(self.content)


def _cases() -> list:
    cases = []
    for entry in INDEX:
        name = entry.get("file") or f"{entry['operationId']}/{entry['status']}.{entry.get('example')}"
        if "bad-payload" in name:
            continue  # on purpose not valid; see test_bad_payload_fails
        cases.append(pytest.param(entry, id=name))
    return cases


@pytest.mark.parametrize("entry", _cases())
def test_contract_example_is_valid(entry):
    contract = load_contract(settings.contract_path)
    body = (EXAMPLES / entry["file"]).read_bytes() if entry.get("file") and entry.get("contentType") else b""
    contract.validate_response(entry["operationId"], FakeResponse(entry["status"], entry.get("contentType"), body))


@pytest.mark.parametrize("raw", sorted((settings.contract_path.parent / "examples-raw").glob("*.json")),
                         ids=lambda p: p.name)
def test_bad_payload_fails(raw):
    contract = load_contract(settings.contract_path)
    operation_id = raw.name.split(".")[0]
    with pytest.raises(AssertionError, match="does not match the contract"):
        contract.validate_response(operation_id, FakeResponse(200, "application/json", raw.read_bytes()))


def test_undocumented_status_fails():
    contract = load_contract(settings.contract_path)
    with pytest.raises(AssertionError, match="not documented"):
        contract.validate_response("getHealth", FakeResponse(418, "application/json", b"{}"))
