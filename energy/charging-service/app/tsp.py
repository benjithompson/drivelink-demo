"""Client for the TSP upstream (ARCHITECTURE.md section 7.1)."""

from __future__ import annotations

import time
from urllib.parse import quote

import httpx

from .context import outbound_headers
from .logs import fields, log


class TspError(Exception):
    def __init__(self, status: int | None, detail: str) -> None:
        super().__init__(f"TSP error {status}: {detail}")
        self.status = status
        self.detail = detail


class TspClient:
    def __init__(self, base_url: str, api_key: str, timeout_s: float, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._api_key = api_key
        self._http = httpx.AsyncClient(base_url=base_url, timeout=timeout_s, transport=transport)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def put_charge_limits(self, vin: str, ac_target_pct: int, dc_target_pct: int) -> dict:
        path = f"/tsp/v1/vehicles/{quote(vin, safe='')}/charge-limits"
        headers = {"X-Tsp-Api-Key": self._api_key, **outbound_headers()}
        start = time.perf_counter()
        status: int | None = None
        try:
            resp = await self._http.put(path, json={"acTargetPct": ac_target_pct, "dcTargetPct": dc_target_pct}, headers=headers)
            status = resp.status_code
        except httpx.HTTPError as exc:
            raise TspError(None, f"{type(exc).__name__}: {exc}") from exc
        finally:
            ms = round((time.perf_counter() - start) * 1000, 1)
            log.info("upstream call", extra=fields(upstream="tsp", method="PUT", path=path, status=status, ms=ms))
        if resp.status_code != 200:
            raise TspError(resp.status_code, resp.text[:300])
        try:
            return resp.json()
        except ValueError:
            return {}
