"""Integration test: MongoStore against the dev Mongo. Skipped when Mongo is not reachable.

Set MONGO_URL (default mongodb://localhost:57017) and MONGO_DB (default energy).
The test uses its own data pack id and VINs and deletes them at the end.
"""

from __future__ import annotations

import os
import secrets

import pytest
from pymongo import MongoClient
from pymongo.errors import PyMongoError

from app.events import LifecycleHandler
from app.main import load_seed
from app.store import MongoStore
from tests.conftest import enrolled, unenrolled

MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:57017")
MONGO_DB = os.environ.get("MONGO_DB", "energy")


def _mongo_reachable() -> bool:
    try:
        MongoClient(MONGO_URL, serverSelectionTimeoutMS=1000).admin.command("ping")
        return True
    except PyMongoError:
        return False


pytestmark = [pytest.mark.integration, pytest.mark.skipif(not _mongo_reachable(), reason=f"Mongo not reachable at {MONGO_URL}")]


async def test_mongo_store_round_trip():
    store = MongoStore(MONGO_URL, MONGO_DB)
    tag = secrets.token_hex(3).upper().replace("0", "2").replace("1", "3")
    pack = f"pk-it{tag.lower()}"
    vin = f"DLEV26IT{tag}00001"[:17]
    handler = LifecycleHandler(store, load_seed("charge-settings.json"), load_seed("climate-presets.json"))
    try:
        await store.init_schema()
        await store.ping()
        first = enrolled(vin, "EV", pack=pack, event_id=f"it-{tag}-1")
        assert await handler.handle(first) is True
        assert await handler.handle(first) is False
        assert await store.pack_counts(pack) == {"chargeSettings": 1, "climatePresets": 1, "owners": 1}
        doc = await store.get_charge_settings(vin)
        assert doc["value"]["acTargetPct"] == 80 and doc["dataPackId"] == pack
        new = load_seed("charge-settings.json") | {"acTargetPct": 60}
        assert await store.put_charge_settings(vin, new) is True
        doc = await store.get_charge_settings(vin)
        assert doc["value"]["acTargetPct"] == 60 and doc["dataPackId"] == pack
        assert await handler.handle(unenrolled(vin, pack=pack, event_id=f"it-{tag}-2")) is True
        assert await store.pack_counts(pack) == {"chargeSettings": 0, "climatePresets": 0, "owners": 0}
        await handler.handle(enrolled(vin, "EV", pack=pack, event_id=f"it-{tag}-3"))
        assert await store.delete_pack(pack) == {"chargeSettings": 1, "climatePresets": 1, "owners": 1}
    finally:
        await store.delete_pack(pack)
        db = MongoClient(MONGO_URL)[MONGO_DB]
        db.processed_events.delete_many({"_id": {"$regex": f"^it-{tag}-"}})
        await store.close()
