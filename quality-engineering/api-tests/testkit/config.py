"""Settings from environment variables. No value here is printed by the tests."""
from __future__ import annotations

import os
import socket
from dataclasses import dataclass, field
from pathlib import Path


def _repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "api-platform" / "contracts" / "mobile-api" / "openapi.yaml").is_file():
            return parent
    return here.parents[3]


def _run_label() -> str:
    run = os.environ.get("GITHUB_RUN_ID") or os.environ.get("CI_PIPELINE_ID") or socket.gethostname()
    worker = os.environ.get("PYTEST_XDIST_WORKER", "main")
    return f"{run}/{worker}"


@dataclass(frozen=True)
class Settings:
    gateway_url: str = field(default_factory=lambda: os.environ.get("GATEWAY_URL", "http://localhost:8000").rstrip("/"))
    # The local environment uses the example key of ARCHITECTURE.md section 8. CI sets a secret.
    test_data_key: str = field(default_factory=lambda: os.environ.get("TEST_DATA_KEY", "dev-test-data-key"))
    contract_path: Path = field(default_factory=lambda: Path(
        os.environ.get("CONTRACT_PATH")
        or _repo_root() / "api-platform" / "contracts" / "mobile-api" / "openapi.yaml"))
    request_timeout_s: float = field(default_factory=lambda: float(os.environ.get("REQUEST_TIMEOUT_S", "20")))
    # POST /packs?wait=true answers within 60 s (504 after that). Leave a margin.
    pack_timeout_s: float = field(default_factory=lambda: float(os.environ.get("PACK_TIMEOUT_S", "90")))
    pack_ttl_minutes: int = field(default_factory=lambda: int(os.environ.get("PACK_TTL_MINUTES", "60")))
    keep_packs: bool = field(default_factory=lambda: os.environ.get("KEEP_PACKS", "") == "1")
    run_label: str = field(default_factory=_run_label)


settings = Settings()
