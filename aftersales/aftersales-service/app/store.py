"""Persistence of the owner projection, maintenance records and service requests.

`PostgresStore` is the real store (Postgres db `aftersales`, schema in `migrations/`).
`MemoryStore` has the same interface and is for component tests.
"""

from __future__ import annotations

import copy
import datetime as dt
import json
from pathlib import Path
from typing import Protocol

import asyncpg

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"
MIGRATION_LOCK = 704_104  # pg_advisory_lock key of this service
ENTITIES = {"maintenance": "maintenance_records", "serviceRequests": "service_requests", "owners": "owners"}


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


class Store(Protocol):
    async def init_schema(self) -> None: ...
    async def ping(self) -> None: ...
    async def close(self) -> None: ...
    async def enroll(self, event_id: str, owner: dict, odometer_mi: int, plan: dict, data_pack_id: str | None) -> bool: ...
    async def unenroll(self, event_id: str, vin: str) -> bool: ...
    async def get_owner(self, vin: str) -> dict | None: ...
    async def get_maintenance(self, vin: str) -> dict | None: ...
    async def insert_service_request(self, request: dict) -> None: ...
    async def finish_service_request(
        self, request_id: str, status: str, dms_appointment_id: str | None, scheduled_date: dt.date | None,
        dealer_name: str | None, dms_fault: str | None,
    ) -> None: ...
    async def list_service_requests(self, vin: str) -> list[dict]: ...
    async def pack_counts(self, pack_id: str) -> dict[str, int]: ...
    async def delete_pack(self, pack_id: str) -> dict[str, int]: ...


def _request_row(row: asyncpg.Record) -> dict:
    return {
        "requestId": row["request_id"],
        "vin": row["vin"],
        "ownerUserId": row["owner_user_id"],
        "status": row["status"],
        "serviceCenterId": row["service_center_id"],
        "preferredDate": row["preferred_date"],
        "itemIds": row["item_ids"],
        "notes": row["notes"],
        "channel": row["channel"],
        "actor": row["actor"],
        "dmsAppointmentId": row["dms_appointment_id"],
        "dmsFault": row["dms_fault"],
        "scheduledDate": row["scheduled_date"],
        "dealerName": row["dealer_name"],
        "dataPackId": row["data_pack_id"],
        "createdAt": row["created_at"],
    }


async def _init_connection(con: asyncpg.Connection) -> None:
    await con.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


class PostgresStore:
    def __init__(self, dsn: str) -> None:
        self._dsn = dsn
        self._pool: asyncpg.Pool | None = None

    async def _get_pool(self) -> asyncpg.Pool:
        if self._pool is None:
            self._pool = await asyncpg.create_pool(
                self._dsn, min_size=0, max_size=10, init=_init_connection, timeout=5, command_timeout=10
            )
        return self._pool

    async def init_schema(self) -> None:
        pool = await self._get_pool()
        async with pool.acquire() as con:
            await con.execute("SELECT pg_advisory_lock($1)", MIGRATION_LOCK)
            try:
                await con.execute(
                    "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
                )
                applied = {r["version"] for r in await con.fetch("SELECT version FROM schema_migrations")}
                for path in sorted(MIGRATIONS.glob("*.sql")):
                    if path.stem in applied:
                        continue
                    async with con.transaction():
                        await con.execute(path.read_text())
                        await con.execute("INSERT INTO schema_migrations (version) VALUES ($1)", path.stem)
            finally:
                await con.execute("SELECT pg_advisory_unlock($1)", MIGRATION_LOCK)

    async def ping(self) -> None:
        pool = await self._get_pool()
        async with pool.acquire(timeout=2) as con:
            await con.fetchval("SELECT 1")

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None

    async def _claim(self, con: asyncpg.Connection, event_id: str, event_type: str) -> bool:
        claimed = await con.fetchval(
            "INSERT INTO processed_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id",
            event_id,
            event_type,
        )
        return claimed is not None

    async def enroll(self, event_id, owner, odometer_mi, plan, data_pack_id) -> bool:
        pool = await self._get_pool()
        async with pool.acquire() as con, con.transaction():
            if not await self._claim(con, event_id, "VehicleEnrolled"):
                return False
            await con.execute(
                """INSERT INTO owners (vin, owner_user_id, powertrain, model, nickname, data_pack_id, updated_at)
                   VALUES ($1, $2, $3, $4, $5, $6, now())
                   ON CONFLICT (vin) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id, powertrain = EXCLUDED.powertrain,
                     model = EXCLUDED.model, nickname = EXCLUDED.nickname, data_pack_id = EXCLUDED.data_pack_id, updated_at = now()""",
                owner["vin"], owner["ownerUserId"], owner["powertrain"], owner.get("model"), owner.get("nickname"), data_pack_id,
            )
            await con.execute(
                """INSERT INTO maintenance_records (vin, odometer_mi, plan, data_pack_id) VALUES ($1, $2, $3, $4)
                   ON CONFLICT (vin) DO UPDATE SET odometer_mi = EXCLUDED.odometer_mi, plan = EXCLUDED.plan,
                     data_pack_id = EXCLUDED.data_pack_id, created_at = now()""",
                owner["vin"], odometer_mi, plan, data_pack_id,
            )
            return True

    async def unenroll(self, event_id: str, vin: str) -> bool:
        pool = await self._get_pool()
        async with pool.acquire() as con, con.transaction():
            if not await self._claim(con, event_id, "VehicleUnenrolled"):
                return False
            for table in ENTITIES.values():
                await con.execute(f"DELETE FROM {table} WHERE vin = $1", vin)
            return True

    async def get_owner(self, vin: str) -> dict | None:
        pool = await self._get_pool()
        row = await pool.fetchrow("SELECT * FROM owners WHERE vin = $1", vin)
        if row is None:
            return None
        return {"vin": row["vin"], "ownerUserId": row["owner_user_id"], "powertrain": row["powertrain"],
                "model": row["model"], "nickname": row["nickname"], "dataPackId": row["data_pack_id"]}

    async def get_maintenance(self, vin: str) -> dict | None:
        pool = await self._get_pool()
        row = await pool.fetchrow("SELECT * FROM maintenance_records WHERE vin = $1", vin)
        if row is None:
            return None
        return {"vin": row["vin"], "odometerMi": row["odometer_mi"], "plan": row["plan"], "dataPackId": row["data_pack_id"]}

    async def insert_service_request(self, request: dict) -> None:
        pool = await self._get_pool()
        await pool.execute(
            """INSERT INTO service_requests (request_id, vin, owner_user_id, status, service_center_id, preferred_date,
                 item_ids, notes, channel, actor, data_pack_id, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)""",
            request["requestId"], request["vin"], request["ownerUserId"], request["status"], request["serviceCenterId"],
            request["preferredDate"], request.get("itemIds") or [], request.get("notes"), request["channel"],
            request.get("actor"), request.get("dataPackId"), request["createdAt"],
        )

    async def finish_service_request(self, request_id, status, dms_appointment_id, scheduled_date, dealer_name, dms_fault) -> None:
        pool = await self._get_pool()
        await pool.execute(
            """UPDATE service_requests SET status = $2, dms_appointment_id = $3, scheduled_date = $4, dealer_name = $5,
                 dms_fault = $6, updated_at = now() WHERE request_id = $1""",
            request_id, status, dms_appointment_id, scheduled_date, dealer_name, dms_fault,
        )

    async def list_service_requests(self, vin: str) -> list[dict]:
        pool = await self._get_pool()
        rows = await pool.fetch("SELECT * FROM service_requests WHERE vin = $1 ORDER BY created_at DESC, request_id", vin)
        return [_request_row(r) for r in rows]

    async def pack_counts(self, pack_id: str) -> dict[str, int]:
        pool = await self._get_pool()
        return {k: await pool.fetchval(f"SELECT count(*) FROM {t} WHERE data_pack_id = $1", pack_id) for k, t in ENTITIES.items()}

    async def delete_pack(self, pack_id: str) -> dict[str, int]:
        pool = await self._get_pool()
        deleted: dict[str, int] = {}
        async with pool.acquire() as con, con.transaction():
            for key, table in ENTITIES.items():
                status = await con.execute(f"DELETE FROM {table} WHERE data_pack_id = $1", pack_id)
                deleted[key] = int(status.split()[-1])
        return deleted


class MemoryStore:
    """In-memory store with the `Store` interface. For tests only."""

    def __init__(self) -> None:
        self.owners: dict[str, dict] = {}
        self.maintenance: dict[str, dict] = {}
        self.requests: dict[str, dict] = {}
        self.processed: set[str] = set()
        self.healthy = True

    async def init_schema(self) -> None:
        return None

    async def ping(self) -> None:
        if not self.healthy:
            raise ConnectionError("store is down")

    async def close(self) -> None:
        return None

    async def enroll(self, event_id, owner, odometer_mi, plan, data_pack_id) -> bool:
        if event_id in self.processed:
            return False
        vin = owner["vin"]
        self.owners[vin] = copy.deepcopy(owner) | {"dataPackId": data_pack_id}
        self.maintenance[vin] = {"vin": vin, "odometerMi": odometer_mi, "plan": copy.deepcopy(plan), "dataPackId": data_pack_id}
        self.processed.add(event_id)
        return True

    async def unenroll(self, event_id: str, vin: str) -> bool:
        if event_id in self.processed:
            return False
        self.owners.pop(vin, None)
        self.maintenance.pop(vin, None)
        for rid in [r for r, req in self.requests.items() if req["vin"] == vin]:
            del self.requests[rid]
        self.processed.add(event_id)
        return True

    async def get_owner(self, vin: str) -> dict | None:
        return copy.deepcopy(self.owners.get(vin))

    async def get_maintenance(self, vin: str) -> dict | None:
        return copy.deepcopy(self.maintenance.get(vin))

    async def insert_service_request(self, request: dict) -> None:
        self.requests[request["requestId"]] = copy.deepcopy(request) | {
            "dmsAppointmentId": None, "dmsFault": None, "scheduledDate": None, "dealerName": None,
        }

    async def finish_service_request(self, request_id, status, dms_appointment_id, scheduled_date, dealer_name, dms_fault) -> None:
        self.requests[request_id].update(
            status=status, dmsAppointmentId=dms_appointment_id, scheduledDate=scheduled_date, dealerName=dealer_name, dmsFault=dms_fault,
        )

    async def list_service_requests(self, vin: str) -> list[dict]:
        rows = [copy.deepcopy(r) for r in self.requests.values() if r["vin"] == vin]
        return sorted(rows, key=lambda r: r["createdAt"], reverse=True)

    def _tables(self) -> dict[str, dict[str, dict]]:
        return {"maintenance": self.maintenance, "serviceRequests": self.requests, "owners": self.owners}

    async def pack_counts(self, pack_id: str) -> dict[str, int]:
        return {k: sum(1 for r in t.values() if r.get("dataPackId") == pack_id) for k, t in self._tables().items()}

    async def delete_pack(self, pack_id: str) -> dict[str, int]:
        deleted: dict[str, int] = {}
        for key, table in self._tables().items():
            ids = [i for i, r in table.items() if r.get("dataPackId") == pack_id]
            for i in ids:
                del table[i]
            deleted[key] = len(ids)
        return deleted
