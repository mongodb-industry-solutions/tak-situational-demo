"""Mission recorder — captures PLI history while a mission is active.

`track` holds one document per device and is overwritten in place, so the
movement history a replay needs does not exist anywhere. This worker closes
that gap by tailing the `track` **change stream** and appending every update to
`mission_track_sample`.

Change streams are already a hard requirement of the stack: the Ditto MongoDB
Connector consumes them (with pre/post images) to keep Ditto and MongoDB
causally consistent. The recorder rides the same mechanism, which means it adds
no new infrastructure and no load on the devices — see
infra/k8s/mongodb/40-postinit-job.yaml and infra/k8s/ditto/30-mongo-connector.yaml.

Lifecycle: one daemon thread, started from the FastAPI lifespan. It idles while
no mission is active and attaches to the change stream when one starts. It is
best-effort by design — if it misses an event (a backend restart, a dropped
stream) the mission simply has a gap in that device's track; nothing else is
affected, and the live `track` state is always correct.
"""

import logging
import threading
import time

from db import missions
from db.mdb import db as _db

log = logging.getLogger("mission-recorder")

_IDLE_POLL_S = 2.0
# try_next() blocks up to this long, which also bounds how quickly the recorder
# notices the mission has been completed.
_MAX_AWAIT_MS = 1000
_RETRY_S = 5.0


def _now_ms() -> int:
    return int(time.time() * 1000)


def _sample(doc: dict) -> dict | None:
    """Turn a `track` document into a sample row, or None if it has no position."""
    uid = doc.get("_id")
    if uid is None or doc.get("j") is None or doc.get("l") is None:
        return None
    return {
        "uid": str(uid),
        "d": doc.get("d"),
        "e": doc.get("e") or doc.get("c"),
        # Prefer the device's own timestamp so samples share a clock basis with
        # the chat/marker events that replay alongside them.
        "b": doc.get("b") or _now_ms(),
        "j": doc.get("j"),
        "l": doc.get("l"),
        "w": doc.get("w"),
        "o": doc.get("o"),
        "r1": doc.get("r1"),
        "r2": doc.get("r2"),
        "i": doc.get("i"),
        "h": doc.get("h"),
    }


def _is_active(mission_id: str) -> bool:
    doc = _db.get_collection(missions.MISSION).find_one(
        {"_id": mission_id}, {"status": 1}
    )
    return bool(doc) and doc.get("status") == missions.STATUS_ACTIVE


def _record(mission_id: str, stop: threading.Event) -> None:
    """Tail `track` and append samples until the mission stops being active."""
    track = _db.get_collection("track")
    samples = _db.get_collection(missions.SAMPLE)
    # Skip consecutive samples that carry the identical position and timestamp —
    # the connector can re-apply a document without anything having moved.
    last: dict[str, tuple] = {}

    def write(doc: dict) -> None:
        row = _sample(doc)
        if not row:
            return
        key = (row["j"], row["l"], row["b"])
        if last.get(row["uid"]) == key:
            return
        last[row["uid"]] = key
        row["missionId"] = mission_id
        samples.insert_one(row)

    # Seed the starting picture, so a replay opens with every device already in
    # place rather than flying in from nowhere on its first update.
    for doc in track.find({"_r": False}):
        write(doc)

    log.info("recording mission %s", mission_id)
    with track.watch(
        full_document="updateLookup", max_await_time_ms=_MAX_AWAIT_MS
    ) as stream:
        while not stop.is_set():
            if not _is_active(mission_id):
                log.info("mission %s closed — recorder stopping", mission_id)
                return
            change = stream.try_next()
            if not change:
                continue
            doc = change.get("fullDocument")
            if doc and not doc.get("_r"):
                write(doc)


def _run(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            mission = missions.active()
        except Exception:  # DB may not be reachable yet
            log.warning(
                "mission recorder: database unavailable, retrying", exc_info=True
            )
            stop.wait(_RETRY_S)
            continue

        if not mission:
            stop.wait(_IDLE_POLL_S)
            continue

        try:
            _record(mission["_id"], stop)
        except Exception:  # never let the worker die
            log.warning("mission recorder: stream error, retrying", exc_info=True)
            stop.wait(_RETRY_S)


def start() -> threading.Event:
    """Start the recorder thread and return the event that stops it."""
    stop = threading.Event()
    thread = threading.Thread(
        target=_run, args=(stop,), name="mission-recorder", daemon=True
    )
    thread.start()
    log.info("mission recorder started")
    return stop
