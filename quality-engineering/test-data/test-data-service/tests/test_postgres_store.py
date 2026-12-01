"""PostgresStore against a real Postgres. Skipped when the database does not answer.

Set TDM_TEST_DATABASE_URL, or use the shared dev Postgres at localhost:55442.
"""

from __future__ import annotations

import os
from datetime import timedelta

import asyncpg
import pytest

from app import ids
from app.provisioner import utcnow
from app.store import PostgresStore

DSN = os.environ.get("TDM_TEST_DATABASE_URL", "postgres://tdm_svc:tdm_svc@localhost:55442/tdm")


async def test_postgres_store_roundtrip():
    try:
        conn = await asyncpg.connect(DSN, timeout=2)
        await conn.close()
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"Postgres not reachable: {exc}")
    store = PostgresStore(DSN)
    await store.start()
    await store.start()  # migrations are idempotent
    pid = ids.new_pack_id()
    try:
        now = utcnow()
        rec = {"pack_id": pid, "template": "ev-owner", "label": "store test", "status": "PROVISIONING",
               "request": {"template": "ev-owner"}, "manifest": {"customers": [{"email": "a@b"}]},
               "correlation_id": "c1", "created_at": now, "updated_at": now,
               "expires_at": now - timedelta(seconds=1)}
        assert await store.insert(rec) is True
        assert await store.insert(rec) is False
        got = await store.get(pid)
        assert got["manifest"] == {"customers": [{"email": "a@b"}]} and got["status"] == "PROVISIONING"
        await store.update(pid, status="READY", ready_at=utcnow())
        assert pid in await store.due_for_expiry(utcnow())
        assert pid in [r["pack_id"] for r in await store.list("READY", 1000)]
        assert await store.ping() is True
    finally:
        await store.pool.execute("DELETE FROM packs WHERE pack_id = $1", pid)
        await store.close()
