from fastapi import APIRouter

from db import missions
from db.mdb import db as _db

router = APIRouter()


def _serialise(doc):
    doc["_id"] = str(doc["_id"])
    return doc


@router.get("/tracks")
async def get_tracks(mission_id: str | None = None):
    """Return non-deleted track (PLI) documents.

    Scoped to a mission, only the devices that have checked in during it (its
    actors) come back. `track` is current state rather than history — the
    recorded positions a replay needs live in mission_track_sample and are
    served by GET /api/missions/{id}/timeline.
    """
    query: dict = {"_r": False}
    if mission_id:
        query["_id"] = {"$in": missions.actor_uids(mission_id)}
    docs = _db.find("track", query)
    return [_serialise(d) for d in docs]
