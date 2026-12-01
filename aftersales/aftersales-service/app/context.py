"""Request context: correlation id and scenario, for logs, upstream calls and events."""

from __future__ import annotations

from contextvars import ContextVar

correlation_id: ContextVar[str | None] = ContextVar("correlation_id", default=None)
scenario: ContextVar[str | None] = ContextVar("scenario", default=None)


def outbound_headers() -> dict[str, str]:
    """Headers for every upstream call (ARCHITECTURE.md section 2)."""
    headers: dict[str, str] = {}
    cid = correlation_id.get()
    if cid:
        headers["X-Correlation-Id"] = cid
    scn = scenario.get()
    if scn:
        headers["X-Scenario"] = scn
    return headers
