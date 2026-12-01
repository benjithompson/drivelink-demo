"""Shared helpers: settings, problem responses, logging, scenario lookup."""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone

from fastapi import Request
from fastapi.responses import JSONResponse

SERVICE = "upstream-sim"
VERSION = "1.0.0"


def env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


class Settings:
    """All settings come from environment variables (ARCHITECTURE.md section 2)."""

    def __init__(self) -> None:
        self.latency_ms = env_int("SIM_LATENCY_MS", 20)
        self.slow_min_ms = env_int("SIM_SLOW_MIN_MS", 2000)
        self.slow_max_ms = env_int("SIM_SLOW_MAX_MS", 3000)
        # battery-insights-service stand-in, scenario insights-slow
        self.insights_slow_min_ms = env_int("SIM_INSIGHTS_SLOW_MIN_MS", 4000)
        self.insights_slow_max_ms = env_int("SIM_INSIGHTS_SLOW_MAX_MS", 8000)
        # When set, the sim checks the credential. When empty, it accepts any value.
        self.tsp_api_key = os.environ.get("TSP_API_KEY", "")
        self.crm_api_token = os.environ.get("CRM_API_TOKEN", "")


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def correlation_id(request: Request) -> str:
    return getattr(request.state, "correlation_id", "") or request.headers.get("x-correlation-id", "")


def scenario(request: Request) -> str:
    return (request.headers.get("x-scenario") or "").strip().lower()


def problem(request: Request, status: int, code: str, title: str, detail: str = "") -> JSONResponse:
    body = {
        "type": f"https://drivelink.test/problems/{code.lower().replace('_', '-')}",
        "title": title,
        "status": status,
        "code": code,
        "detail": detail or title,
        "correlationId": correlation_id(request),
    }
    return JSONResponse(body, status_code=status, media_type="application/problem+json")


def log(level: str, **fields) -> None:
    line = {"ts": now_iso(), "level": level, "service": SERVICE}
    line.update(fields)
    sys.stdout.write(json.dumps(line, separators=(",", ":")) + "\n")
    sys.stdout.flush()
