"""Sign-in, refresh and the token check at the gateway (ARCHITECTURE.md section 2.1)."""
from __future__ import annotations

import pytest

from testkit import assert_problem, assert_status


def test_sign_in_with_the_pack_password(gateway, contract, customer):
    resp = gateway.sign_in(customer.email, customer.password)
    assert_status(resp, 200)
    body = contract.validate_response("createToken", resp)
    assert body["accessToken"] and body["refreshToken"]
    assert 0 < body["expiresIn"] <= 3600


def test_sign_in_with_a_bad_password(gateway, contract, customer):
    resp = gateway.sign_in(customer.email, customer.password + "-wrong")
    assert_problem(resp, 401, "INVALID_CREDENTIALS")
    contract.validate_response("createToken", resp)


def test_sign_in_with_an_unknown_email(gateway, customer):
    resp = gateway.sign_in("nobody." + customer.email, customer.password)
    assert_problem(resp, 401, "INVALID_CREDENTIALS")


def test_refresh_gives_a_working_access_token(gateway, contract, customer):
    first = gateway.sign_in(customer.email, customer.password)
    assert_status(first, 200)
    resp = gateway.post("/v1/auth/refresh", json={"refreshToken": first.json()["refreshToken"]}, auth=False)
    assert_status(resp, 200)
    body = contract.validate_response("refreshToken", resp)
    me = gateway.with_token(body["accessToken"]).get("/v1/me")
    assert_status(me, 200)
    assert me.json()["userId"] == customer.user_id


def test_refresh_with_a_bad_token(gateway, contract):
    resp = gateway.post("/v1/auth/refresh", json={"refreshToken": "rt-not-a-real-token"}, auth=False)
    assert_problem(resp, 401)
    contract.validate_response("refreshToken", resp)


@pytest.mark.parametrize("path", ["/v1/me", "/v1/vehicles", "/v1/alerts"])
def test_no_token_is_rejected_at_the_gateway(gateway, contract, path):
    resp = gateway.get(path, auth=False)
    assert_problem(resp, 401)


@pytest.mark.parametrize("token", ["not-a-jwt",
                                   # a well-formed JWT with a signature from another secret
                                   "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3ItMTAwMSIsImV4cCI6NDEwMjQ0NDgwMH0."
                                   "c2lnbmF0dXJlLWZyb20tYW5vdGhlci1zZWNyZXQ"],
                         ids=["garbage", "bad-signature"])
def test_bad_token_is_rejected(gateway, token):
    resp = gateway.with_token(token).get("/v1/me")
    assert_problem(resp, 401)


def test_vehicle_route_without_token_is_rejected(gateway, ev):
    resp = gateway.get(f"/v1/vehicles/{ev.vin}/status", auth=False)
    assert_problem(resp, 401)
