"""Integration test: PostgresStore against the dev Postgres. Skipped when Postgres is not reachable.

Set DATABASE_URL (default postgres://aftersales_svc:aftersales_svc@localhost:55442/aftersales).
The test uses its own data pack id and VIN and deletes them at the end.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import os
import secrets

import asyncpg
import pytest

from app.events import LifecycleHandler
from app.main import load_plan
from app.store import PostgresStore
from tests.conftest import OWNER, enrolled, unenrolled

DATABASE_URL = os.environ.get("DATABASE_URL", "postgres://aftersales_svc:aftersales_svc@localhost:55442/aftersales")


def _reachable() -> bool:
    async def probe() -> None:
        con = await asyncpg.connect(DATABASE_URL, timeout=2)
        await con.close()

    try:
        asyncio.run(probe())
        return True
    except Exception:
        return False


pytestmark = [pytest.mark.integration, pytest.mark.skipif(not _reachable(), reason=f"Postgres not reachable at {DATABASE_URL}")]


async def test_postgres_store_round_trip():
    store = PostgresStore(DATABASE_URL)
    tag = "".join(secrets.choice("ABCDEFGHJKLMNPRSTUVWXYZ") for _ in range(4))
    pack = f"pk-it{tag.lower()}"
    vin = f"DLEV26IT{tag}00001"[:17]
    plans = {"EV": load_plan("maintenance-ev.json", "sc-204"), "ICE": load_plan("maintenance-ice.json", "sc-204")}
    handler = LifecycleHandler(store, plans)
    try:
        await store.init_schema()
        await store.init_schema()  # idempotent
        await store.ping()
        first = enrolled(vin, "EV", pack=pack, event_id=f"it-{tag}-1", odometer=999)
        assert await handler.handle(first) is True
        assert await handler.handle(first) is False
        record = await store.get_maintenance(vin)
        assert record["odometerMi"] == 999 and record["plan"]["items"][0]["id"] == "svc-11"
        assert (await store.get_owner(vin))["ownerUserId"] == OWNER

        now = dt.datetime.now(dt.UTC)
        base = {"vin": vin, "ownerUserId": OWNER, "status": "REQUESTED", "serviceCenterId": "sc-204",
                "preferredDate": dt.date(2026, 12, 9), "itemIds": ["svc-11"], "notes": "n", "channel": "APP", "dataPackId": pack}
        await store.insert_service_request(base | {"requestId": f"srq-it-{tag}-a", "createdAt": now - dt.timedelta(seconds=5)})
        await store.insert_service_request(base | {"requestId": f"srq-it-{tag}-b", "createdAt": now, "channel": "CARE", "actor": "usr-agent"})
        await store.finish_service_request(f"srq-it-{tag}-a", "CONFIRMED", "APT-1", dt.date(2026, 12, 9), "Harborview Auto Service", None)
        rows = await store.list_service_requests(vin)
        assert [r["requestId"] for r in rows] == [f"srq-it-{tag}-b", f"srq-it-{tag}-a"]
        assert rows[1]["status"] == "CONFIRMED" and rows[1]["dmsAppointmentId"] == "APT-1" and rows[1]["itemIds"] == ["svc-11"]
        assert await store.pack_counts(pack) == {"maintenance": 1, "serviceRequests": 2, "owners": 1}

        assert await handler.handle(unenrolled(vin, pack=pack, event_id=f"it-{tag}-2")) is True
        assert await store.pack_counts(pack) == {"maintenance": 0, "serviceRequests": 0, "owners": 0}
        await handler.handle(enrolled(vin, "ICE", pack=pack, event_id=f"it-{tag}-3"))
        assert await store.delete_pack(pack) == {"maintenance": 1, "serviceRequests": 0, "owners": 1}
    finally:
        await store.delete_pack(pack)
        con = await asyncpg.connect(DATABASE_URL)
        await con.execute("DELETE FROM processed_events WHERE event_id LIKE $1", f"it-{tag}-%")
        await con.close()
        await store.close()
