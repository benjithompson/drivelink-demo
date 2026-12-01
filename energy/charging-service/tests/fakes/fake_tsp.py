"""Fake TSP upstream for tests: the charge-limits part of ARCHITECTURE.md section 7.1.

In component tests it runs in process (httpx.ASGITransport). For a manual end-to-end check run it as a server:

    .venv/bin/python -m tests.fakes.fake_tsp --port 17391

`GET /_calls` returns the received requests. `DELETE /_calls` clears them.
"""

from __future__ import annotations

import argparse

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


def create_fake_tsp(api_key: str | None = None) -> FastAPI:
    app = FastAPI(title="fake TSP")
    app.state.calls = []

    @app.put("/tsp/v1/vehicles/{vin}/charge-limits")
    async def charge_limits(vin: str, request: Request):
        body = await request.json()
        app.state.calls.append(
            {"method": "PUT", "path": request.url.path, "headers": dict(request.headers), "body": body}
        )
        if api_key is not None and request.headers.get("x-tsp-api-key") != api_key:
            return JSONResponse({"code": "UNAUTHORIZED"}, status_code=401)
        scn = request.headers.get("x-scenario")
        if scn == "server-error":
            return JSONResponse({"code": "INTERNAL"}, status_code=500)
        if scn == "vehicle-offline":
            return JSONResponse({"code": "VEHICLE_OFFLINE"}, status_code=409)
        return {"acTargetPct": body.get("acTargetPct"), "dcTargetPct": body.get("dcTargetPct")}

    @app.get("/_calls")
    async def calls():
        return app.state.calls

    @app.delete("/_calls")
    async def clear():
        app.state.calls.clear()
        return {"cleared": True}

    return app


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=17391)
    parser.add_argument("--api-key", default=None)
    args = parser.parse_args()
    uvicorn.run(create_fake_tsp(args.api_key), host="127.0.0.1", port=args.port, log_level="warning")
