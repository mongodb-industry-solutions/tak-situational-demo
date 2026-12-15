import json
import os
import time
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from db import missions
from db.mdb import db as _db

router = APIRouter()

# ── Provider selection ─────────────────────────────────────────────────────
# Two backends, same agent and same tools:
#
#   ollama    — a model running in-cluster (the local, self-hosted stack).
#               No API key, no external account. Default when OLLAMA_BASE_URL
#               is set.
#   anthropic — MongoDB's internal LLM gateway (the Kanopy deployment), via
#               LLM_BASE_URL + LLM_API_KEY. Default when LLM_API_KEY is set.
#
# Set LLM_PROVIDER explicitly to override the auto-detection. When neither is
# configured the panel reports itself disabled instead of erroring, and the
# frontend hides it — the rest of the dashboard is unaffected.
_OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "").strip().rstrip("/")
_LLM_API_KEY = os.environ.get("LLM_API_KEY", "").strip()
_LLM_BASE_URL = os.environ.get("LLM_BASE_URL", "").strip()
_TIMEOUT = float(os.environ.get("LLM_TIMEOUT_SECONDS", "300"))


def _provider() -> str:
    explicit = os.environ.get("LLM_PROVIDER", "").strip().lower()
    if explicit:
        return explicit
    if _OLLAMA_BASE_URL:
        return "ollama"
    if _LLM_API_KEY:
        return "anthropic"
    return "none"


def _default_model(provider: str) -> str:
    if provider == "ollama":
        return "qwen2.5:7b"
    return "claude-opus-4-7"


_PROVIDER = _provider()
_MODEL = os.environ.get("LLM_MODEL", "").strip() or _default_model(_PROVIDER)

_SYSTEM = (
    "You are LEAFY-AI — the AI tactical operations officer embedded in the MongoDB command vehicle dashboard.\n\n"
    "You have real-time access to live field data syncing through a Ditto peer-to-peer mesh to MongoDB. "
    "Always call the appropriate data tools before answering — your responses must be grounded in live data.\n\n"
    "Be terse and precise. Use military brevity. Answer in 2–4 sentences max unless a full list is needed.\n"
    "Plain text only — no markdown. No asterisks, no bold, no bullet points with *, no headers.\n"
    "When asked for a SITREP: report all active (non-stale) nodes with their positions, then any recent alerts or chat.\n"
    "When asked about proximity or distance: use the lat/lon coordinates from get_nodes to estimate distances.\n"
    "When asked to find, show, or go to a moment — the first alert, the last message, when a marker was placed — call find_moment and let its result stand. Never invent a timestamp."
)

# Canonical tool definitions, in Anthropic's shape. _openai_tools() converts
# them for Ollama, so there is only ever one source of truth.
_TOOLS: list[dict] = [
    {
        "name": "get_nodes",
        "description": (
            "Fetch all field unit positions (PLI tracks) from MongoDB. "
            "Returns each unit's callsign, GPS coordinates, CoT type, staleness, and last update time. "
            "Call this for questions about unit positions, distances, SITREP, or active units."
        ),
        "input_schema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "get_recent_chat",
        "description": (
            "Fetch the most recent ATAK chat messages from field operators. "
            "Returns sender callsign, message text, and timestamp. "
            "Call this for questions about recent communications, orders, or field reports."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "description": "Max messages to return (default 20)",
                }
            },
            "required": [],
        },
    },
    {
        "name": "get_map_markers",
        "description": (
            "Fetch all active map markers and annotations placed by field operators. "
            "Returns title, GPS coordinates, and CoT type. "
            "Call this for questions about objectives, POIs, or marked locations on the map."
        ),
        "input_schema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "get_alerts",
        "description": (
            "Fetch recent alert events raised by field units. "
            "Returns callsign, alert type, and timestamp. "
            "Call this for questions about incidents, 911 alerts, or emergency events."
        ),
        "input_schema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "find_moment",
        "description": (
            "Find a specific moment in the mission so the replay can jump to it. "
            "Returns the timestamp in milliseconds. Call this whenever the operator "
            "asks to go to, find, or show when something happened — the first alert, "
            "the last chat message, a marker being placed. Do not guess a time."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "kind": {
                    "type": "string",
                    "enum": ["alert", "chat", "marker", "photo"],
                    "description": "What kind of event to look for.",
                },
                "which": {
                    "type": "string",
                    "enum": ["first", "last"],
                    "description": "The earliest or the latest match. Defaults to first.",
                },
                "callsign": {
                    "type": "string",
                    "description": "Limit to one unit. Omit to search every unit.",
                },
                "match": {
                    "type": "string",
                    "description": "Optional text that must appear in the event.",
                },
            },
            "required": ["kind"],
        },
    },
]

# find_moment's `kind` onto the collection that holds those events, and the field
# a text match applies to.
_MOMENT_COLLECTIONS = {
    "alert": ("alert", "w"),
    "chat": ("chat", "msg"),
    "marker": ("mapitem", "c"),
    "photo": ("file", "c"),
}


def _openai_tools() -> list[dict]:
    """Translate _TOOLS into the OpenAI/Ollama function-calling schema."""
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["input_schema"],
            },
        }
        for t in _TOOLS
    ]


def _scoped(query: dict, callsigns: list[str] | None) -> dict:
    """Restrict a query to the given callsigns, or return it unchanged.

    Mirrors frontend/lib/filterByCallsign.js: a document is in scope when any
    of `c` (name), `e` (author callsign), `_id` (CoT UID) or `d` (author UID)
    is in the list. A simulated mission uses this so the AI answers about the
    same units the map, node list and chat show, not all historical data.
    """
    if not callsigns:
        return query
    return {
        **query,
        "$or": [{f: {"$in": callsigns}} for f in ("c", "e", "_id", "d")],
    }


def _mission_scope(query: dict, mission_id: str | None) -> dict:
    """Restrict a time-stamped query to a mission's window (no-op without one).

    Keeps the agent's answers inside the mission the operator is looking at,
    matching what the map, node list and comms feed show.
    """
    if not mission_id:
        return query
    return missions.scoped(query, mission_id)


def _events(extra: dict, callsigns: list[str] | None, mission_id: str | None) -> dict:
    """A query over a synced event collection, scoped the way the panels are.

    Inside a mission this reads the mission's record, which includes what a
    later reset retired — a replayed mission must still answer for its events.
    """
    base = missions.recorded(extra) if mission_id else {"_r": False, **extra}
    return _mission_scope(_scoped(base, callsigns), mission_id)


def _execute_tool(
    name: str,
    inputs: dict,
    callsigns: list[str] | None = None,
    mission_id: str | None = None,
) -> str:
    now_ms = int(time.time() * 1000)

    if name == "get_nodes":
        # Devices, not time: `track` is current state, so a mission's units are
        # the ones recorded as its actors.
        query: dict = {"_r": False}
        if mission_id:
            query["_id"] = {"$in": missions.actor_uids(mission_id)}
        docs = list(_db.get_collection("track").find(_scoped(query, callsigns)))
        nodes = [
            {
                "callsign": d.get("e") or d.get("c") or "UNKNOWN",
                "lat": d.get("j"),
                "lon": d.get("l"),
                "cot_type": d.get("w"),
                "stale": now_ms > d.get("o", 0),
                "last_updated_ms": d.get("b"),
            }
            for d in docs
        ]
        return json.dumps(nodes)

    if name == "get_recent_chat":
        limit = inputs.get("limit", 20)
        # A model can hand back a string here; coerce rather than crash the turn.
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            limit = 20
        docs = list(
            _db.get_collection("chat").find(
                _events({}, callsigns, mission_id),
                sort=[("b", -1)],
                limit=limit,
            )
        )
        docs.reverse()
        return json.dumps(
            [
                {
                    "callsign": d.get("e", "UNKNOWN"),
                    "message": d.get("msg", ""),
                    "ts_ms": d.get("b"),
                }
                for d in docs
            ]
        )

    if name == "get_map_markers":
        docs = list(
            _db.get_collection("mapitem").find(_events({}, callsigns, mission_id))
        )
        return json.dumps(
            [
                {
                    "title": d.get("e") or d.get("c") or "UNKNOWN",
                    "lat": d.get("j"),
                    "lon": d.get("l"),
                    "cot_type": d.get("w"),
                }
                for d in docs
            ]
        )

    if name == "find_moment":
        return json.dumps(_find_moment(inputs, callsigns, mission_id))

    if name == "get_alerts":
        docs = list(
            _db.get_collection("alert").find(
                _events({"w": {"$ne": "b-a-o-can"}}, callsigns, mission_id),
                sort=[("b", -1)],
                limit=10,
            )
        )
        return json.dumps(
            [
                {
                    "callsign": d.get("e", "UNKNOWN"),
                    "type": d.get("w"),
                    "ts_ms": d.get("b"),
                }
                for d in docs
            ]
        )

    return json.dumps({"error": f"Unknown tool: {name}"})


def _find_moment(
    inputs: dict, callsigns: list[str] | None, mission_id: str | None
) -> dict:
    """The timestamp of one event, for the replay player to seek to.

    Deterministic on purpose: the events are already timestamped and typed, so a
    filter answers "the first alarm" exactly. A model guessing a time would land
    the player in the wrong place.
    """
    kind = inputs.get("kind")
    if kind not in _MOMENT_COLLECTIONS:
        return {"error": f"unknown kind: {kind}"}
    collection, text_field = _MOMENT_COLLECTIONS[kind]

    extra: dict = {"w": {"$ne": "b-a-o-can"}} if kind == "alert" else {}
    wanted = inputs.get("callsign")
    scope = [wanted] if wanted else callsigns
    query = _events(extra, scope, mission_id)

    match = (inputs.get("match") or "").strip()
    if match:
        query[text_field] = {"$regex": match, "$options": "i"}

    which = inputs.get("which", "first")
    doc = _db.get_collection(collection).find_one(
        query, sort=[("b", 1 if which == "first" else -1)]
    )
    if not doc or doc.get("b") is None:
        return {"found": False, "kind": kind}
    return {
        "found": True,
        "t": doc.get("b"),
        "kind": kind,
        "callsign": doc.get("e") or doc.get("c") or "UNKNOWN",
        "label": doc.get(text_field) or kind,
    }


def _load_history(session_id: str) -> list[dict]:
    doc = _db.get_collection("ai_sessions").find_one({"_id": session_id})
    if doc:
        msgs = doc.get("messages", [])
        # Keep last 40 entries (20 exchanges) to stay within context limits
        return msgs[-40:] if len(msgs) > 40 else msgs
    return []


def _provider_messages(history: list[dict]) -> list[dict]:
    """History reduced to what a provider accepts.

    Stored turns also carry ts_ms, so a mission replay can place each one on
    the timeline. The Anthropic gateway rejects a message with anything beyond
    role and content ("Extra inputs are not permitted"), so the first turn of a
    session worked and every later one failed. Ollama ignores the extra field
    today; sending it the same shape keeps the two paths from drifting.
    """
    return [
        {"role": m.get("role"), "content": m.get("content")}
        for m in history
        if m.get("content")
    ]


def _save_exchange(session_id: str, user_msg: str, ai_reply: str) -> None:
    now_ms = int(time.time() * 1000)
    _db.get_collection("ai_sessions").update_one(
        {"_id": session_id},
        {
            "$push": {
                "messages": {
                    # ts_ms lets a mission replay drop each turn onto the
                    # timeline at the moment it was said.
                    "$each": [
                        {"role": "user", "content": user_msg, "ts_ms": now_ms},
                        {"role": "assistant", "content": ai_reply, "ts_ms": now_ms},
                    ]
                }
            },
            "$set": {"updated_at_ms": now_ms},
            "$setOnInsert": {"created_at_ms": now_ms},
        },
        upsert=True,
    )


# ── Anthropic agent (cloud / internal gateway) ─────────────────────────────
_anthropic_client = None


def _get_anthropic_client():
    """Build the Anthropic client lazily.

    Deliberately not done at import time: the local stack has no LLM_API_KEY,
    and constructing a client with empty credentials at import would break the
    whole backend rather than just this one panel.
    """
    global _anthropic_client
    if _anthropic_client is None:
        import anthropic  # lazy — not installed/needed on the Ollama path

        kwargs: dict = {"api_key": _LLM_API_KEY}
        if _LLM_BASE_URL:
            # The SDK appends /v1/messages, so the base URL must not include it.
            kwargs["base_url"] = _LLM_BASE_URL.rstrip("/")
        _anthropic_client = anthropic.Anthropic(**kwargs)
    return _anthropic_client


def _run_agent_anthropic(
    history: list[dict],
    user_msg: str,
    callsigns: list[str] | None = None,
    mission_id: str | None = None,
) -> tuple[str, dict | None]:
    client = _get_anthropic_client()
    messages: list[dict] = _provider_messages(history) + [
        {"role": "user", "content": user_msg}
    ]
    # The last moment a tool found. The replay player seeks to it; the model
    # still writes the reply itself.
    moment: dict | None = None

    for _ in range(10):  # cap tool-call rounds
        response = client.messages.create(
            model=_MODEL,
            system=_system_prompt(callsigns),
            messages=messages,
            tools=_TOOLS,
            max_tokens=1024,
        )

        if response.stop_reason == "end_turn":
            for block in response.content:
                if block.type == "text":
                    return block.text, moment
            return "(No response)", moment

        if response.stop_reason == "tool_use":
            messages.append({"role": "assistant", "content": response.content})
            tool_results = []
            for block in response.content:
                if block.type != "tool_use":
                    continue
                content = _execute_tool(block.name, block.input, callsigns, mission_id)
                moment = _note_moment(block.name, content) or moment
                tool_results.append(
                    {"type": "tool_result", "tool_use_id": block.id, "content": content}
                )
            messages.append({"role": "user", "content": tool_results})
        else:
            break

    return "(Agent did not complete)", moment


# ── Ollama agent (local / self-hosted) ─────────────────────────────────────
def _run_agent_ollama(
    history: list[dict],
    user_msg: str,
    callsigns: list[str] | None = None,
    mission_id: str | None = None,
) -> tuple[str, dict | None]:
    """Drive Ollama's native /api/chat endpoint, which supports tool calling.

    Uses httpx directly rather than pulling in the OpenAI SDK — httpx is already
    a dependency for the attachment proxy, and this keeps the image small.
    """
    import httpx  # lazy — matches the pattern used elsewhere in the backend

    messages: list[dict] = [{"role": "system", "content": _system_prompt(callsigns)}]
    messages += _provider_messages(history)
    messages.append({"role": "user", "content": user_msg})
    moment: dict | None = None

    url = f"{_OLLAMA_BASE_URL}/api/chat"

    with httpx.Client(timeout=_TIMEOUT) as client:
        for _ in range(10):  # cap tool-call rounds
            resp = client.post(
                url,
                json={
                    "model": _MODEL,
                    "messages": messages,
                    "tools": _openai_tools(),
                    "stream": False,
                    # Low temperature: this agent reports facts, it doesn't write prose.
                    "options": {"temperature": 0.1},
                },
            )
            if resp.status_code == 404:
                # Ollama 404s when the model isn't pulled yet — the common case
                # right after setup, while pull-models.sh is still running.
                raise RuntimeError(
                    f"model '{_MODEL}' is not available in Ollama yet "
                    "(still downloading? tail /tmp/tak-ollama-pull.log)"
                )
            resp.raise_for_status()
            message = resp.json().get("message", {}) or {}

            tool_calls = message.get("tool_calls") or []
            if not tool_calls:
                return (message.get("content") or "").strip() or "(No response)", moment

            # Echo the assistant's tool-call turn back before the results, so
            # the model can correlate them.
            messages.append(message)

            for call in tool_calls:
                fn = call.get("function", {}) or {}
                name = fn.get("name", "")
                raw_args = fn.get("arguments", {})
                # Ollama usually returns a dict; some models emit a JSON string.
                if isinstance(raw_args, str):
                    try:
                        args = json.loads(raw_args) if raw_args.strip() else {}
                    except json.JSONDecodeError:
                        args = {}
                else:
                    args = raw_args or {}

                content = _execute_tool(name, args, callsigns, mission_id)
                moment = _note_moment(name, content) or moment
                messages.append({"role": "tool", "name": name, "content": content})

    return "(Agent did not complete)", moment


def _note_moment(name: str, content: str) -> dict | None:
    """Pull a seekable moment out of a find_moment result, if it found one."""
    if name != "find_moment":
        return None
    try:
        found = json.loads(content)
    except json.JSONDecodeError:
        return None
    if not found.get("found") or found.get("t") is None:
        return None
    return {"t": found["t"], "label": found.get("label"), "kind": found.get("kind")}


def _system_prompt(callsigns: list[str] | None) -> str:
    """The base prompt, plus a scope note when the view is filtered.

    The callsigns themselves are deliberately NOT interpolated. They come from
    the client request, and the system prompt is trusted text: a "callsign"
    containing a newline and new instructions would otherwise be injected with
    system-level authority. The restriction is enforced by the MongoDB query in
    _scoped(), so the prompt only needs to say that a scope exists. The model
    learns the unit names from tool results, which are untrusted data.
    """
    if not callsigns:
        return _SYSTEM
    return (
        f"{_SYSTEM}\n\nThis view is limited to a subset of units. The data tools "
        "only return data for those units, so do not mention or speculate about "
        "any others."
    )


def _run_agent(
    history: list[dict],
    user_msg: str,
    callsigns: list[str] | None = None,
    mission_id: str | None = None,
) -> tuple[str, dict | None]:
    if _PROVIDER == "ollama":
        return _run_agent_ollama(history, user_msg, callsigns, mission_id)
    return _run_agent_anthropic(history, user_msg, callsigns, mission_id)


class AskRequest(BaseModel):
    msg: str
    # Optional unit scope (a simulated mission sends its devices' callsigns). When
    # set, every data tool only returns documents for these callsigns.
    # Client-controlled: used only as values in a MongoDB $in filter, never in
    # the prompt. Bounded so a caller can't send an arbitrarily large scope.
    callsigns: (
        list[Annotated[str, StringConstraints(min_length=1, max_length=128)]] | None
    ) = Field(default=None, max_length=50)
    # Set by the replay view, which has no active mission. Omitted, the agent
    # runs against the live one.
    mission_id: str | None = Field(default=None, max_length=64)


def _model_present(models: list[str], wanted: str) -> bool:
    """Return True when the exact configured model is available in Ollama.

    Matching on the base name alone is wrong: `qwen2.5:3b` being present does
    not make `qwen2.5:7b` usable, and inference would still 404. Ollama stores
    an untagged pull as `<name>:latest`, so an untagged name is normalised to
    that before comparing.
    """
    wanted = wanted.strip()
    if ":" not in wanted:
        wanted = f"{wanted}:latest"
    return wanted in models


@router.get("/systemai/status")
def systemai_status():
    """Report whether the AI panel has a usable backend.

    The frontend calls this on mount and hides the panel when `enabled` is
    false, so a clone with no LLM configured shows a clean dashboard rather than
    a panel that errors on every question.
    """
    if _PROVIDER in ("none", ""):
        return {
            "enabled": False,
            "provider": None,
            "model": None,
            "detail": "No LLM backend configured (set OLLAMA_BASE_URL or LLM_API_KEY)",
        }

    status: dict = {"enabled": True, "provider": _PROVIDER, "model": _MODEL}

    # For Ollama, "configured" isn't the same as "ready" — the model is pulled
    # in the background during setup. Report that distinction so the UI can say
    # something useful instead of just failing.
    if _PROVIDER == "ollama":
        try:
            import httpx

            with httpx.Client(timeout=5.0) as client:
                resp = client.get(f"{_OLLAMA_BASE_URL}/api/tags")
                resp.raise_for_status()
                models = [m.get("name", "") for m in resp.json().get("models", [])]
            ready = _model_present(models, _MODEL)
            status["ready"] = ready
            if not ready:
                status["detail"] = f"model '{_MODEL}' is still downloading"
        except Exception as exc:  # noqa: BLE001 — status must never raise
            status["ready"] = False
            status["detail"] = f"Ollama unreachable: {exc}"
    else:
        status["ready"] = True

    return status


@router.post("/systemai")
def ask_atlas(body: AskRequest):
    # Deliberately a plain `def`, not `async def`. The agent loop is blocking —
    # sync httpx (Ollama) or the sync Anthropic SDK, plus pymongo — and a local
    # Ollama turn can take minutes across several tool rounds. FastAPI runs
    # sync handlers in its worker threadpool, so the event loop stays free to
    # serve the 2 s polling of tracks, chat and health in the meantime.
    # (systemai_status is a plain `def` for the same reason.)
    if _PROVIDER in ("none", ""):
        raise HTTPException(
            status_code=503,
            detail="No LLM backend configured (set OLLAMA_BASE_URL or LLM_API_KEY)",
        )

    # The AI panel is part of the mission. Against the live one it refuses to run
    # unless a mission is active; the replay view names its mission instead, and
    # that one is read-only by definition. Either way the conversation is stored
    # under the mission's own session id.
    if body.mission_id:
        mission = missions.get(body.mission_id)
        if not mission:
            raise HTTPException(status_code=404, detail="Mission not found")
    else:
        mission = missions.active()
        if not mission:
            raise HTTPException(
                status_code=409,
                detail="No active mission — start or join one before using LEAFY-AI.",
            )

    msg = body.msg.strip()
    if not msg:
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    session_id = mission["ai_session_id"]
    history = _load_history(session_id)

    try:
        reply, moment = _run_agent(history, msg, body.callsigns, mission["_id"])
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"AI agent error: {exc}") from exc

    _save_exchange(session_id, msg, reply)
    # `moment` is only meaningful to a replay, which seeks its player to it. The
    # live view ignores it.
    return {"reply": reply, "session_id": session_id, "moment": moment}
