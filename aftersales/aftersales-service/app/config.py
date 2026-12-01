"""Settings from environment variables (ARCHITECTURE.md section 8)."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _flag(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    jwt_secret: str
    port: int = 8080
    test_data_enabled: bool = False
    test_data_key: str = ""
    database_url: str = "postgres://aftersales_svc:aftersales_svc@postgres:5432/aftersales"
    kafka_brokers: str = "kafka:9092"
    kafka_group: str = "aftersales-service"
    dms_base_url: str = "http://upstream-sim:8080"
    dms_timeout_s: float = 10.0
    dms_dealer_codes: tuple[str, ...] = ("sc-204", "sc-311", "sc-415")
    preferred_dealer_code: str = "sc-204"
    dealer_cache_ttl_s: float = 600.0

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("JWT_SECRET", "")
        if not secret:
            raise RuntimeError("JWT_SECRET is not set")
        codes = os.environ.get("DMS_DEALER_CODES")
        return cls(
            jwt_secret=secret,
            port=int(os.environ.get("PORT", "8080")),
            test_data_enabled=_flag(os.environ.get("TEST_DATA_ENABLED")),
            test_data_key=os.environ.get("TEST_DATA_KEY", ""),
            database_url=os.environ.get("DATABASE_URL", cls.database_url),
            kafka_brokers=os.environ.get("KAFKA_BROKERS", cls.kafka_brokers),
            kafka_group=os.environ.get("KAFKA_GROUP", cls.kafka_group),
            dms_base_url=os.environ.get("DMS_BASE_URL", cls.dms_base_url),
            dms_timeout_s=float(os.environ.get("DMS_TIMEOUT_S", "10")),
            dms_dealer_codes=tuple(c.strip() for c in codes.split(",") if c.strip()) if codes else cls.dms_dealer_codes,
            preferred_dealer_code=os.environ.get("PREFERRED_DEALER_CODE", cls.preferred_dealer_code),
            dealer_cache_ttl_s=float(os.environ.get("DEALER_CACHE_TTL_S", "600")),
        )
