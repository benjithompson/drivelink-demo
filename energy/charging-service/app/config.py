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
    mongo_url: str = "mongodb://mongo:27017"
    mongo_db: str = "energy"
    kafka_brokers: str = "kafka:9092"
    kafka_group: str = "charging-service"
    tsp_base_url: str = "http://upstream-sim:8080"
    tsp_api_key: str = ""
    tsp_timeout_s: float = 5.0

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("JWT_SECRET", "")
        if not secret:
            raise RuntimeError("JWT_SECRET is not set")
        return cls(
            jwt_secret=secret,
            port=int(os.environ.get("PORT", "8080")),
            test_data_enabled=_flag(os.environ.get("TEST_DATA_ENABLED")),
            test_data_key=os.environ.get("TEST_DATA_KEY", ""),
            mongo_url=os.environ.get("MONGO_URL", cls.mongo_url),
            mongo_db=os.environ.get("MONGO_DB", cls.mongo_db),
            kafka_brokers=os.environ.get("KAFKA_BROKERS", cls.kafka_brokers),
            kafka_group=os.environ.get("KAFKA_GROUP", cls.kafka_group),
            tsp_base_url=os.environ.get("TSP_BASE_URL", cls.tsp_base_url),
            tsp_api_key=os.environ.get("TSP_API_KEY", ""),
            tsp_timeout_s=float(os.environ.get("TSP_TIMEOUT_S", "5")),
        )
