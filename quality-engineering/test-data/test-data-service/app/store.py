"""Storage of packs and manifests: Postgres (asyncpg) in the environment, memory in unit tests."""

from __future__ import annotations

import copy
import json
from datetime import datetime
from pathlib import Path
from typing import Any, Protocol

import asyncpg

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"
COLUMNS = ("pack_id", "template", "label", "status", "request", "manifest", "error", "teardown",
           "correlation_id", "created_at", "updated_at", "ready_at", "expires_at")
JSON_COLUMNS = {"request", "manifest", "teardown"}


class Store(Protocol):
    async def start(self) -> None: ...
    async def close(self) -> None: ...
    async def ping(self) -> bool: ...
    async def insert(self, rec: dict[str, Any]) -> bool: ...
    async def upsert(self, rec: dict[str, Any]) -> None: ...
    async def get(self, pack_id: str) -> dict[str, Any] | None: ...
    async def update(self, pack_id: str, **fields: Any) -> None: ...
    async def list(self, status: str | None, limit: int) -> list[dict[str, Any]]: ...
    async def due_for_expiry(self, now: datetime) -> list[str]: ...
    async def with_status(self, statuses: list[str]) -> list[str]: ...


class MemoryStore:
    def __init__(self) -> None:
        self.rows: dict[str, dict[str, Any]] = {}
        self.up = True

    async def start(self) -> None:
        return None

    async def close(self) -> None:
        return None

    async def ping(self) -> bool:
        return self.up

    async def insert(self, rec: dict[str, Any]) -> bool:
        if rec["pack_id"] in self.rows:
            return False
        self.rows[rec["pack_id"]] = {c: copy.deepcopy(rec.get(c)) for c in COLUMNS}
        return True

    async def upsert(self, rec: dict[str, Any]) -> None:
        self.rows[rec["pack_id"]] = {c: copy.deepcopy(rec.get(c)) for c in COLUMNS}

    async def get(self, pack_id: str) -> dict[str, Any] | None:
        row = self.rows.get(pack_id)
        return copy.deepcopy(row) if row else None

    async def update(self, pack_id: str, **fields: Any) -> None:
        if pack_id in self.rows:
            self.rows[pack_id].update(copy.deepcopy(fields))

    async def list(self, status: str | None, limit: int) -> list[dict[str, Any]]:
        rows = [r for r in self.rows.values() if status is None or r["status"] == status]
        rows.sort(key=lambda r: r["created_at"], reverse=True)
        return copy.deepcopy(rows[:limit])

    async def due_for_expiry(self, now: datetime) -> list[str]:
        return [r["pack_id"] for r in self.rows.values()
                if r["status"] == "READY" and r["expires_at"] is not None and r["expires_at"] <= now]

    async def with_status(self, statuses: list[str]) -> list[str]:
        return [r["pack_id"] for r in self.rows.values() if r["status"] in statuses]


async def _init_connection(conn: asyncpg.Connection) -> None:
    for typename in ("json", "jsonb"):
        await conn.set_type_codec(typename, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


class PostgresStore:
    def __init__(self, dsn: str) -> None:
        self.dsn = dsn
        self.pool: asyncpg.Pool | None = None

    async def start(self) -> None:
        """Connect and run the migrations. Raises when Postgres does not answer."""
        if self.pool is None:
            self.pool = await asyncpg.create_pool(self.dsn, min_size=1, max_size=10, init=_init_connection,
                                                  command_timeout=30)
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                await conn.execute("SELECT pg_advisory_xact_lock(7107)")
                await conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations "
                                   "(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
                done = {r["name"] for r in await conn.fetch("SELECT name FROM schema_migrations")}
                for path in sorted(MIGRATIONS.glob("*.sql")):
                    if path.name not in done:
                        await conn.execute(path.read_text(encoding="utf-8"))
                        await conn.execute("INSERT INTO schema_migrations (name) VALUES ($1)", path.name)

    async def close(self) -> None:
        if self.pool is not None:
            await self.pool.close()
            self.pool = None

    def _pool(self) -> asyncpg.Pool:
        if self.pool is None:
            raise RuntimeError("Postgres is not connected")
        return self.pool

    async def ping(self) -> bool:
        if self.pool is None:
            return False
        try:
            async with self.pool.acquire(timeout=2) as conn:
                await conn.fetchval("SELECT 1", timeout=2)
            return True
        except Exception:  # noqa: BLE001 - any failure means DOWN
            return False

    async def insert(self, rec: dict[str, Any]) -> bool:
        cols = [c for c in COLUMNS if rec.get(c) is not None]
        sql = (f"INSERT INTO packs ({', '.join(cols)}) VALUES ({', '.join(f'${i + 1}' for i in range(len(cols)))}) "
               "ON CONFLICT (pack_id) DO NOTHING")
        result = await self._pool().execute(sql, *[rec[c] for c in cols])
        return result.endswith(" 1")

    async def upsert(self, rec: dict[str, Any]) -> None:
        cols = list(COLUMNS)
        updates = ", ".join(f"{c} = EXCLUDED.{c}" for c in cols if c != "pack_id")
        sql = (f"INSERT INTO packs ({', '.join(cols)}) VALUES ({', '.join(f'${i + 1}' for i in range(len(cols)))}) "
               f"ON CONFLICT (pack_id) DO UPDATE SET {updates}")
        await self._pool().execute(sql, *[rec.get(c) for c in cols])

    async def get(self, pack_id: str) -> dict[str, Any] | None:
        row = await self._pool().fetchrow(f"SELECT {', '.join(COLUMNS)} FROM packs WHERE pack_id = $1", pack_id)
        return dict(row) if row else None

    async def update(self, pack_id: str, **fields: Any) -> None:
        if not fields:
            return
        names = list(fields)
        for name in names:
            if name not in COLUMNS or name == "pack_id":
                raise ValueError(f"unknown column {name}")
        sets = ", ".join(f"{n} = ${i + 2}" for i, n in enumerate(names))
        await self._pool().execute(f"UPDATE packs SET {sets} WHERE pack_id = $1", pack_id,
                                   *[fields[n] for n in names])

    async def list(self, status: str | None, limit: int) -> list[dict[str, Any]]:
        cols = ", ".join(COLUMNS)
        if status:
            rows = await self._pool().fetch(
                f"SELECT {cols} FROM packs WHERE status = $1 ORDER BY created_at DESC LIMIT $2", status, limit)
        else:
            rows = await self._pool().fetch(f"SELECT {cols} FROM packs ORDER BY created_at DESC LIMIT $1", limit)
        return [dict(r) for r in rows]

    async def due_for_expiry(self, now: datetime) -> list[str]:
        rows = await self._pool().fetch(
            "SELECT pack_id FROM packs WHERE status = 'READY' AND expires_at IS NOT NULL AND expires_at <= $1", now)
        return [r["pack_id"] for r in rows]

    async def with_status(self, statuses: list[str]) -> list[str]:
        rows = await self._pool().fetch("SELECT pack_id FROM packs WHERE status = ANY($1::text[])", statuses)
        return [r["pack_id"] for r in rows]
