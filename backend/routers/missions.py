"""Mission lifecycle API.

Missions are the command dashboard's recording/replay unit: an operator starts
one, devices join the mesh, and everything that happens is captured so it can
be replayed afterwards. See db/missions.py for the model.

Lifecycle rules enforced here:

  • at most one ACTIVE mission, globally
  • a COMPLETED mission is read-only — the write endpoints in the other routers
    refuse to accept new data while none is active (see routers/chat.py etc.)
  • an active mission cannot be loaded for replay, nor deleted
"""

import re

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

import storage
from db import missions
from db.mdb import db as _db
from routers import genymotion

router = APIRouter()


def _serialise(doc):
    doc["_id"] = str(doc["_id"])
    return missions.as_recorded(doc)


def _detail(mission: dict) -> dict:
    """A mission with its actors attached — the shape the UI mostly wants."""
    out = missions._serialise(mission)
    out["actors"] = missions.actors(mission["_id"])
    return out


def _operator_view(mission: dict) -> dict:
    """What a browser that is allowed into the live mission gets: the mission,
    plus the code that lets it bring in another browser."""
    out = _detail(mission)
    out["resume_code"] = missions.resume_code(mission)
    return out


# ── Create / read ──────────────────────────────────────────────────────────
class Position(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class CreateMissionRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    goal: str = Field(default="", max_length=2000)
    # Optional so older clients keep working. The wizard only offers `simulated`
    # where the deployment can actually drive emulated devices.
    mode: str = Field(default=missions.MODE_REAL)
    # The browser starting the mission. Where one operator at a time is
    # enforced, this is who the mission belongs to.
    session: str | None = Field(default=None, max_length=64)
    # Where each simulated device starts, by device label. Without it a device
    # starts wherever its GPS was last left.
    device_starts: dict[str, Position] | None = None


@router.post("/missions", status_code=201)
def create_mission(body: CreateMissionRequest):
    """Start a new mission. 409s if one is already running."""
    if missions.active():
        raise HTTPException(
            status_code=409,
            detail="A mission is already active — complete it before starting another.",
        )
    # Where one operator at a time is enforced, a mission without an owner locks
    # nobody: locked_for() treats an empty session list as unlocked.
    if missions.SINGLE_SESSION and not body.session:
        raise HTTPException(
            status_code=400,
            detail="This browser has no session id, so it cannot start a mission.",
        )
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Mission name cannot be empty")
    if body.mode not in missions.MODES:
        raise HTTPException(status_code=400, detail="Unknown mission mode")
    # A simulated mission needs its devices reachable. Stopped is the normal case —
    # the view powers them on. Already running is fine too: the view connects to
    # them rather than refusing, so a mission can be started to look at devices
    # that are already up.
    if body.mode == missions.MODE_SIMULATED:
        try:
            genymotion.stopped_managed()
        except HTTPException as exc:
            raise HTTPException(
                status_code=503, detail=f"Could not check the devices: {exc.detail}"
            ) from exc
    try:
        doc = missions.create(
            name,
            body.description.strip(),
            body.goal.strip(),
            mode=body.mode,
            owner_session=body.session,
            device_starts={
                label: position.model_dump()
                for label, position in (body.device_starts or {}).items()
                if label in genymotion.DEVICES
            },
        )
    except missions.MissionAlreadyActive:
        raise HTTPException(
            status_code=409,
            detail="A mission is already active — complete it before starting another.",
        ) from None
    return _operator_view(doc)


def _require_owner(mission: dict | None, session: str | None) -> None:
    if missions.locked_for(mission, session):
        raise HTTPException(
            status_code=423, detail="Another operator is running this mission."
        )


@router.get("/missions/active")
def get_active_mission(session: str | None = None):
    """The running mission, or null. Polled by the UI to drive the live view.

    To a browser that does not own it, a mission is reported only as `locked`,
    with enough for a wait screen and no id to act on.
    """
    mission = missions.active()
    if not mission:
        return None
    if missions.locked_for(mission, session):
        return {
            "locked": True,
            "name": mission.get("name"),
            "started_at_ms": mission.get("started_at_ms"),
            "max_duration_ms": mission.get("max_duration_ms"),
        }
    return _operator_view(mission)


class ResumeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    session: str = Field(min_length=1, max_length=64)


@router.post("/missions/resume")
def resume_mission(body: ResumeRequest):
    """Let this browser into the running mission, given the mission's resume code.

    For a presenter who has changed browser or machine, or who is handing the
    mission to someone else.
    """
    mission = missions.join(body.code, body.session)
    if not mission:
        raise HTTPException(
            status_code=403, detail="That code does not match the running mission."
        )
    return _operator_view(mission)


@router.get("/missions")
def get_missions(status: str | None = None, favorite: bool | None = None):
    """Mission list for the "load a past mission" picker. Newest first."""
    if status and status not in (missions.STATUS_ACTIVE, missions.STATUS_COMPLETED):
        raise HTTPException(status_code=400, detail="Unknown status filter")
    return missions.list_missions(status=status, favorite=favorite)


@router.get("/missions/{mission_id}")
def get_mission(mission_id: str):
    mission = missions.get(mission_id)
    if not mission:
        raise HTTPException(status_code=404, detail="Mission not found")
    return _detail(mission)


@router.get("/missions/{mission_id}/timeline")
def get_mission_timeline(mission_id: str):
    """Everything needed to replay a mission: recorded positions plus the
    chat/markers/alerts/photos/AI turns that fall inside its time window.

    Returned in full rather than streamed — a demo mission is small, and the
    player needs random access to the whole timeline to scrub.
    """
    mission = missions.get(mission_id)
    if not mission:
        raise HTTPException(status_code=404, detail="Mission not found")

    start, end = missions.window(mission_id) or (0, None)
    window: dict = {"$gte": start}
    if end:
        window["$lte"] = end

    events: dict = {}
    for name in missions.EVENT_COLLECTIONS:
        # recorded(), not a plain find: a simulated mission's events are retired
        # into tombstones when it ends, and the replay must still show them.
        # _serialise presents those as live. An operator's own delete stays out.
        docs = list(
            _db.get_collection(name).find(
                missions.recorded({"b": window}), sort=[("b", 1)]
            )
        )
        events[name] = [_serialise(d) for d in docs]

    ai: dict = {"session_id": mission.get("ai_session_id"), "messages": []}
    if mission.get("ai_session_id"):
        session = _db.get_collection("ai_sessions").find_one(
            {"_id": mission["ai_session_id"]}
        )
        if session:
            ai["messages"] = session.get("messages", [])

    return {
        "mission": missions._serialise(mission),
        "actors": missions.actors(mission_id),
        "samples": missions.samples(mission_id),
        "events": events,
        "ai": ai,
        "started_at_ms": start,
        "completed_at_ms": end,
    }


# ── Lifecycle ──────────────────────────────────────────────────────────────
@router.post("/missions/{mission_id}/heartbeat")
def heartbeat(mission_id: str, session: str | None = None):
    """The open dashboard calls this to say an operator is present.

    It resets the idle clock only. Device traffic never does, so a mission whose
    browser was closed still ends once the idle limit passes.
    """
    # A waiting browser must not keep someone else's mission alive.
    _require_owner(missions.get(mission_id), session)
    if not missions.touch(mission_id):
        raise HTTPException(status_code=404, detail="No active mission with that id")
    return {"ok": True}


@router.post("/missions/{mission_id}/complete")
def complete_mission(mission_id: str, session: str | None = None):
    """Close a mission. After this, the dashboard refuses new writes."""
    mission = missions.get(mission_id)
    if not mission:
        raise HTTPException(status_code=404, detail="Mission not found")
    _require_owner(mission, session)
    if not missions.complete(mission_id):
        raise HTTPException(status_code=409, detail="Mission is not active")
    # A simulated mission's devices are powered off by the scheduled sweep in
    # main.py, shortly after this.
    return _detail(missions.get(mission_id))


class FavoriteRequest(BaseModel):
    favorite: bool


@router.post("/missions/{mission_id}/favorite")
def set_favorite(mission_id: str, body: FavoriteRequest):
    if not missions.set_favorite(mission_id, body.favorite):
        raise HTTPException(status_code=404, detail="Mission not found")
    return {"_id": mission_id, "favorite": bool(body.favorite)}


@router.get("/missions/{mission_id}/report")
def mission_report(mission_id: str):
    """The mission's PDF report. Generated on the first request and stored; every
    later request returns that same copy.

    Only a completed mission has a fixed record to report on, so a live one is
    refused rather than producing a document that would be stale a minute later.
    """
    if not storage.enabled():
        raise HTTPException(status_code=503, detail="No report storage configured")
    mission = missions.get(mission_id)
    if not mission:
        raise HTTPException(status_code=404, detail="Mission not found")
    if mission.get("status") != missions.STATUS_COMPLETED:
        raise HTTPException(
            status_code=409, detail="Complete the mission before generating a report"
        )
    import reports

    try:
        data = reports.get_or_create(mission)
    except Exception as exc:
        raise HTTPException(
            status_code=503, detail=f"Report storage failed: {exc}"
        ) from exc
    # The name is typed by the operator, so it cannot be trusted inside a header.
    filename = re.sub(r"[^A-Za-z0-9._-]", "-", mission.get("name") or "mission")
    filename = filename.strip("-") or "mission"
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.delete("/missions/{mission_id}")
def delete_mission(mission_id: str):
    """Delete a mission and its records (samples + AI session).

    An active mission must be completed first: deleting it would pull the
    ground out from under the recorder mid-run.
    """
    mission = missions.get(mission_id)
    if not mission:
        raise HTTPException(status_code=404, detail="Mission not found")
    if mission.get("status") == missions.STATUS_ACTIVE:
        raise HTTPException(
            status_code=409, detail="Complete the mission before deleting it"
        )
    missions.delete(mission_id)
    return {"deleted": True}
