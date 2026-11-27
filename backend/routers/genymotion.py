import logging
import os

import httpx
from fastapi import APIRouter, HTTPException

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
# instance id (GENYMOTION_PAAS_INSTANCE_<LABEL>). It is deliberately NOT the token: the
# token is handed to the browser, and an instance id is an AWS identifier we would
# rather not leak to every dashboard viewer. With the instance id set, POST calls
# ec2:StartInstances and DELETE calls ec2:StopInstances. Without it, the device is
# treated as always-on and those endpoints only manage the browser session — which is
# how this runs until the Kanopy IRSA role is granted those two actions.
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
_PROBE_TIMEOUT = float(os.environ.get("GENYMOTION_PROBE_TIMEOUT", "4"))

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

# States from which StartInstances is legal. Anything else (pending, stopping,
# shutting-down) is already in transition, and calling start would only error.
_STARTABLE = {"stopped"}


def configured_devices() -> list[str]:
    """Labels of devices with both a host and a token, in display order.

    /api/features reports this so the Simulate view renders only devices that
    actually exist. Production has ALPHA but no BRAVO yet; rendering BRAVO
    there would show a panel that can never connect.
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


def stop_managed() -> None:
    """Power off every device this deployment manages.

    Best-effort: a device without an instance id is assumed always-on and left
    alone, and a failure to reach AWS is logged rather than raised. Called when a
    mission ends, which must succeed even if the instances cannot be stopped.
    """
    for label, device in DEVICES.items():
        if not device.get("instance_id"):
            continue
        try:
            _transition(device["instance_id"], "stop_instances")
        except HTTPException as exc:
            logger.warning("could not stop %s: %s", label, exc.detail)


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


async def _reachable(host: str) -> bool:
    """Whether the instance is up far enough to serve its signalling endpoint.

    An instance that is stopped, still booting, or whose player has not come up
    refuses or times out on a plain HTTPS GET to its host. That is a cheap and
    sufficient stand-in for the WebSocket upgrade the player performs: if the box
    answers at all, it is past boot. Any failure — connection refused, TLS error,
    timeout — means it is not ready, which is not an error worth raising.
    """
    try:
        async with httpx.AsyncClient(timeout=_PROBE_TIMEOUT, verify=True) as client:
            await client.get(f"https://{host}/")
        return True
    except httpx.HTTPError as exc:
        logger.info("Genymotion probe of %s failed: %s", host, exc)
        return False


def _online(device: dict) -> dict:
    return {
        "state": "ONLINE",
        "webrtcAddress": f"wss://{device['host']}",
        "token": device["token"],
    }


async def _state(device: dict) -> dict:
    """The state the browser should see for a device.

    ONLINE, with the connection fields, only when the signalling endpoint answers.
    Otherwise the EC2 state when we can ask for it, and OFFLINE when we can't —
    the instance is assumed always-on and simply isn't up.
    """
    if await _reachable(device["host"]):
        return _online(device)
    if device["instance_id"]:
        return {
            "state": _EC2_TO_STATE.get(
                _instance_state(device["instance_id"]), "UNKNOWN"
            )
        }
    return {"state": "OFFLINE"}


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

    if device["instance_id"] and _instance_state(device["instance_id"]) in _STARTABLE:
        _transition(device["instance_id"], "start_instances")

    state = await _state(device)
    return {"label": label, **state}


@router.get("/genymotion/device")
async def device_state(label: str):
    """Current state of a device.

    ONLINE (with the connection fields) only when the signalling endpoint answers.
    While the instance is coming up this reports BOOTING, so the player keeps
    polling; the connection fields are withheld until then so it cannot try to
    connect to a box that is not ready.
    """
    return await _state(_device(label))


@router.delete("/genymotion/device")
async def stop_device(label: str):
    """End the browser session, and power the instance off if we manage it.

    With an instance id configured this calls ec2:StopInstances. Without one it
    only validates the label, so an unknown device is still a misconfiguration
    rather than a silent success, and the instance is left running.
    """
    device = _device(label)
    if device["instance_id"]:
        _transition(device["instance_id"], "stop_instances")
        return {"ok": True, "state": "STOPPING"}
    return {"ok": True, "state": "STOPPED"}
