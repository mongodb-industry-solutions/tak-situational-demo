import asyncio
import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

import recorder
import storage
from db import missions as missions_db
from routers import (
    alerts,
    chat,
    ditto,
    files,
    genymotion,
    mapitems,
    missions,
    systemai,
    telemetry,
    tracks,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start the mission recorder with the app, and stop it cleanly on shutdown.

    The recorder is a background thread that tails the `track` change stream
    while a mission is active — see recorder.py. It is harmless when no mission
    is running (it just idles), and it must never be able to take the API down,
    so it owns its own error handling.
    """
    # Before the recorder, which reads the mission collection on its first loop.
    await asyncio.to_thread(missions_db.ensure_indexes)
    # A mission left pending by a backend that died mid-start holds the single
    # slot while active() ignores it, so nothing could ever start again.
    await asyncio.to_thread(missions_db.recover_pending)
    stop_recorder = recorder.start()
    # Closes a mission that outlives its idle limit or its hard cap. Runs here,
    # not on a request, so it fires even when nobody is watching.
    limit_task = asyncio.create_task(_enforce_mission_limits())
    try:
        yield
    finally:
        limit_task.cancel()
        stop_recorder.set()


async def _enforce_mission_limits() -> None:
    log = logging.getLogger("missions")
    while True:
        await asyncio.sleep(15)
        try:
            reason = await asyncio.to_thread(missions_db.enforce_limits)
            if reason:
                log.info("mission auto-completed: %s", reason)
            # However the mission ended — here, or from the Complete button —
            # this is what powers its devices off. The browser may be closed.
            await genymotion.power_off_if_due()
        except Exception:
            log.warning("mission limit check failed", exc_info=True)


app = FastAPI(title="TAK Situational Demo", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(missions.router, prefix="/api")
app.include_router(tracks.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(mapitems.router, prefix="/api")
app.include_router(alerts.router, prefix="/api")
app.include_router(files.router, prefix="/api")
app.include_router(telemetry.router, prefix="/api")
app.include_router(systemai.router, prefix="/api")
app.include_router(genymotion.router, prefix="/api")
app.include_router(ditto.router, prefix="/api")


def _truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes", "on")


@app.get("/api/health")
async def api_health():
    """Liveness/readiness probe target.

    Deliberately cheap — no database round-trip — because the Kubernetes probes
    in infra/local/backend.yaml and environment/*.yaml hit it on a short
    interval. Use /api/features to see what is actually wired up.
    """
    return {"status": "ok"}


@app.get("/api/features")
async def api_features():
    """Advertise which optional capabilities this deployment has.

    The same image runs locally (self-hosted MongoDB EA + Ditto Big Peer) and on
    Kanopy (Atlas + Ditto Cloud), with different things configured. The frontend
    reads this to decide what to render, so a fresh clone shows a coherent UI
    instead of panels that fail on every call.
    """
    devices = genymotion.configured_devices()
    return {
        # On wherever emulated devices are configured, which is the deployed and
        # development runs. The self-hosted stack sets ENABLE_SIMULATE=false
        # because it has no Genymotion instances; the device check is the real
        # gate, so an unconfigured deployment never shows a view that cannot
        # connect to anything.
        "simulate": _truthy(os.getenv("ENABLE_SIMULATE", "true")) and bool(devices),
        # Which emulated devices exist (e.g. ["alpha"]). A simulated mission
        # renders only these rather than assuming both ALPHA and BRAVO.
        "simulateDevices": devices,
        # One operator at a time. See db/missions.py.
        "singleSession": missions_db.SINGLE_SESSION,
        # Mission reports. False when no object store is configured, so the
        # button is hidden rather than failing on every click.
        "reports": storage.enabled(),
        # True when a Ditto identity can be produced for ATAK pairing — either a
        # self-hosted Big Peer or the cloud QR asset in S3. Uses the same check
        # as the endpoints that serve it, so a partial self-hosted config (e.g.
        # no auth/websocket URL) fails closed instead of showing a broken QR.
        "joinMesh": ditto._local_identity() is not None
        or bool(os.getenv("S3_ASSET_BUCKET") and os.getenv("S3_ASSET_KEY")),
    }


@app.get("/")
async def health():
    return {"message": "Server is running"}
