"""Calls to the internal APIs of the owner services (ARCHITECTURE.md sections 2.2 and 4)."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from .config import SERVICE, Settings
from .logs import log

RETRY_STATUS = {502, 503, 504}


class OwnerError(Exception):
    def __init__(self, service: str, method: str, path: str, status: int | None, detail: str) -> None:
        self.service, self.method, self.path, self.status, self.detail = service, method, path, status, detail
        where = f"{service} {method} {path}"
        super().__init__(f"{where} -> {status}: {detail}" if status else f"{where}: {detail}")


class Owners:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.settings = settings
        self.client = httpx.AsyncClient(timeout=settings.owner_timeout_s, transport=transport)
        self.global_limit = asyncio.Semaphore(settings.global_parallelism)

    async def close(self) -> None:
        await self.client.aclose()

    def headers(self, pack_id: str, correlation_id: str) -> dict[str, str]:
        return {
            "X-Test-Data-Key": self.settings.test_data_key,
            "X-Data-Pack-Id": pack_id,
            "X-Caller": SERVICE,
            "X-Correlation-Id": correlation_id,
        }

    async def call(self, service: str, method: str, path: str, pack_id: str, correlation_id: str, *,
                   json: Any = None, params: dict | None = None, ok: tuple[int, ...] = (200, 201, 204),
                   retries: int = 2) -> httpx.Response:
        url = self.settings.owner_urls[service] + path
        delay = 0.5
        last: str = ""
        for attempt in range(retries + 1):
            started = time.perf_counter()
            try:
                async with self.global_limit:
                    resp = await self.client.request(method, url, json=json, params=params,
                                                     headers=self.headers(pack_id, correlation_id))
            except httpx.TransportError as exc:
                last = f"{type(exc).__name__}: {exc}"
                log("WARN", correlationId=correlation_id, msg="owner call failed", service_called=service,
                    method=method, path=path, attempt=attempt + 1, error=last, packId=pack_id)
            else:
                log("DEBUG", correlationId=correlation_id, msg="owner call", service_called=service, method=method,
                    path=path, status=resp.status_code, ms=round((time.perf_counter() - started) * 1000, 1),
                    packId=pack_id)
                if resp.status_code in ok:
                    return resp
                if resp.status_code not in RETRY_STATUS or attempt == retries:
                    raise OwnerError(service, method, path, resp.status_code, resp.text[:500])
                last = f"HTTP {resp.status_code}"
            if attempt < retries:
                await asyncio.sleep(delay)
                delay *= 2
        raise OwnerError(service, method, path, None, last)

    # --- provisioning -------------------------------------------------------

    async def create_customer(self, pack_id: str, cid: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            resp = await self.call("identity", "POST", "/internal/customers", pack_id, cid, json=body, ok=(200, 201))
            return resp.json()
        except OwnerError as exc:
            if exc.status != 409:
                raise
            # A retry after a lost answer, or a leftover of the same pack: use the existing user.
            found = await self.call("identity", "GET", "/internal/customers", pack_id, cid,
                                    params={"email": body["email"]}, ok=(200,))
            for user in found.json() or []:
                if user.get("email", "").lower() == body["email"].lower():
                    return user
            raise

    async def create_vehicle(self, pack_id: str, cid: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            resp = await self.call("vehicle", "POST", "/internal/vehicles", pack_id, cid, json=body, ok=(200, 201))
            return resp.json()
        except OwnerError as exc:
            if exc.status != 409:
                raise
            found = await self.call("vehicle", "GET", f"/internal/vehicles/{body['vin']}", pack_id, cid, ok=(200,))
            car = found.json()
            if car.get("ownerUserId") == body["ownerUserId"]:
                return car
            raise

    async def seed_alert(self, pack_id: str, cid: str, body: dict[str, Any]) -> None:
        await self.call("notification", "POST", "/internal/test-data/alerts", pack_id, cid, json=body, ok=(200, 201))

    # --- test data hooks ----------------------------------------------------

    async def pack_counts(self, service: str, pack_id: str, cid: str) -> dict[str, Any]:
        resp = await self.call(service, "GET", f"/internal/test-data/packs/{pack_id}", pack_id, cid,
                               ok=(200, 404), retries=0)
        if resp.status_code == 404:
            return {}
        return (resp.json() or {}).get("counts") or {}

    async def delete_pack(self, service: str, pack_id: str, cid: str) -> dict[str, Any]:
        resp = await self.call(service, "DELETE", f"/internal/test-data/packs/{pack_id}", pack_id, cid,
                               ok=(200, 204, 404), retries=3)
        if resp.status_code != 200 or not resp.content:
            return {}
        return (resp.json() or {}).get("deleted") or {}
