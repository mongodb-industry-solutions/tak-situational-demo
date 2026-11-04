from fastapi import APIRouter

from db import missions
from db.mdb import db as _db

router = APIRouter()


def _serialise(doc):
    doc["_id"] = str(doc["_id"])
    return doc


@router.get("/alerts")
async def get_alerts(limit: int = 50, mission_id: str | None = None):
    """Return the most recent non-deleted alerts from Atlas, newest first.

    With `mission_id`, only alerts raised inside that mission's window.
    """
    query: dict = {"_r": False, "w": {"$ne": "b-a-o-can"}}
    if mission_id:
        query = missions.scoped(query, mission_id)
    collection = _db.get_collection("alert")
    docs = list(collection.find(query, sort=[("b", -1)], limit=limit))
    return [_serialise(d) for d in docs]
