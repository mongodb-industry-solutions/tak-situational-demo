"""Mission reports.

A report is generated once, from the mission's own record, and stored. Later
downloads return that copy rather than building it again — a completed mission
does not change, so neither should its report.

The bytes live in object storage (see storage.py), never in MongoDB. The mission
document only records that a report exists and where, so deleting the mission
can delete the file too.
"""

from datetime import UTC, datetime

import storage
from db import missions
from db.mdb import db as _db

_EVENT_COLLECTIONS = ("chat", "alert", "mapitem", "file")


def _when(ms: int | None) -> str:
    if not ms:
        return "-"
    return datetime.fromtimestamp(ms / 1000, tz=UTC).strftime("%Y-%m-%d %H:%M:%S UTC")


def _duration(mission: dict) -> str:
    start = mission.get("started_at_ms")
    end = mission.get("completed_at_ms")
    if not start or not end:
        return "-"
    minutes, seconds = divmod(max(0, (end - start) // 1000), 60)
    return f"{minutes}m {seconds}s"


def _events(name: str, start: int, end: int | None) -> list[dict]:
    window: dict = {"$gte": start}
    if end:
        window["$lte"] = end
    return list(
        _db.get_collection(name).find(missions.recorded({"b": window}), sort=[("b", 1)])
    )


def build(mission: dict) -> bytes:
    """Render a mission as a PDF. Reads the mission's window; writes nothing."""
    from fpdf import FPDF

    start, end = missions.window(mission["_id"]) or (0, None)
    actors = missions.actors(mission["_id"])
    alerts = _events("alert", start, end)
    chat = _events("chat", start, end)
    markers = _events("mapitem", start, end)

    class Report(FPDF):
        def normalize_text(self, text):
            # The built-in fonts cover Latin-1 only, and mission text and chat
            # are free-form. An unsupported character becomes "?".
            return super().normalize_text(
                text.encode("latin-1", "replace").decode("latin-1")
            )

    pdf = Report()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, "Mission Report", new_x="LMARGIN", new_y="NEXT")

    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(0, 8, mission.get("name", "Untitled"), new_x="LMARGIN", new_y="NEXT")

    pdf.set_font("Helvetica", "", 10)
    for label, value in (
        ("Description", mission.get("description") or "-"),
        ("Goal", mission.get("goal") or "-"),
        ("Started", _when(start)),
        ("Completed", _when(end)),
        ("Duration", _duration(mission)),
        ("Actors", ", ".join(a.get("callsign", "?") for a in actors) or "none"),
    ):
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(0, 6, label, new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(0, 6, f"    {value}", new_x="LMARGIN", new_y="NEXT")

    def section(title: str, rows: list[str]) -> None:
        pdf.ln(3)
        pdf.set_font("Helvetica", "B", 12)
        pdf.cell(0, 8, title, new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 9)
        if not rows:
            pdf.cell(0, 5, "None.", new_x="LMARGIN", new_y="NEXT")
            return
        for row in rows:
            # Back to the left margin, or the next row has no width to wrap in.
            pdf.multi_cell(0, 5, row, new_x="LMARGIN", new_y="NEXT")

    section(
        f"Alerts ({len(alerts)})",
        [f"{_when(a.get('b'))}  {a.get('e', '?')}  {a.get('w', '')}" for a in alerts],
    )
    section(
        f"Chat ({len(chat)})",
        [f"{_when(c.get('b'))}  {c.get('e', '?')}: {c.get('msg', '')}" for c in chat],
    )
    section(
        f"Markers ({len(markers)})",
        [
            f"{_when(m.get('b'))}  {m.get('c') or m.get('e') or 'marker'}"
            for m in markers
        ],
    )

    return bytes(pdf.output())


def key_for(mission_id: str) -> str:
    return f"{mission_id}.pdf"


def get_or_create(mission: dict) -> bytes:
    """The stored report, generated on the first request.

    A completed mission is immutable, so the first render is the only one. The
    mission records the key so a later delete can remove the file.
    """
    # A recorded key means a report was stored. Without one, the lookup is for a
    # key that has never been written, and S3 reports that as AccessDenied rather
    # than NoSuchKey when the role cannot list the bucket. Once a key is recorded
    # that denial is a real one — the role lost GetObject — and must surface
    # instead of regenerating a report that was meant to stay immutable.
    stored = bool(mission.get("report_key"))
    key = mission.get("report_key") or key_for(mission["_id"])
    existing = storage.get(key, missing_if_denied=not stored)
    if existing is not None:
        return existing

    # The local gateway's bucket is created on demand. The deployed one already
    # exists, and asking about it needs a permission the pod's role does not have.
    if storage.local():
        storage.ensure_bucket()
    data = build(mission)
    storage.put(key, data, "application/pdf")
    _db.get_collection(missions.MISSION).update_one(
        {"_id": mission["_id"]}, {"$set": {"report_key": key}}
    )
    return data


def delete(mission: dict) -> None:
    """Remove a mission's report, if one was ever generated."""
    key = mission.get("report_key")
    if key and storage.enabled():
        storage.delete(key)
