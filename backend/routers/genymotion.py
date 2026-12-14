import asyncio
import logging
import os

from fastapi import APIRouter, HTTPException

import device_prep
from db import missions

router = APIRouter()
logger = logging.getLogger(__name__)

# One Genymotion PaaS EC2 instance per device label. The WebSocket signalling endpoint
# on these boxes is NOT behind the console's Basic Auth (verified 2026-09-04: a bare WS
# upgrade to wss://<host>/ with zero credentials returns a clean 101 Switching
# Protocols). Auth is the in-band `{type:"token", token}` message the player sends after
# connecting, and the value the console itself uses for that token is simply the EC2
# instance id — so that's what we hand the browser too.
#
# Powering the instance on and off is optional and driven by a separate env var, the
# instance id (GENYMOTION_PAAS_INSTANCE_<LABEL>). It is configured apart from the
# token even though the two hold the same value, so that power control can be left
# off while the screen still works. With the instance id set, the instance is started
# when a simulated mission needs it and stopped when that mission ends. Without it,
# the device is treated as always-on.
#
# Credentials come from the default boto3 chain: the pod's IRSA role when deployed,
# the ambient AWS profile when run locally. There is no static key anywhere.
DEVICES = {
    "alpha": {
        "host": os.environ.get("GENYMOTION_PAAS_HOST_ALPHA"),
        "token": os.environ.get("GENYMOTION_PAAS_TOKEN_ALPHA"),
        "instance_id": os.environ.get("GENYMOTION_PAAS_INSTANCE_ALPHA"),
    },
    "bravo": {
        "host": os.environ.get("GENYMOTION_PAAS_HOST_BRAVO"),
        "token": os.environ.get("GENYMOTION_PAAS_TOKEN_BRAVO"),
        "instance_id": os.environ.get("GENYMOTION_PAAS_INSTANCE_BRAVO"),
    },
}

# How long a reachability probe may take before the device is reported not-yet-ready.
# Short on purpose: GET is polled every few seconds by the player.
_PROBE_TIMEOUT = float(os.environ.get("GENYMOTION_PROBE_TIMEOUT", "15"))

# EC2 names mapped onto what the player understands. ONLINE is deliberately absent:
# "the hypervisor says running" is not "the player can connect", so a `running`
# instance is reported BOOTING until the signalling endpoint actually answers.
_EC2_TO_STATE = {
    "pending": "BOOTING",
    "running": "BOOTING",
    "stopping": "STOPPING",
    "stopped": "STOPPED",
    "shutting-down": "STOPPING",
    "terminated": "ERROR",
}

# How long the devices stay up after a mission ends, so they receive its
# archive before they power off.
_POWER_OFF_GRACE = float(os.environ.get("GENYMOTION_POWER_OFF_GRACE", "20"))

# Keeps device setups from being garbage-collected mid-flight.
_background: set[asyncio.Task] = set()

# States from which StartInstances is legal. Anything else (pending, stopping,
# shutting-down) is already in transition, and calling start would only error.
_STARTABLE = {"stopped"}


def configured_devices() -> list[str]:
    """Labels of devices with both a host and a token, in display order.

    /api/features reports this so a simulated mission renders only devices
    that actually exist, rather than a panel that can never connect.
    """
    return [label for label, d in DEVICES.items() if d["host"] and d["token"]]


def _device(label: str):
    device = DEVICES.get((label or "").lower())
    if not device or not device["host"] or not device["token"]:
        raise HTTPException(
            500,
            f'no Genymotion device configured for "{label}" — set '
            f"GENYMOTION_PAAS_HOST_{label.upper()} / GENYMOTION_PAAS_TOKEN_{label.upper()}",
        )
    return device


def _ec2():
    """A boto3 EC2 client, or a 503 if AWS access isn't available here.

    Imported lazily, matching the rest of the backend: a deployment without the
    instance ids set never imports boto3 at all, so a missing dependency can only
    disable this one feature.
    """
    try:
        import boto3
        from botocore.exceptions import BotoCoreError
    except ImportError:
        raise HTTPException(503, "boto3 not installed — cannot manage EC2 instances")

    region = (
        os.environ.get("GENYMOTION_EC2_REGION")
        or os.environ.get("AWS_REGION")
        or "us-east-1"
    )
    try:
        return boto3.client("ec2", region_name=region), BotoCoreError
    except BotoCoreError as exc:
        raise HTTPException(503, f"EC2 client init failed: {exc}")


def _instance_state(instance_id: str) -> str:
    """The EC2 state name for an instance, or a 503 if AWS can't answer."""
    client, boto_core_error = _ec2()
    try:
        from botocore.exceptions import ClientError

        resp = client.describe_instances(InstanceIds=[instance_id])
    except ClientError as exc:
        raise HTTPException(503, f"describe_instances failed for {instance_id}: {exc}")
    except boto_core_error as exc:
        raise HTTPException(503, f"EC2 request failed for {instance_id}: {exc}")

    reservations = resp.get("Reservations", [])
    instances = reservations[0].get("Instances", []) if reservations else []
    if not instances:
        raise HTTPException(503, f"no such EC2 instance: {instance_id}")
    return instances[0].get("State", {}).get("Name", "unknown")


def stopped_managed() -> tuple[bool, str | None]:
    """Whether every managed instance is powered off.

    A simulated mission may only start from a stopped fleet, so a presenter can
    never walk into one that is already running from a previous session. Returns
    the label of the first one that is not stopped. A device with no instance id
    is assumed always-on and is not checked.
    """
    for label, device in DEVICES.items():
        if not device.get("instance_id"):
            continue
        if _instance_state(device["instance_id"]) != "stopped":
            return False, label
    return True, None


def stop_managed() -> bool:
    """Power off every device this deployment manages. True if all were told to.

    Best-effort: a device without an instance id is assumed always-on and left
    alone, and a failure to reach AWS is logged rather than raised.
    """
    ok = True
    for label, device in DEVICES.items():
        if not device.get("instance_id"):
            continue
        try:
            _transition(device["instance_id"], "stop_instances")
        except HTTPException as exc:
            ok = False
            logger.warning("could not stop %s: %s", label, exc.detail)
    return ok


def _spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)


async def power_off_if_due() -> None:
    """Power the devices off once an ended mission's grace period has passed.

    Called on a schedule. A failed stop is retried on the next call.
    """
    await asyncio.to_thread(_power_off_if_due)


def _power_off_if_due() -> None:
    if _in_simulated_mission():
        # A new mission started in the meantime and is using them.
        missions.clear_power_off()
        return
    ended = missions.power_off_due(int(_POWER_OFF_GRACE * 1000))
    if not ended:
        return
    # Always park, whatever else happens: it unlocks and closes ATAK, and it is
    # what reports whether an emergency was cancelled.
    cancelled = _park(ended)
    # Retire the events when the completion's archive failed, and again when
    # parking cancelled an emergency, which writes a new alert. Skip both once a
    # mission that owns the live data has started.
    if not missions.active() and (missions.archive_pending() or cancelled):
        try:
            missions.archive_events()
        except Exception:
            # Leave the power-off pending so the next pass retries the archive
            # before the devices are stopped.
            logger.warning("could not archive events before power-off", exc_info=True)
            return
        missions.clear_archive_pending()
    if stop_managed():
        missions.clear_power_off()


def _park(ended_ms: int) -> bool:
    """Have each device clean up after the mission and close ATAK.

    Returns whether any device cancelled an emergency. The devices are done at
    the same time: each takes a while, and they are costing money until stopped.
    """
    from concurrent.futures import ThreadPoolExecutor

    def one(item: tuple[str, dict]) -> bool:
        label, device = item
        try:
            return device_prep.park(device, ended_ms)
        except Exception:
            logger.warning("could not park %s", label, exc_info=True)
            return False

    devices = [(k, d) for k, d in DEVICES.items() if d["host"] and d["token"]]
    if not devices:
        return False
    with ThreadPoolExecutor(max_workers=len(devices)) as pool:
        return any(list(pool.map(one, devices)))


async def _prepare(
    mission_id: str, label: str, device: dict, resync: bool, position: dict | None
) -> None:
    ok = False
    synced_first = None
    last_ended_ms = await asyncio.to_thread(missions.last_archived)
    for attempt in (1, 2):
        try:
            synced_first = await asyncio.to_thread(
                device_prep.prepare, device, resync, last_ended_ms, position
            )
            ok = True
            break
        except Exception:
            logger.warning(
                "could not prepare %s for the mission (attempt %s)",
                label,
                attempt,
                exc_info=True,
            )
    await asyncio.to_thread(
        missions.finish_device_prep, mission_id, label, ok, synced_first
    )


def _simulated_mission() -> dict | None:
    """The active mission if it is a simulated one, else None."""
    mission = missions.active()
    if mission and mission.get("mode") == missions.MODE_SIMULATED:
        return mission
    return None


def _in_simulated_mission() -> bool:
    return _simulated_mission() is not None


async def _power_state(device: dict) -> str | None:
    """The EC2 state of a managed device, or None when it cannot be known.

    None covers both an unmanaged device and AWS not answering. Either way the
    caller falls back to asking the device itself.
    """
    if not device["instance_id"]:
        return None
    try:
        return await asyncio.to_thread(_instance_state, device["instance_id"])
    except HTTPException as exc:
        logger.warning("could not read the instance state: %s", exc.detail)
        return None


async def _prepared(label: str, device: dict, mission: dict | None) -> bool:
    """Whether a reachable device is ready to be shown.

    Outside a simulated mission there is nothing to set up. Inside one, the
    first poll to find the device reachable starts its setup, and the device is
    withheld until that finishes. A setup that fails still releases the device:
    a screen in the wrong state is more useful than none.
    """
    if not mission or missions.device_ready(mission, label):
        return True
    if await asyncio.to_thread(missions.claim_device_prep, mission["_id"], label):
        resync = bool(mission.get("resync_devices"))
        position = (mission.get("device_starts") or {}).get(label)
        _spawn(_prepare(mission["_id"], label, device, resync, position))
    return False


def _transition(instance_id: str, action: str) -> None:
    """Start or stop an instance, surfacing AWS errors as a 503."""
    client, boto_core_error = _ec2()
    try:
        from botocore.exceptions import ClientError

        getattr(client, action)(InstanceIds=[instance_id])
    except ClientError as exc:
        raise HTTPException(503, f"{action} failed for {instance_id}: {exc}")
    except boto_core_error as exc:
        raise HTTPException(503, f"EC2 request failed for {instance_id}: {exc}")
    logger.info("EC2 %s issued for %s", action, instance_id)


def _probe(host: str) -> bool:
    """Blocking reachability check, run off the event loop.

    The device answers, but a probe made from inside a request handler was
    timing out while the same call outside one succeeded. Running it in a worker
    thread takes it off the loop, and the longer budget covers a slow TLS
    handshake on the device image's self-signed certificate.
    """
    try:
        import httpx

        with httpx.Client(timeout=_PROBE_TIMEOUT, verify=False) as client:
            client.get(f"https://{host}/")
        return True
    except httpx.HTTPStatusError:
        return True
    except httpx.HTTPError as exc:
        logger.warning(
            "Genymotion probe of %s failed: %s: %r", host, type(exc).__name__, exc
        )
        return False


async def _reachable(host: str) -> bool:
    """Whether the instance is up far enough to serve its signalling endpoint.

    An instance that is stopped, still booting, or whose player has not come up
    refuses or times out on a plain HTTPS GET to its host. That is a cheap and
    sufficient stand-in for the WebSocket upgrade the player performs: if the box
    answers at all, it is past boot. Any failure — connection refused, TLS error,
    timeout — means it is not ready, which is not an error worth raising.
    """
    return await asyncio.to_thread(_probe, host)


def _online(device: dict) -> dict:
    return {
        "state": "ONLINE",
        "webrtcAddress": f"wss://{device['host']}",
        "token": device["token"],
    }


async def _state(label: str, device: dict) -> dict:
    """The state the browser should see for a device.

    ONLINE, with the connection fields, only when the signalling endpoint answers
    and the device is set up for the mission. Otherwise the EC2 state when we can
    ask for it, and OFFLINE when we can't — the instance is assumed always-on and
    simply isn't up.

    Everything that blocks — the database, AWS, the probe — runs off the event
    loop, so a slow device cannot stall the other endpoints.
    """
    power = await _power_state(device)
    mission = await asyncio.to_thread(_simulated_mission)
    if power == "stopped" and mission:
        # Powered off by the previous mission after this one's view first asked.
        await asyncio.to_thread(_transition, device["instance_id"], "start_instances")
        return {"state": "BOOTING"}
    if power and power != "running":
        # A device that is shutting down still answers for a while.
        return {"state": _EC2_TO_STATE.get(power, "UNKNOWN")}
    if await _reachable(device["host"]):
        if not await _prepared(label.lower(), device, mission):
            return {"state": "PREPARING"}
        return _online(device)
    return {"state": "BOOTING" if power else "OFFLINE"}


@router.post("/genymotion/device")
async def start_device(body: dict):
    """Power on the device's EC2 instance if we manage it, then report its state.

    With an instance id configured this calls ec2:StartInstances, but only from
    `stopped` — an instance already pending, running or stopping is left alone.
    Without one, nothing is powered on and the device is assumed already running.
    """
    label = body.get("label")
    if not label:
        raise HTTPException(400, "label required")
    device = _device(label)

    if device["instance_id"]:
        power = await asyncio.to_thread(_instance_state, device["instance_id"])
        if power in _STARTABLE:
            await asyncio.to_thread(
                _transition, device["instance_id"], "start_instances"
            )

    state = await _state(label, device)
    return {"label": label, **state}


@router.get("/genymotion/device")
async def device_state(label: str):
    """Current state of a device.

    ONLINE (with the connection fields) only when the signalling endpoint answers.
    While the instance is coming up this reports BOOTING, so the player keeps
    polling; the connection fields are withheld until then so it cannot try to
    connect to a box that is not ready.
    """
    return await _state(label, _device(label))


@router.delete("/genymotion/device")
async def stop_device(label: str):
    """Disconnect a browser session. Does not power the instance off.

    The instance is shared by every viewer of the mission, so one tab closing —
    or one stale tab reloading — must not shut it down for the others. The
    mission ending is what powers the devices off, and that path does not come
    through here.
    """
    _device(label)  # an unknown label is a misconfiguration, not a silent success
    return {"ok": True, "state": "DISCONNECTED"}
