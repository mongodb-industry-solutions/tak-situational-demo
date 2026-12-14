"""Mission data access — the command-side recording/replay model.

A *mission* is a named, time-bounded operation that the command dashboard runs.
It is a MongoDB-only concept: ATAK devices have no idea a mission exists, so
nothing here is synced to Ditto (see infra/k8s/mongodb/40-postinit-job.yaml).

Two collections:

  mission              — the definition (name/description/goal/status/…).
  mission_track_sample — recorded PLI history. `track` holds only the *latest*
                         position per device and is overwritten in place, so
                         without this a mission's movement could never be
                         replayed. The recorder (backend/recorder.py) appends
                         one sample per track change while a mission is active.

Everything else a mission "contains" (chat, markers, alerts, photos, AI turns)
is *derived* rather than copied: those documents are append-only and carry a
`b` epoch-millis timestamp, so a mission's slice is just a time window over the
live collections. Copying them would duplicate the edge data and, worse, make a
mission delete look like a real delete to the mesh.
"""

import logging
import os
import secrets
import time
import uuid
from datetime import UTC, datetime

from pymongo.errors import DuplicateKeyError

from db.mdb import db as _db

MISSION = "mission"
SAMPLE = "mission_track_sample"

STATUS_ACTIVE = "active"
STATUS_COMPLETED = "completed"
# Inserted but not yet visible. The recorder attaches to an active mission, so a
# new one stays pending until its reset has run.
STATUS_PENDING = "pending"


class MissionAlreadyActive(Exception):
    """A mission was started while another was still active.

    Raised when the partial unique index on `mission.active_slot` rejects the
    insert, which is the case the check-then-insert in the router cannot see.
    """


# How the mission's actors are driven. Chosen once, at start, and never changed:
# the devices are already paired by the time it matters. `simulated` renders the
# split view with the emulated device screens; `real` keeps the plain dashboard.
MODE_SIMULATED = "simulated"
MODE_REAL = "real"
MODES = (MODE_SIMULATED, MODE_REAL)

# A demo mission must end even if nobody marks it complete — an active mission
# blocks every other one from starting. Two limits, both enforced server-side so
# a closed browser still ends it:
#
#   idle — no operator present. Device reports do not count; a unit moving on
#          its own must not keep a forgotten mission alive.
#   cap  — absolute, however active the operator is.
#
# Both are overridable for a longer demo without a code change.
IDLE_TIMEOUT_MS = int(os.environ.get("MISSION_IDLE_TIMEOUT_MS", str(5 * 60 * 1000)))
MAX_DURATION_MS = int(os.environ.get("MISSION_MAX_DURATION_MS", str(20 * 60 * 1000)))

_COMMAND_UID = "COMMAND-VEHICLE"

# One operator at a time: while a mission runs, only the browser that started
# it may use the app. Off unless set, so a development run can be opened from
# several machines at once.
SINGLE_SESSION = os.environ.get("SINGLE_SESSION", "").strip().lower() in (
    "1",
    "true",
    "yes",
    "on",
)

# Letters and digits that are hard to misread when a code is typed by hand.
_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_CODE_LENGTH = 8

# The synced collections a mission's events live in.
EVENT_COLLECTIONS = ("chat", "mapitem", "alert", "file")

# Writer identity stamped on a document retired by a mission reset. It tells a
# retired document, which is still part of its mission's record, apart from one
# an operator deleted. Must be non-empty: the ATAK plugin rejects an empty key.
ARCHIVE_PEER_KEY = "COMMAND-ARCHIVE"

# A device setup that has been "running" this long was orphaned by a restart
# and may be taken over.
DEVICE_PREP_STALE_MS = 6 * 60 * 1000

# Actors are identified by the track document's `_id` — the CoT UID, which is
# always present and unique per device. `d` (device UID) is carried alongside
# for reference but is not guaranteed to be set on every PLI.
_ACTOR_ID = "_id"


def _now_ms() -> int:
    return int(time.time() * 1000)


def _iso(ms: int | None) -> str | None:
    if not ms:
        return None
    return datetime.fromtimestamp(ms / 1000, tz=UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _serialise(doc: dict) -> dict:
    """Return a JSON-safe copy: string id plus ISO renderings of the ms times."""
    doc = dict(doc)
    doc["_id"] = str(doc["_id"])
    # Whoever holds these can use the mission, so they are handed out only by
    # the endpoints that have checked the caller. See routers/missions.py.
    for key in ("sessions", "resume_code", "owner_session"):
        doc.pop(key, None)
    for key in ("created_at_ms", "started_at_ms", "completed_at_ms"):
        if key in doc:
            doc[key.replace("_ms", "_at")] = _iso(doc.get(key))
    return doc


# ── Reads ──────────────────────────────────────────────────────────────────
def ensure_indexes() -> None:
    """The index that enforces one mission at a time.

    Created here, not only by the postinit job, because a database that predates
    it would otherwise enforce nothing. Idempotent.
    """
    _db.get_collection(MISSION).create_index(
        "active_slot",
        unique=True,
        partialFilterExpression={"active_slot": True},
        # Unnamed, so MongoDB calls it active_slot_1 — the same name the postinit
        # job's index gets. Naming it here would clash with that one and stop the
        # API from starting.
    )


def recover_pending() -> int:
    """Drop reservations left behind by a backend that died mid-start.

    A mission is inserted as pending and only then reset. If the process is gone
    before that finishes, the row holds the single slot while active() ignores
    it, so the UI shows nothing running and every later start is rejected.
    """
    result = _db.get_collection(MISSION).delete_many({"status": STATUS_PENDING})
    return result.deleted_count


def active() -> dict | None:
    """The single in-progress mission, or None.

    There is at most one: the wizard only offers "start new" when nothing is
    active, and the recorder watches exactly this document.
    """
    return _db.get_collection(MISSION).find_one({"status": STATUS_ACTIVE})


def locked_for(mission: dict | None, session: str | None) -> bool:
    """Whether this mission is closed to this browser.

    Open to the browser that started it and to any that joined with its resume
    code. A mission started without a session id belongs to nobody and locks
    nobody.
    """
    if not SINGLE_SESSION or not mission:
        return False
    sessions = mission.get("sessions") or []
    return bool(sessions) and session not in sessions


def resume_code(mission: dict) -> str | None:
    """The code that lets another browser into this mission, where that applies."""
    return mission.get("resume_code") if SINGLE_SESSION else None


def join(code: str, session: str) -> dict | None:
    """Let a browser into the active mission if it has the mission's resume code.

    Returns the mission, or None when the code does not match one that is running.
    """
    wanted = "".join(ch for ch in (code or "").upper() if ch.isalnum())
    if len(wanted) != _CODE_LENGTH or not session:
        return None
    from pymongo import ReturnDocument

    return _db.get_collection(MISSION).find_one_and_update(
        {"status": STATUS_ACTIVE, "resume_code": wanted},
        {"$addToSet": {"sessions": session}},
        return_document=ReturnDocument.AFTER,
    )


def get(mission_id: str) -> dict | None:
    return _db.get_collection(MISSION).find_one({"_id": mission_id})


def list_missions(
    status: str | None = None, favorite: bool | None = None
) -> list[dict]:
    """Missions, newest first, without their (potentially large) sample sets."""
    query: dict = {}
    if status:
        query["status"] = status
    if favorite is not None:
        query["favorite"] = favorite
    docs = list(_db.get_collection(MISSION).find(query, sort=[("started_at_ms", -1)]))
    return [_serialise(d) for d in docs]


def actors(mission_id: str) -> list[dict]:
    """Devices that checked in during a mission, derived from its samples.

    Grouping on read (rather than maintaining an array on the mission document)
    keeps the recorder's hot path a single insert and avoids update races when
    several devices report at once.
    """
    pipeline = [
        {"$match": {"missionId": mission_id}},
        {
            "$group": {
                "_id": "$uid",
                "callsign": {"$last": "$e"},
                "device_uid": {"$last": "$d"},
                "cot_type": {"$last": "$w"},
                "first_seen_ms": {"$min": "$b"},
                "last_seen_ms": {"$max": "$b"},
                "samples": {"$sum": 1},
            }
        },
        {"$sort": {"first_seen_ms": 1}},
    ]
    return [
        {
            "uid": a["_id"],
            "callsign": a.get("callsign") or "UNKNOWN",
            "device_uid": a.get("device_uid"),
            "cot_type": a.get("cot_type"),
            "first_seen_ms": a.get("first_seen_ms"),
            "first_seen_at": _iso(a.get("first_seen_ms")),
            "last_seen_ms": a.get("last_seen_ms"),
            "last_seen_at": _iso(a.get("last_seen_ms")),
            "samples": a.get("samples", 0),
        }
        for a in _db.get_collection(SAMPLE).aggregate(pipeline)
    ]


def actor_uids(mission_id: str) -> list[str]:
    """Just the actor ids — cheap enough to call on every scoped read.

    `distinct` is served from the {missionId, b} index, whereas actors() has to
    group every sample. The read endpoints poll every 2 s and only need the ids,
    so they get this instead of the full aggregation.
    """
    return [
        u
        for u in _db.get_collection(SAMPLE).distinct("uid", {"missionId": mission_id})
        if u
    ]


def window(mission_id: str) -> tuple[int, int | None] | None:
    """(start_ms, end_ms) for a mission; end is None while it is still active.

    None when no such mission exists. Callers must not read that as "everything":
    an unknown id used to become `b >= 0` and return the whole live history.
    """
    doc = get(mission_id)
    if not doc:
        return None
    return (doc.get("started_at_ms") or 0, doc.get("completed_at_ms"))


def scoped(base: dict, mission_id: str) -> dict:
    """Constrain an already-`_r`-filtered query to a mission's time window.

    Used by the live read endpoints so the dashboard shows only what happened
    during the mission the operator is looking at. An id that matches no mission
    matches no documents.
    """
    found = window(mission_id)
    if not found:
        return {**base, "_id": {"$exists": False}}
    start, end = found
    b: dict = {"$gte": start}
    if end:
        b["$lte"] = end
    return {**base, "b": b}


def recorded(query: dict | None = None) -> dict:
    """Constrain a query to documents that belong in a mission's record.

    That is everything still live, plus what a later mission reset retired.
    Only documents an operator deleted are left out.
    """
    return {
        **(query or {}),
        "$nor": [{"_r": True, "a": {"$ne": ARCHIVE_PEER_KEY}}],
    }


def as_recorded(doc: dict) -> dict:
    """Present a retired document as it stood during its mission: live."""
    if doc.get("_r") is True and doc.get("a") == ARCHIVE_PEER_KEY:
        doc["_r"] = False
    return doc


def samples(mission_id: str) -> list[dict]:
    """Every recorded position for a mission, ordered by time — the replay feed."""
    docs = _db.get_collection(SAMPLE).find({"missionId": mission_id}, sort=[("b", 1)])
    return [
        {
            "uid": d.get("uid"),
            "callsign": d.get("e"),
            "device_uid": d.get("d"),
            "b": d.get("b"),
            "j": d.get("j"),
            "l": d.get("l"),
            "w": d.get("w"),
            "o": d.get("o"),
            "r1": d.get("r1"),
            "r2": d.get("r2"),
            "i": d.get("i"),
            "h": d.get("h"),
        }
        for d in docs
    ]


# ── Writes ─────────────────────────────────────────────────────────────────
def reset_tracks() -> int:
    """Drop every device's last known position, so a new mission starts empty.

    `track` holds only the latest position per device and is overwritten in place
    on every report, so a device that went quiet keeps its final fix forever. The
    recorder seeds a mission from whatever is in `track`, which would otherwise
    carry the previous mission's devices into the new one. Clearing it means a
    device reappears only when it checks in again. This is dashboard state, not a
    synced delete — the next position report recreates the document.
    """
    result = _db.get_collection("track").delete_many({})
    return result.deleted_count


def archive_events() -> int:
    """Retire every live chat message, marker, alert and file.

    A simulated mission starts with empty devices, and a device shows whatever
    the mesh still holds. Each document is replaced by a tombstone, which the
    connector carries to the devices. `b` is kept, so the document stays inside
    the window of the mission it happened in and `recorded()` still finds it.
    """
    from pymongo import DeleteOne, InsertOne

    total = 0
    for name in EVENT_COLLECTIONS:
        collection = _db.get_collection(name)
        ops: list = []
        for doc in collection.find({"_r": False}):
            tombstone = dict(doc)
            tombstone["_r"] = True
            tombstone["a"] = ARCHIVE_PEER_KEY
            tombstone["_c"] = (doc.get("_c") or 0) + 1
            # Replaced, not updated: the connector does not send an in-place
            # change to a device-authored document back to the mesh.
            ops += [DeleteOne({"_id": doc["_id"]}), InsertOne(tombstone)]
        if ops:
            collection.bulk_write(ops, ordered=True)
            total += len(ops) // 2
    return total


def claim_device_prep(mission_id: str, label: str) -> bool:
    """Take ownership of setting a device up for this mission.

    True for exactly one caller, so two polls — or two replicas — cannot both
    reset the same device.
    """
    now = _now_ms()
    key = f"device_prep.{label}"
    result = _db.get_collection(MISSION).update_one(
        {
            "_id": mission_id,
            "status": STATUS_ACTIVE,
            "$or": [
                {key: {"$exists": False}},
                {
                    f"{key}.state": "running",
                    f"{key}.at_ms": {"$lt": now - DEVICE_PREP_STALE_MS},
                },
            ],
        },
        {"$set": {key: {"state": "running", "at_ms": now}}},
    )
    return result.modified_count == 1


def finish_device_prep(
    mission_id: str, label: str, ok: bool, synced_first: bool | None = None
) -> None:
    """Record how a device's setup ended. `synced_first` says whether it had to
    take in the previous mission's archive before being cleared."""
    _db.get_collection(MISSION).update_one(
        {"_id": mission_id},
        {
            "$set": {
                f"device_prep.{label}": {
                    "state": "ready" if ok else "failed",
                    "at_ms": _now_ms(),
                    "synced_first": synced_first,
                }
            }
        },
    )


def device_ready(mission: dict, label: str) -> bool:
    """Whether a device's setup for this mission has finished, either way."""
    state = ((mission.get("device_prep") or {}).get(label) or {}).get("state")
    return state in ("ready", "failed")


def create(
    name: str,
    description: str,
    goal: str,
    mode: str = MODE_REAL,
    owner_session: str | None = None,
    device_starts: dict | None = None,
) -> dict:
    """Start a new mission. Raises MissionAlreadyActive if one is running."""
    # The partial unique index on `active_slot` is what actually enforces one
    # mission at a time, so the reset waits until the insert has won it. Doing it
    # first let a request that was about to lose the race wipe the winner's data.
    now = _now_ms()
    doc = {
        "_id": str(uuid.uuid4()),
        "name": name,
        "description": description,
        "goal": goal,
        # Fixed for the life of the mission. See MODE_SIMULATED / MODE_REAL.
        "mode": mode if mode in MODES else MODE_REAL,
        # Pending until the reset below has run. The recorder only attaches to an
        # active mission, so inserting as active first let it seed the previous
        # mission's positions into this one's samples before they were cleared.
        "status": STATUS_PENDING,
        "favorite": False,
        "created_by": _COMMAND_UID,
        # Who may use the mission where one operator at a time is enforced: the
        # browser that started it, plus any that join with the resume code.
        "sessions": [owner_session] if owner_session else [],
        "resume_code": "".join(
            secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_LENGTH)
        ),
        "created_at_ms": now,
        "started_at_ms": now,
        "completed_at_ms": None,
        # The idle clock starts at creation. The open dashboard resets it with a
        # heartbeat; device traffic never does.
        "last_seen_ms": now,
        "idle_timeout_ms": IDLE_TIMEOUT_MS,
        "max_duration_ms": MAX_DURATION_MS,
        # One AI conversation per mission, so LEAFY-AI's answers stay with the
        # operation they were given for — and are replayed with it.
        "ai_session_id": f"mission-{uuid.uuid4()}",
        # Set below, once archive_events() has run and can say whether a device
        # must sync the previous mission's archive before being cleared.
        "resync_devices": False,
        # Where each simulated device starts, by label. The device setup puts it
        # there before ATAK opens.
        "device_starts": device_starts if mode == MODE_SIMULATED else None,
    }
    # Present only while the mission occupies the single slot, so the partial
    # unique index on it rejects a second start whether this one is still pending
    # or already active. The index on `status` alone cannot, since pending and
    # active are different values.
    doc["active_slot"] = True
    try:
        _db.get_collection(MISSION).insert_one(doc)
    except DuplicateKeyError:
        raise MissionAlreadyActive from None
    try:
        reset_tracks()
        # Normally nothing: the previous mission archived its own events when it
        # ended. Anything found here was retired while the devices were off.
        if mode == MODE_SIMULATED and archive_events():
            doc["resync_devices"] = True
    except Exception:
        # The reservation is already in. Left there, it holds the single slot
        # forever: active() ignores a pending mission, so the UI shows nothing
        # running while every later start is rejected.
        _db.get_collection(MISSION).delete_one({"_id": doc["_id"]})
        raise
    # One update, so the recorder never sees the mission before its reset, and
    # never sees it active with resync_devices still false.
    _db.get_collection(MISSION).update_one(
        {"_id": doc["_id"]},
        {"$set": {"status": STATUS_ACTIVE, "resync_devices": doc["resync_devices"]}},
    )
    doc["status"] = STATUS_ACTIVE
    return doc


def touch(mission_id: str) -> bool:
    """Record that an operator is present, resetting the idle clock.

    Only meaningful while the mission is active — a heartbeat must not reopen a
    completed one.
    """
    result = _db.get_collection(MISSION).update_one(
        {"_id": mission_id, "status": STATUS_ACTIVE},
        {"$set": {"last_seen_ms": _now_ms()}},
    )
    return result.matched_count == 1


def enforce_limits() -> str | None:
    """Complete the active mission if it has been forgotten or run too long.

    Returns the reason ("idle" or "cap") when it closed one, else None. Called on
    a schedule rather than on each request, so it fires even with no traffic.
    """
    mission = active()
    if not mission:
        return None
    now = _now_ms()
    started = mission.get("started_at_ms") or now
    last_seen = mission.get("last_seen_ms") or started
    idle_limit = mission.get("idle_timeout_ms") or IDLE_TIMEOUT_MS
    cap = mission.get("max_duration_ms") or MAX_DURATION_MS

    reason = None
    if now - started >= cap:
        reason = "cap"
    elif now - last_seen >= idle_limit:
        reason = "idle"
    if not reason:
        return None
    complete(mission["_id"])
    return reason


def complete(mission_id: str) -> bool:
    """Close a mission. Returns False when it does not exist or is already closed."""
    current = get(mission_id)
    changes: dict = {
        "status": STATUS_COMPLETED,
        "completed_at_ms": _now_ms(),
        # Frees the single slot. Left set, no later mission could start.
        "active_slot": None,
    }
    if current and current.get("mode") == MODE_SIMULATED:
        # Recorded, not held in memory, so a restart cannot leave them running.
        changes["power_off_pending"] = True
    mission = _db.get_collection(MISSION).find_one_and_update(
        {"_id": mission_id, "status": STATUS_ACTIVE}, {"$set": changes}
    )
    if not mission:
        return False
    # Retired now, while the devices are still up to receive it. A device that
    # is off when this happens would show these again on its next start.
    if mission.get("mode") == MODE_SIMULATED and not _retire(mission_id):
        # Recorded, not logged and forgotten: the power-off sweep retries it, so
        # a transient failure cannot leave the events on the mesh.
        _db.get_collection(MISSION).update_one(
            {"_id": mission_id}, {"$set": {"archive_pending": True}}
        )
    return True


def _retire(mission_id: str) -> bool:
    """Retire the live events, logging rather than raising on failure."""
    try:
        archive_events()
        return True
    except Exception:
        logging.getLogger("missions").warning(
            "could not archive events for %s", mission_id, exc_info=True
        )
        return False


def clear_archive_pending() -> None:
    """A pending archive has been retried and succeeded."""
    _db.get_collection(MISSION).update_many(
        {"archive_pending": True}, {"$set": {"archive_pending": False}}
    )


def archive_pending() -> bool:
    """Whether a completed simulated mission never finished retiring its events."""
    return (
        _db.get_collection(MISSION).find_one({"archive_pending": True}, {"_id": 1})
        is not None
    )


def power_off_due(grace_ms: int) -> int | None:
    """When the mission whose devices are due to be powered off ended, if any.

    Not until `grace_ms` after the mission ended, so the devices first receive
    its archive.
    """
    doc = _db.get_collection(MISSION).find_one(
        {
            "power_off_pending": True,
            "completed_at_ms": {"$lte": _now_ms() - grace_ms},
        },
        {"completed_at_ms": 1},
        sort=[("completed_at_ms", -1)],
    )
    return doc["completed_at_ms"] if doc else None


def last_archived() -> int | None:
    """When the most recent simulated mission ended. A device must have seen an
    archive at least that recent to start the next mission clean.

    A time rather than a mission id, so deleting a mission does not make every
    device look as if it had missed something.
    """
    doc = _db.get_collection(MISSION).find_one(
        {"status": STATUS_COMPLETED, "mode": MODE_SIMULATED},
        {"completed_at_ms": 1},
        sort=[("completed_at_ms", -1)],
    )
    return doc["completed_at_ms"] if doc else None


def clear_power_off() -> None:
    _db.get_collection(MISSION).update_many(
        {"power_off_pending": True}, {"$unset": {"power_off_pending": ""}}
    )


def set_favorite(mission_id: str, favorite: bool) -> bool:
    result = _db.get_collection(MISSION).update_one(
        {"_id": mission_id}, {"$set": {"favorite": bool(favorite)}}
    )
    return result.matched_count == 1


def delete(mission_id: str) -> bool:
    """Delete a mission and everything it owns.

    Deliberately scoped to mission-owned data: the definition, its recorded
    samples, and its AI conversation. The synced collections (chat, mapitem,
    alert, file) are NOT touched — they are shared edge data that predates the
    mission, and removing them here would tombstone them out to every device
    through the connector.
    """
    doc = get(mission_id)
    if not doc:
        return False
    # The report lives in object storage, not here. Best-effort: a missing store
    # must not block deleting the mission itself.
    try:
        import reports

        reports.delete(doc)
    except Exception:
        logging.getLogger("missions").warning(
            "could not delete report for %s", mission_id, exc_info=True
        )
    _db.get_collection(SAMPLE).delete_many({"missionId": mission_id})
    if doc.get("ai_session_id"):
        _db.get_collection("ai_sessions").delete_one({"_id": doc["ai_session_id"]})
    _db.get_collection(MISSION).delete_one({"_id": mission_id})
    return True
