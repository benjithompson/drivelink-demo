"""Start the service: `python -m app`."""

import uvicorn

from .config import Settings
from .logs import setup_logging


def main() -> None:
    settings = Settings.from_env()
    setup_logging()
    uvicorn.run(
        "app.main:create_app_from_env",
        factory=True,
        host="0.0.0.0",
        port=settings.port,
        log_config=None,
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
