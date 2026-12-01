"""Settings from environment variables (ARCHITECTURE.md section 8)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

SERVICE = "test-data-service"
VERSION = "1.0.0"
OWNER_SERVICES = ("identity", "vehicle", "charging", "aftersales", "notification")


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return default


@dataclass
class Settings:
    port: int = 8080
    database_url: str = "postgres://tdm_svc:tdm_svc@postgres:5432/tdm"
    test_data_enabled: bool = True
    test_data_key: str = "dev-test-data-key"
    gateway_public_url: str = "http://localhost:8000"
    owner_urls: dict[str, str] = field(default_factory=lambda: {
        "identity": "http://identity-service:8080",
        "vehicle": "http://vehicle-service:8080",
        "charging": "http://charging-service:8080",
        "aftersales": "http://aftersales-service:8080",
        "notification": "http://notification-service:8080",
    })
    parallelism: int = 8               # concurrent owner calls per pack
    global_parallelism: int = 32       # concurrent owner calls over all packs
    wait_timeout_s: float = 60.0       # ?wait=true
    consistency_timeout_s: float = 45.0
    consistency_poll_s: float = 1.0
    owner_timeout_s: float = 15.0
    expiry_interval_s: float = 60.0
    baseline_retry_max_s: float = 60.0
    baseline_enabled: bool = True
    max_customers: int = 500

    @classmethod
    def from_env(cls) -> "Settings":
        s = cls()
        s.port = _int("PORT", s.port)
        s.database_url = os.environ.get("DATABASE_URL", s.database_url)
        s.test_data_enabled = os.environ.get("TEST_DATA_ENABLED", "true").lower() == "true"
        s.test_data_key = os.environ.get("TEST_DATA_KEY", s.test_data_key)
        s.gateway_public_url = os.environ.get("GATEWAY_PUBLIC_URL", s.gateway_public_url).rstrip("/")
        for name in OWNER_SERVICES:
            s.owner_urls[name] = os.environ.get(f"{name.upper()}_URL", s.owner_urls[name]).rstrip("/")
        s.parallelism = max(1, _int("TDM_PARALLELISM", s.parallelism))
        s.global_parallelism = max(s.parallelism, _int("TDM_GLOBAL_PARALLELISM", s.global_parallelism))
        s.wait_timeout_s = _float("TDM_WAIT_TIMEOUT_S", s.wait_timeout_s)
        s.consistency_timeout_s = _float("TDM_CONSISTENCY_TIMEOUT_S", s.consistency_timeout_s)
        s.consistency_poll_s = _float("TDM_CONSISTENCY_POLL_S", s.consistency_poll_s)
        s.owner_timeout_s = _float("TDM_OWNER_TIMEOUT_S", s.owner_timeout_s)
        s.expiry_interval_s = _float("TDM_EXPIRY_INTERVAL_S", s.expiry_interval_s)
        s.baseline_retry_max_s = _float("TDM_BASELINE_RETRY_MAX_S", s.baseline_retry_max_s)
        s.baseline_enabled = os.environ.get("TDM_BASELINE_ENABLED", "true").lower() == "true"
        s.max_customers = _int("TDM_MAX_CUSTOMERS", s.max_customers)
        return s
