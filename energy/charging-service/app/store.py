"""Persistence of the owner projection, charge settings and climate presets.

`MongoStore` is the real store (Mongo db `energy`). `MemoryStore` has the same
interface and is for component tests.

Documents (one per VIN, `_id` = VIN):
- `owners`: {ownerUserId, powertrain, model, nickname, dataPackId, updatedAt}
- `charge_settings`: {value: <ChargeSettings body>, dataPackId, updatedAt}
- `climate_presets`: {value: <ClimatePresets body>, dataPackId, updatedAt}
- `processed_events`: {_id: eventId, type, processedAt} (idempotent consumer)
"""

from __future__ import annotations

import copy
from datetime import UTC, datetime
from typing import Protocol

from motor.motor_asyncio import AsyncIOMotorClient
from pymongo.errors import DuplicateKeyError

PROCESSED_EVENTS_TTL_S = 30 * 24 * 3600


def _now() -> datetime:
    return datetime.now(UTC)


class Store(Protocol):
    async def init_schema(self) -> None: ...
    async def ping(self) -> None: ...
    async def close(self) -> None: ...
    async def enroll(
        self,
        event_id: str,
        owner: dict,
        charge_settings: dict | None,
        climate_presets: dict | None,
        data_pack_id: str | None,
    ) -> bool: ...
    async def unenroll(self, event_id: str, vin: str) -> bool: ...
    async def get_owner(self, vin: str) -> dict | None: ...
    async def get_charge_settings(self, vin: str) -> dict | None: ...
    async def put_charge_settings(self, vin: str, value: dict) -> bool: ...
    async def get_climate_presets(self, vin: str) -> dict | None: ...
    async def put_climate_presets(self, vin: str, value: dict) -> bool: ...
    async def pack_counts(self, pack_id: str) -> dict[str, int]: ...
    async def delete_pack(self, pack_id: str) -> dict[str, int]: ...


COLLECTIONS = {"chargeSettings": "charge_settings", "climatePresets": "climate_presets", "owners": "owners"}


class MongoStore:
    def __init__(self, url: str, db_name: str) -> None:
        self._client = AsyncIOMotorClient(url, serverSelectionTimeoutMS=3000, tz_aware=True)
        self._db = self._client[db_name]

    async def init_schema(self) -> None:
        db = self._db
        await db.owners.create_index("ownerUserId")
        for name in COLLECTIONS.values():
            await db[name].create_index("dataPackId")
        await db.processed_events.create_index("processedAt", expireAfterSeconds=PROCESSED_EVENTS_TTL_S)

    async def ping(self) -> None:
        await self._db.command("ping")

    async def close(self) -> None:
        self._client.close()

    async def _seen(self, event_id: str) -> bool:
        return await self._db.processed_events.find_one({"_id": event_id}, {"_id": 1}) is not None

    async def _mark(self, event_id: str, event_type: str) -> None:
        try:
            await self._db.processed_events.insert_one({"_id": event_id, "type": event_type, "processedAt": _now()})
        except DuplicateKeyError:
            pass

    async def enroll(self, event_id, owner, charge_settings, climate_presets, data_pack_id) -> bool:
        if await self._seen(event_id):
            return False
        vin = owner["vin"]
        now = _now()
        owner_doc = {k: v for k, v in owner.items() if k != "vin"} | {"dataPackId": data_pack_id, "updatedAt": now}
        await self._db.owners.replace_one({"_id": vin}, owner_doc, upsert=True)
        for coll, value in (("charge_settings", charge_settings), ("climate_presets", climate_presets)):
            if value is None:
                await self._db[coll].delete_one({"_id": vin})
            else:
                doc = {"value": value, "dataPackId": data_pack_id, "updatedAt": now}
                await self._db[coll].replace_one({"_id": vin}, doc, upsert=True)
        await self._mark(event_id, "VehicleEnrolled")
        return True

    async def unenroll(self, event_id: str, vin: str) -> bool:
        if await self._seen(event_id):
            return False
        for coll in COLLECTIONS.values():
            await self._db[coll].delete_one({"_id": vin})
        await self._mark(event_id, "VehicleUnenrolled")
        return True

    async def get_owner(self, vin: str) -> dict | None:
        doc = await self._db.owners.find_one({"_id": vin})
        if doc is None:
            return None
        doc["vin"] = doc.pop("_id")
        return doc

    async def get_charge_settings(self, vin: str) -> dict | None:
        return await self._db.charge_settings.find_one({"_id": vin})

    async def put_charge_settings(self, vin: str, value: dict) -> bool:
        res = await self._db.charge_settings.update_one({"_id": vin}, {"$set": {"value": value, "updatedAt": _now()}})
        return res.matched_count == 1

    async def get_climate_presets(self, vin: str) -> dict | None:
        return await self._db.climate_presets.find_one({"_id": vin})

    async def put_climate_presets(self, vin: str, value: dict) -> bool:
        res = await self._db.climate_presets.update_one({"_id": vin}, {"$set": {"value": value, "updatedAt": _now()}})
        return res.matched_count == 1

    async def pack_counts(self, pack_id: str) -> dict[str, int]:
        return {k: await self._db[c].count_documents({"dataPackId": pack_id}) for k, c in COLLECTIONS.items()}

    async def delete_pack(self, pack_id: str) -> dict[str, int]:
        return {k: (await self._db[c].delete_many({"dataPackId": pack_id})).deleted_count for k, c in COLLECTIONS.items()}


class MemoryStore:
    """In-memory store with the `Store` interface. For tests only."""

    def __init__(self) -> None:
        self.data: dict[str, dict[str, dict]] = {c: {} for c in COLLECTIONS.values()}
        self.processed: set[str] = set()
        self.healthy = True

    async def init_schema(self) -> None:
        return None

    async def ping(self) -> None:
        if not self.healthy:
            raise ConnectionError("store is down")

    async def close(self) -> None:
        return None

    async def enroll(self, event_id, owner, charge_settings, climate_presets, data_pack_id) -> bool:
        if event_id in self.processed:
            return False
        vin = owner["vin"]
        now = _now()
        self.data["owners"][vin] = {k: v for k, v in owner.items() if k != "vin"} | {"dataPackId": data_pack_id, "updatedAt": now}
        for coll, value in (("charge_settings", charge_settings), ("climate_presets", climate_presets)):
            if value is None:
                self.data[coll].pop(vin, None)
            else:
                self.data[coll][vin] = {"_id": vin, "value": copy.deepcopy(value), "dataPackId": data_pack_id, "updatedAt": now}
        self.processed.add(event_id)
        return True

    async def unenroll(self, event_id: str, vin: str) -> bool:
        if event_id in self.processed:
            return False
        for coll in self.data.values():
            coll.pop(vin, None)
        self.processed.add(event_id)
        return True

    async def get_owner(self, vin: str) -> dict | None:
        doc = self.data["owners"].get(vin)
        return None if doc is None else copy.deepcopy(doc) | {"vin": vin}

    async def get_charge_settings(self, vin: str) -> dict | None:
        return copy.deepcopy(self.data["charge_settings"].get(vin))

    async def put_charge_settings(self, vin: str, value: dict) -> bool:
        doc = self.data["charge_settings"].get(vin)
        if doc is None:
            return False
        doc.update(value=copy.deepcopy(value), updatedAt=_now())
        return True

    async def get_climate_presets(self, vin: str) -> dict | None:
        return copy.deepcopy(self.data["climate_presets"].get(vin))

    async def put_climate_presets(self, vin: str, value: dict) -> bool:
        doc = self.data["climate_presets"].get(vin)
        if doc is None:
            return False
        doc.update(value=copy.deepcopy(value), updatedAt=_now())
        return True

    async def pack_counts(self, pack_id: str) -> dict[str, int]:
        return {k: sum(1 for d in self.data[c].values() if d.get("dataPackId") == pack_id) for k, c in COLLECTIONS.items()}

    async def delete_pack(self, pack_id: str) -> dict[str, int]:
        deleted: dict[str, int] = {}
        for key, coll in COLLECTIONS.items():
            vins = [v for v, d in self.data[coll].items() if d.get("dataPackId") == pack_id]
            for vin in vins:
                del self.data[coll][vin]
            deleted[key] = len(vins)
        return deleted
