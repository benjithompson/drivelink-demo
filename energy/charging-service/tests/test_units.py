"""Unit tests: validation messages, token checks, the lifecycle handler."""

from __future__ import annotations

import pytest
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

from app.auth import verify_token
from app.events import LifecycleHandler, envelope
from app.main import load_seed
from app.models import ChargeSettings, ClimatePresets
from app.problems import Problem, validation_detail
from app.store import MemoryStore
from tests.conftest import EV_VIN, ICE_VIN, OWNER, PACK, SECRET, enrolled, make_token, unenrolled


def detail_for(model, payload) -> str:
    with pytest.raises(ValidationError) as info:
        model.model_validate(payload)
    errors = [dict(e, loc=("body", *e["loc"])) for e in info.value.errors()]
    return validation_detail(errors)


def test_seeds_match_the_contract_schemas():
    assert ChargeSettings.model_validate(load_seed("charge-settings.json")).acTargetPct == 80
    assert ChargeSettings.model_validate(load_seed("charge-settings.json")).dcTargetPct == 90
    assert len(ClimatePresets.model_validate(load_seed("climate-presets.json")).presets) == 4


@pytest.mark.parametrize("value", [45, 85, 110, "80", 80.5, None])
def test_target_pct_message_matches_the_contract_example(value):
    payload = load_seed("charge-settings.json") | {"acTargetPct": value}
    assert detail_for(ChargeSettings, payload) == "acTargetPct must be a multiple of 10 between 50 and 100."


def test_dc_target_message():
    payload = load_seed("charge-settings.json") | {"dcTargetPct": 40}
    assert detail_for(ChargeSettings, payload) == "dcTargetPct must be a multiple of 10 between 50 and 100."


def test_schedule_time_message_names_the_field():
    payload = load_seed("charge-settings.json")
    payload["schedules"][0]["startTime"] = "25:00"
    assert detail_for(ChargeSettings, payload).startswith("schedules[0].startTime: ")


def test_presets_max_four():
    presets = load_seed("climate-presets.json")["presets"]
    assert detail_for(ClimatePresets, {"presets": presets + presets[:1]}).startswith("presets: ")


def test_preset_set_mode_needs_temp():
    payload = {"presets": [{"id": "p", "name": "n", "params": {"tempMode": "SET", "durationMin": 5}}]}
    assert detail_for(ClimatePresets, payload) == "presets[0].params: tempF is required when tempMode is SET."


def test_validation_detail_for_missing_body():
    assert validation_detail([{"type": "missing", "loc": ("body",), "msg": "Field required"}]) == "The request body is required."
    assert isinstance(RequestValidationError([]), Exception)


def test_verify_token_accepts_a_valid_token():
    assert verify_token(make_token(), SECRET)["sub"] == OWNER


@pytest.mark.parametrize(
    "token",
    [
        make_token(exp_in=-10),
        make_token(secret="wrong-secret-with-at-least-32-bytes"),
        make_token(aud="other"),
        make_token(iss="someone-else"),
        "not-a-jwt",
    ],
)
def test_verify_token_rejects_bad_tokens(token):
    with pytest.raises(Problem) as info:
        verify_token(token, SECRET)
    assert info.value.status == 401 and info.value.code == "TOKEN_EXPIRED"


def test_expired_token_detail():
    with pytest.raises(Problem) as info:
        verify_token(make_token(exp_in=-10), SECRET)
    assert info.value.detail == "The access token has expired."


def test_envelope_shape():
    env = envelope("ChargeSettingsChanged", {"vin": EV_VIN}, PACK)
    assert set(env) == {"eventId", "type", "version", "occurredAt", "source", "correlationId", "dataPackId", "data"}
    assert env["source"] == "charging-service" and env["version"] == 1 and env["dataPackId"] == PACK


@pytest.fixture
def handler_and_store():
    store = MemoryStore()
    return LifecycleHandler(store, load_seed("charge-settings.json"), load_seed("climate-presets.json")), store


async def test_enrolled_ev_gets_seed_data_tagged_with_the_pack(handler_and_store):
    handler, store = handler_and_store
    assert await handler.handle(enrolled(EV_VIN, "EV")) is True
    assert (await store.get_owner(EV_VIN))["ownerUserId"] == OWNER
    doc = await store.get_charge_settings(EV_VIN)
    assert doc["value"] == load_seed("charge-settings.json") and doc["dataPackId"] == PACK
    assert (await store.get_climate_presets(EV_VIN))["dataPackId"] == PACK
    assert await store.pack_counts(PACK) == {"chargeSettings": 1, "climatePresets": 1, "owners": 1}


async def test_enrolled_ice_gets_presets_but_no_charge_settings(handler_and_store):
    handler, store = handler_and_store
    await handler.handle(enrolled(ICE_VIN, "ICE"))
    assert await store.get_owner(ICE_VIN) is not None
    assert await store.get_charge_settings(ICE_VIN) is None
    assert (await store.get_climate_presets(ICE_VIN))["value"] == load_seed("climate-presets.json")
    assert await store.pack_counts(PACK) == {"chargeSettings": 0, "climatePresets": 1, "owners": 1}


async def test_handler_is_idempotent_on_event_id(handler_and_store):
    handler, store = handler_and_store
    first = enrolled(EV_VIN, "EV", event_id="evt-1")
    assert await handler.handle(first) is True
    assert await handler.handle(unenrolled(EV_VIN, event_id="evt-2")) is True
    assert await handler.handle(first) is False  # replay after unenroll changes nothing
    assert await store.get_owner(EV_VIN) is None
    assert await store.get_charge_settings(EV_VIN) is None


async def test_handler_ignores_other_and_broken_events(handler_and_store):
    handler, store = handler_and_store
    assert await handler.handle({"eventId": "x", "type": "CommandCompleted", "data": {"vin": EV_VIN}}) is False
    assert await handler.handle({"type": "VehicleEnrolled", "data": {"vin": EV_VIN}}) is False
    assert await handler.handle({"eventId": "y", "type": "VehicleEnrolled", "data": {"vin": EV_VIN}}) is False
    assert store.data["owners"] == {}
