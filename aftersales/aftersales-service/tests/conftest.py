from __future__ import annotations

import time
import uuid

import httpx
import jwt
import pytest

from app.config import Settings
from app.events import RecordingPublisher
from app.main import create_app
from app.store import MemoryStore
from tests.fakes.fake_dms import create_fake_dms

SECRET = "test-secret-with-at-least-32-bytes!"
TEST_DATA_KEY = "tdk-test"
EV_VIN = "DLEV26TESTAA00001"
ICE_VIN = "DLGS26TESTAA00002"
OWNER = "usr-owner-1"
OTHER = "usr-other-2"
PACK = "pk-test22"
BOOKING = {"serviceCenterId": "sc-204", "preferredDate": "2026-12-09", "itemIds": ["svc-11"], "notes": "Please also check the 12 V battery."}


def make_token(sub: str = OWNER, secret: str = SECRET, exp_in: int = 3600, **overrides) -> str:
    now = int(time.time())
    claims = {
        "iss": "drivelink-identity",
        "aud": "drivelink",
        "sub": sub,
        "email": f"{sub}@drivelink.test",
        "name": "Test Customer",
        "role": "CUSTOMER",
        "iat": now,
        "exp": now + exp_in,
        "jti": str(uuid.uuid4()),
    } | overrides
    return jwt.encode(claims, secret, algorithm="HS256")


def auth(sub: str = OWNER) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(sub)}"}


def enrolled(vin: str, powertrain: str, owner: str = OWNER, pack: str | None = PACK, event_id: str | None = None, odometer: int = 18452) -> dict:
    return {
        "eventId": event_id or str(uuid.uuid4()),
        "type": "VehicleEnrolled",
        "version": 1,
        "occurredAt": "2026-11-20T10:00:00Z",
        "source": "vehicle-service",
        "correlationId": "cid-enroll",
        "dataPackId": pack,
        "data": {"vin": vin, "ownerUserId": owner, "powertrain": powertrain, "model": "Aurora", "nickname": "Test car", "odometerMi": odometer},
    }


def unenrolled(vin: str, owner: str = OWNER, pack: str | None = PACK, event_id: str | None = None) -> dict:
    return {
        "eventId": event_id or str(uuid.uuid4()),
        "type": "VehicleUnenrolled",
        "version": 1,
        "occurredAt": "2026-11-20T11:00:00Z",
        "source": "vehicle-service",
        "correlationId": "cid-unenroll",
        "dataPackId": pack,
        "data": {"vin": vin, "ownerUserId": owner},
    }


@pytest.fixture
def settings() -> Settings:
    return Settings(jwt_secret=SECRET, test_data_enabled=True, test_data_key=TEST_DATA_KEY, dms_base_url="http://fake-dms")


@pytest.fixture
def store() -> MemoryStore:
    return MemoryStore()


@pytest.fixture
def publisher() -> RecordingPublisher:
    return RecordingPublisher()


@pytest.fixture
def fake_dms():
    return create_fake_dms()


@pytest.fixture
def app(settings, store, publisher, fake_dms):
    return create_app(settings, store=store, publisher=publisher, dms_transport=httpx.ASGITransport(app=fake_dms), run_consumer=False)


@pytest.fixture
async def client(app):
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://aftersales") as c:
            yield c


@pytest.fixture
async def with_cars(app, client):
    """An EV (odometer 18452) and an ICE car (odometer 27310) of OWNER, enrolled through the lifecycle handler."""
    await app.state.lifecycle.handle(enrolled(EV_VIN, "EV"))
    await app.state.lifecycle.handle(enrolled(ICE_VIN, "ICE", odometer=27310))
    return app
