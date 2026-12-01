"""Start the Perfectum Patient API: python -m app"""

import os

import uvicorn


def main() -> None:
    uvicorn.run("app.api:app", host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), log_level="warning",
                access_log=False, proxy_headers=False)


if __name__ == "__main__":
    main()
