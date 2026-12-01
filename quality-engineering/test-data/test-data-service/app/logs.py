"""One JSON line per log event on stdout."""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone

from .config import SERVICE

LEVELS = {"DEBUG": 10, "INFO": 20, "WARN": 30, "ERROR": 40}
MIN_LEVEL = LEVELS.get(os.environ.get("LOG_LEVEL", "INFO").upper(), 20)


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def log(level: str, **fields) -> None:
    if LEVELS.get(level, 20) < MIN_LEVEL:
        return
    line = {"ts": now_iso(), "level": level, "service": SERVICE}
    line.update(fields)
    sys.stdout.write(json.dumps(line, separators=(",", ":"), default=str) + "\n")
    sys.stdout.flush()
