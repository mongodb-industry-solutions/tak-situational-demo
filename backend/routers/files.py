import asyncio
import base64
import os
import time

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from db import missions
from db.mdb import db as _db

router = APIRouter()

_COMMAND_UID = "COMMAND-VEHICLE"
_COMMAND_PEER_KEY = "COMMAND-VEHICLE"


def _serialise(doc):
    doc["_id"] = str(doc["_id"])
    return doc


@router.get("/files")
def get_files(mission_id: str | None = None):
    """Return image file metadata. Coordinates are included only when the
    associated mapitem is still active (not tombstoned).

    With `mission_id`, only photos attached inside that mission's window.
    """
    collection = _db.get_collection("file")
    match: dict = {"_r": False, "mime": {"$regex": "^image/"}}
    if mission_id:
        match = missions.scoped(match, mission_id)
    pipeline = [
        {"$match": match},
        {
            "$lookup": {
                "from": "mapitem",
                "let": {"item_id": "$itemId"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {
                                "$and": [
                                    {"$eq": ["$_id", "$$item_id"]},
                                    {"$eq": ["$_r", False]},
                                ]
                            }
                        }
                    }
                ],
                "as": "location",
            }
        },
        {
            "$project": {
                "_id": 1,
                "c": 1,
                "e": 1,
                "b": 1,
                "mime": 1,
                "sz": 1,
                "itemId": 1,
                "j": {"$arrayElemAt": ["$location.j", 0]},
                "l": {"$arrayElemAt": ["$location.l", 0]},
            }
        },
        {"$sort": {"b": -1}},
    ]
    docs = list(collection.aggregate(pipeline))
    return [_serialise(d) for d in docs]


def _ditto_api_base() -> str:
    """Return the Big Peer HTTP API base URL, without a trailing slash.

    DITTO_URL_EP accepts two forms so the same code serves both deployments:

      • bare host — `abc123.cloud.ditto.live` (Ditto Cloud, the internal
        deployment). Assumed to be HTTPS, with no app-id path segment.
      • full URL  — `http://ditto-tak-api.ditto.svc.cluster.local:8080/<appId>`
        (self-hosted Big Peer). The self-hosted HTTP API is app-scoped, so the
        App ID is part of the path, and in-cluster traffic is plain HTTP.

    Anything containing "://" is treated as a full URL and passed through
    untouched; otherwise the legacy `https://<host>` behaviour applies.
    """
    ep = os.getenv("DITTO_URL_EP", "").strip().rstrip("/")
    if not ep:
        return ""
    return ep if "://" in ep else f"https://{ep}"


@router.get("/files/{file_id}/thumb")
async def get_thumbnail(file_id: str):
    """Proxy the Ditto attachment thumbnail through to the frontend."""
    ditto_url = _ditto_api_base()
    ditto_token = os.getenv("DITTO_API_KEY", "")
    if not ditto_url:
        raise HTTPException(status_code=503, detail="DITTO_URL_EP not configured")
    if not ditto_token or ditto_token == "unset":
        raise HTTPException(status_code=503, detail="DITTO_API_KEY not configured")

    collection = _db.get_collection("file")
    # Includes a photo retired by a mission reset, so a replay can still show it.
    doc = await asyncio.to_thread(
        collection.find_one,
        missions.recorded({"_id": file_id}),
        {"thumb": 1, "mime": 1},
    )
    if not doc or not doc.get("thumb"):
        raise HTTPException(status_code=404, detail="Thumbnail not found")

    thumb_id = doc["thumb"].get("_id")
    if not isinstance(thumb_id, bytes):
        raise HTTPException(status_code=404, detail="No thumbnail binary")

    # Ditto attachment IDs are URL-safe base64 without padding
    attachment_id = base64.urlsafe_b64encode(thumb_id).decode().rstrip("=")

    import httpx  # lazy — only needed for thumbnail proxy

    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            f"{ditto_url}/api/v4/attachments/{attachment_id}",
            headers={"Authorization": f"Bearer {ditto_token}"},
        )

    if resp.status_code != 200:
        raise HTTPException(
            status_code=502, detail=f"Ditto returned {resp.status_code}"
        )

    return Response(content=resp.content, media_type=doc.get("mime", "image/jpeg"))


@router.delete("/files/{file_id}", status_code=200)
def delete_file(file_id: str):
    """Tombstone the file and its associated mapitem so deletion propagates to ATAK."""
    if not missions.active():
        raise HTTPException(
            status_code=409,
            detail="No active mission — a completed mission is read-only.",
        )
    file_col = _db.get_collection("file")
    doc = file_col.find_one({"_id": file_id, "_r": False})
    if not doc:
        raise HTTPException(status_code=404, detail="File not found")

    now_ms = int(time.time() * 1000)
    tombstone = dict(doc)
    tombstone["_r"] = True
    tombstone["a"] = _COMMAND_PEER_KEY
    tombstone["d"] = _COMMAND_UID
    tombstone["b"] = now_ms
    tombstone["_c"] = tombstone.get("_c", 0) + 1
    file_col.delete_one({"_id": file_id})
    file_col.insert_one(tombstone)

    if doc.get("itemId"):
        mapitem_col = _db.get_collection("mapitem")
        mapitem = mapitem_col.find_one({"_id": doc["itemId"], "_r": False})
        if mapitem:
            tombstone_item = dict(mapitem)
            tombstone_item["_r"] = True
            tombstone_item["a"] = _COMMAND_PEER_KEY
            tombstone_item["d"] = _COMMAND_UID
            tombstone_item["b"] = now_ms
            tombstone_item["n"] = now_ms
            tombstone_item["_c"] = tombstone_item.get("_c", 0) + 1
            mapitem_col.delete_one({"_id": doc["itemId"]})
            mapitem_col.insert_one(tombstone_item)

    return {"deleted": True}
