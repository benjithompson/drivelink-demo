"""Provisioning, consistency check, teardown and expiry of data packs (ARCHITECTURE.md section 6)."""

from __future__ import annotations

import asyncio
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from . import ids
from .baseline import BASELINE_REQUEST, BASELINE_USER_ID, baseline_plan
from .config import OWNER_SERVICES, Settings
from .logs import log
from .owners import OwnerError, Owners
from .store import Store
from .templates import build_plan, expected_counts

PROVISIONING, READY, FAILED, DELETING, DELETED, EXPIRED = (
    "PROVISIONING", "READY", "FAILED", "DELETING", "DELETED", "EXPIRED")
STATUSES = (PROVISIONING, READY, FAILED, DELETING, DELETED, EXPIRED)
FINAL = {READY, FAILED, DELETED, EXPIRED}
# Teardown runs in the reverse order of provisioning: derived data first, identity last.
TEARDOWN_ORDER = ("notification", "aftersales", "charging", "vehicle", "identity")
# Step 4: the services whose data comes from events. The pack is READY when they have it.
GATE = ("charging", "aftersales", "notification")
AT_LEAST = {"notification"}  # "≥": the services can add alerts of their own
COUNT_ALIASES = {
    "customers": ("customers", "customer", "users", "user"),
    "vehicles": ("vehicles", "vehicle", "cars", "registry"),
    "chargeSettings": ("chargesettings", "chargesetting", "settings"),
    "maintenance": ("maintenance", "maintenancerecords", "maintenancerecord", "records"),
    "alerts": ("alerts", "alert"),
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(value: datetime | None) -> str | None:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if value else None


def _norm(key: str) -> str:
    return re.sub(r"[^a-z]", "", key.lower())


def pick_count(counts: dict[str, Any] | None, entity: str) -> int | None:
    """Find the count of `entity` in a hook answer. The key names are the owner's choice."""
    if counts is None:
        return None
    numbers = {_norm(k): v for k, v in counts.items() if isinstance(v, int) and not isinstance(v, bool)}
    if not numbers:
        return 0
    for alias in COUNT_ALIASES.get(entity, (entity,)):
        if _norm(alias) in numbers:
            return numbers[_norm(alias)]
    if len(numbers) == 1:
        return next(iter(numbers.values()))
    return None


def manifest_customers(plan: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for c in plan["customers"]:
        out.append({
            "userId": c.get("userId"),
            "email": c["email"],
            "password": c["password"],
            "pin": c["pin"],
            "name": c["name"],
            "role": c["role"],
            "crmContactId": c.get("crmContactId"),
            "vehicles": [{
                "vin": v["vin"], "powertrain": v["powertrain"], "model": v["model"], "nickname": v["nickname"],
                "trim": v["trim"], "year": v["year"], "color": v["color"], "imageKey": v["imageKey"],
                "odometerMi": v["initialState"].get("odometerMi"),
            } for v in c["vehicles"]],
        })
    return out


def first_error(exc: BaseException) -> BaseException:
    while isinstance(exc, BaseExceptionGroup) and exc.exceptions:
        exc = exc.exceptions[0]
    return exc


class Provisioner:
    def __init__(self, settings: Settings, store: Store, owners: Owners) -> None:
        self.settings = settings
        self.store = store
        self.owners = owners
        self.tasks: dict[str, asyncio.Task] = {}
        self.done: dict[str, asyncio.Event] = {}
        self.locks: dict[str, asyncio.Lock] = {}
        self.baseline_lock = asyncio.Lock()

    def _lock(self, pack_id: str) -> asyncio.Lock:
        return self.locks.setdefault(pack_id, asyncio.Lock())

    # --- create -------------------------------------------------------------

    async def create(self, request: dict[str, Any], correlation_id: str) -> dict[str, Any]:
        now = utcnow()
        for _ in range(10):
            pack_id = ids.new_pack_id()
            plan = build_plan(pack_id, request)
            rec = {
                "pack_id": pack_id, "template": request["template"], "label": request.get("label"),
                "status": PROVISIONING, "request": request,
                "manifest": {"customers": manifest_customers(plan), "expected": expected_counts(plan),
                             "consistency": None},
                "correlation_id": correlation_id, "created_at": now, "updated_at": now,
                "expires_at": now + timedelta(minutes=request["ttlMinutes"]),
            }
            if await self.store.insert(rec):
                break
        else:
            raise RuntimeError("could not make a unique pack id")
        self.done[pack_id] = asyncio.Event()
        task = asyncio.create_task(self._run(pack_id, plan, correlation_id), name=f"provision-{pack_id}")
        self.tasks[pack_id] = task
        task.add_done_callback(lambda _t, p=pack_id: self.tasks.pop(p, None))
        log("INFO", correlationId=correlation_id, msg="pack accepted", packId=pack_id, template=request["template"],
            customers=request["customers"], label=request.get("label"))
        return rec

    async def wait(self, pack_id: str, timeout: float) -> bool:
        """True when the pack reached a final status within `timeout` seconds."""
        event = self.done.get(pack_id)
        if event is None:
            return True
        try:
            await asyncio.wait_for(event.wait(), timeout)
            return True
        except asyncio.TimeoutError:
            return False

    # --- steps 2 to 5 -------------------------------------------------------

    async def _save(self, pack_id: str, plan: dict[str, Any], **fields: Any) -> None:
        rec = await self.store.get(pack_id)
        manifest = (rec or {}).get("manifest") or {}
        manifest["customers"] = manifest_customers(plan)
        manifest["expected"] = expected_counts(plan)
        if "consistency" in fields:
            manifest["consistency"] = fields.pop("consistency")
        await self.store.update(pack_id, manifest=manifest, updated_at=utcnow(), **fields)

    async def _run(self, pack_id: str, plan: dict[str, Any], cid: str) -> None:
        started = utcnow()
        try:
            await self._provision(pack_id, plan, cid)
            report = await self._wait_consistent(pack_id, plan, cid)
            await self._save(pack_id, plan, status=READY, ready_at=utcnow(), consistency=report)
            log("INFO", correlationId=cid, msg="pack ready", packId=pack_id,
                seconds=round((utcnow() - started).total_seconds(), 2))
        except asyncio.CancelledError:
            log("INFO", correlationId=cid, msg="provisioning cancelled", packId=pack_id)
            raise
        except Exception as exc:  # noqa: BLE001 - step 5: every error makes the pack FAILED
            err = first_error(exc)
            message = f"{type(err).__name__}: {err}" if not isinstance(err, OwnerError) else str(err)
            log("ERROR", correlationId=cid, msg="pack failed", packId=pack_id, error=message)
            try:
                await self._save(pack_id, plan, status=FAILED, error=message[:2000])
                await self.teardown(pack_id, cid, final_status=FAILED)
            except Exception as exc2:  # noqa: BLE001
                log("ERROR", correlationId=cid, msg="teardown after failure did not complete", packId=pack_id,
                    error=repr(exc2))
        finally:
            event = self.done.pop(pack_id, None)
            if event:
                event.set()

    async def _provision(self, pack_id: str, plan: dict[str, Any], cid: str) -> None:
        limit = asyncio.Semaphore(self.settings.parallelism)

        async def customer(c: dict[str, Any]) -> None:
            body = {k: c[k] for k in ("email", "password", "name", "role", "units", "phone", "tier") if c.get(k)}
            if c.get("pin"):
                body["pin"] = c["pin"]
            if c.get("userId"):
                body["userId"] = c["userId"]  # baseline only: fixed id usr-1001
            async with limit:
                user = await self.owners.create_customer(pack_id, cid, body)
            if c.get("userId") and user.get("userId") != c["userId"]:
                log("WARN", correlationId=cid, msg="identity did not keep the fixed user id", packId=pack_id,
                    wanted=c["userId"], got=user.get("userId"))
            c["userId"] = user.get("userId")
            c["crmContactId"] = user.get("crmContactId")
            if not c["userId"]:
                raise OwnerError("identity", "POST", "/internal/customers", 201, "answer has no userId")

        async def vehicle(owner: dict[str, Any], v: dict[str, Any]) -> None:
            body = {"vin": v["vin"], "ownerUserId": owner["userId"], "model": v["model"], "trim": v["trim"],
                    "year": v["year"], "color": v["color"], "powertrain": v["powertrain"],
                    "nickname": v["nickname"], "imageKey": v["imageKey"], "initialState": v["initialState"],
                    "trips": v["trips"]}
            async with limit:
                await self.owners.create_vehicle(pack_id, cid, body)

        # Step 2: identity (identity makes the CRM contact).
        async with asyncio.TaskGroup() as tg:
            for c in plan["customers"]:
                tg.create_task(customer(c))
        await self._save(pack_id, plan)
        # Step 3: vehicles (vehicle-service enrolls at the TSP and makes the trips).
        async with asyncio.TaskGroup() as tg:
            for c in plan["customers"]:
                for v in c["vehicles"]:
                    tg.create_task(vehicle(c, v))
        # Baseline only: the two alerts of listAlerts/200.default.json.
        for alert in plan.get("alerts", []):
            await self.owners.seed_alert(pack_id, cid, alert)

    # --- step 4: consistency ------------------------------------------------

    async def consistency(self, pack_id: str, expected: dict[str, dict[str, int]], cid: str) -> dict[str, Any]:
        async def one(service: str) -> tuple[str, dict[str, Any]]:
            entity, want = next(iter(expected[service].items()))
            try:
                counts = await self.owners.pack_counts(service, pack_id, cid)
                error = None
            except OwnerError as exc:
                counts, error = None, str(exc)
            actual = pick_count(counts, entity)
            if actual is None:
                ok = False
            elif service in AT_LEAST:
                ok = actual >= want
            else:
                ok = actual == want
            return service, {"required": service in GATE, "expected": expected[service], "actual": counts,
                             "ok": ok, "error": error}

        services = dict(await asyncio.gather(*(one(s) for s in OWNER_SERVICES)))
        return {"packId": pack_id, "checkedAt": iso(utcnow()),
                "consistent": all(services[s]["ok"] for s in GATE), "services": services}

    async def _wait_consistent(self, pack_id: str, plan: dict[str, Any], cid: str) -> dict[str, Any]:
        expected = expected_counts(plan)
        vehicles = expected["vehicle"]["vehicles"]
        deadline = asyncio.get_running_loop().time() + self.settings.consistency_timeout_s + 0.05 * vehicles
        while True:
            report = await self.consistency(pack_id, expected, cid)
            if report["consistent"]:
                return report
            if asyncio.get_running_loop().time() >= deadline:
                missing = {s: {"expected": r["expected"], "actual": r["actual"], "error": r["error"]}
                           for s, r in report["services"].items() if r["required"] and not r["ok"]}
                raise TimeoutError(f"consistency check timed out: {missing}")
            await asyncio.sleep(self.settings.consistency_poll_s)

    # --- teardown -------------------------------------------------------------

    async def teardown(self, pack_id: str, cid: str, final_status: str) -> dict[str, Any]:
        async with self._lock(pack_id):
            if final_status != FAILED:
                await self.store.update(pack_id, status=DELETING, updated_at=utcnow())
            services: dict[str, Any] = {}
            for service in TEARDOWN_ORDER:
                try:
                    services[service] = {"deleted": await self.owners.delete_pack(service, pack_id, cid)}
                except Exception as exc:  # noqa: BLE001 - keep going: delete as much as possible
                    services[service] = {"error": str(exc)[:500]}
            ok = all("error" not in r for r in services.values())
            result = {"at": iso(utcnow()), "ok": ok, "services": services}
            status = final_status if ok or final_status == FAILED else DELETING
            await self.store.update(pack_id, status=status, teardown=result, updated_at=utcnow())
            log("INFO" if ok else "WARN", correlationId=cid, msg="teardown", packId=pack_id, ok=ok, status=status)
            return result

    async def delete(self, pack_id: str, cid: str) -> dict[str, Any]:
        task = self.tasks.get(pack_id)
        if task and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        return await self.teardown(pack_id, cid, final_status=DELETED)

    # --- background work ------------------------------------------------------

    async def expire_due(self) -> int:
        """Expire READY packs after ttlMinutes. Retry unfinished teardowns."""
        n = 0
        for pack_id in await self.store.due_for_expiry(utcnow()):
            await self.teardown(pack_id, f"tdm-expiry-{uuid.uuid4()}", final_status=EXPIRED)
            n += 1
        for pack_id in await self.store.with_status([DELETING]):
            if pack_id not in self.tasks:
                await self.teardown(pack_id, f"tdm-retry-{uuid.uuid4()}", final_status=DELETED)
        for pack_id in await self.store.with_status([FAILED]):
            rec = await self.store.get(pack_id)
            if rec and pack_id != ids.BASELINE_PACK_ID and not (rec.get("teardown") or {}).get("ok", False):
                await self.teardown(pack_id, f"tdm-retry-{uuid.uuid4()}", final_status=FAILED)
        return n

    async def recover_on_start(self) -> None:
        """A pack in PROVISIONING without a task was cut off by a restart: fail it and tear it down."""
        for pack_id in await self.store.with_status([PROVISIONING]):
            if pack_id in self.tasks or pack_id == ids.BASELINE_PACK_ID:
                continue
            cid = f"tdm-recover-{uuid.uuid4()}"
            await self.store.update(pack_id, status=FAILED, error="test-data-service restarted during provisioning",
                                    updated_at=utcnow())
            await self.teardown(pack_id, cid, final_status=FAILED)

    # --- baseline -------------------------------------------------------------

    async def baseline_present(self, cid: str) -> bool:
        rec = await self.store.get(ids.BASELINE_PACK_ID)
        if not rec or rec["status"] != READY:
            return False
        # The tdm database can outlive the owner data stores. Check that identity still has the user.
        # When identity does not answer, this raises: the caller retries later (it cannot tell yet).
        counts = await self.owners.pack_counts("identity", ids.BASELINE_PACK_ID, cid)
        return (pick_count(counts, "customers") or 0) > 0

    async def make_baseline(self, cid: str) -> dict[str, Any]:
        """Tear down any old baseline data, then provision the baseline pack again. Returns the record."""
        async with self.baseline_lock:
            pack_id = ids.BASELINE_PACK_ID
            plan = baseline_plan()
            now = utcnow()
            await self.store.upsert({
                "pack_id": pack_id, "template": "baseline", "label": BASELINE_REQUEST["label"],
                "status": DELETING, "request": BASELINE_REQUEST,
                "manifest": {"customers": manifest_customers(plan), "expected": expected_counts(plan),
                             "consistency": None},
                "correlation_id": cid, "created_at": now, "updated_at": now, "expires_at": None,
            })
            result = await self.teardown(pack_id, cid, final_status=DELETED)
            if not result["ok"]:
                await self.store.update(pack_id, status=FAILED, error="teardown of the old baseline failed",
                                        updated_at=utcnow())
                return await self.store.get(pack_id)
            await self.store.update(pack_id, status=PROVISIONING, error=None, teardown=None, updated_at=utcnow())
            self.done[pack_id] = asyncio.Event()
            await self._run(pack_id, plan, cid)
            return await self.store.get(pack_id)

    async def baseline_loop(self) -> None:
        """Make the baseline when it is absent. Retry until the services answer. Never raise."""
        delay = 2.0
        while True:
            cid = f"tdm-baseline-{uuid.uuid4()}"
            try:
                if await self.baseline_present(cid):
                    log("INFO", correlationId=cid, msg="baseline pack present")
                    return
                rec = await self.make_baseline(cid)
                if rec and rec["status"] == READY:
                    log("INFO", correlationId=cid, msg="baseline pack created", userId=BASELINE_USER_ID)
                    return
                log("WARN", correlationId=cid, msg="baseline pack not ready, will retry",
                    status=rec and rec["status"], error=rec and rec.get("error"), retryInS=delay)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                log("WARN", correlationId=cid, msg="baseline attempt failed, will retry", error=repr(exc),
                    retryInS=delay)
            await asyncio.sleep(delay)
            delay = min(delay * 2, self.settings.baseline_retry_max_s)
