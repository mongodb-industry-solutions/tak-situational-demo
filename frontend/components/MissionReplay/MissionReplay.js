"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { palette } from "@leafygreen-ui/palette";
import AiChatPanel from "@/components/AiChatPanel/AiChatPanel";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { useMissionReplay, REPLAY_SPEEDS } from "./useMissionReplay";
import { formatClock, formatDateTime, formatDuration, formatOffset } from "@/lib/missionFormat";

// Same map renderer as the live view, but read-only — a completed mission
// accepts no writes, so the marker tool and remove buttons are hidden.
const MapInner = dynamic(() => import("@/components/Map/MapInner"), { ssr: false });

const PANEL = {
  backgroundColor: palette.gray.dark3,
  border: `1px solid ${palette.gray.dark2}`,
  borderRadius: 6,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const PANEL_HEADER = {
  padding: "8px 14px",
  borderBottom: `1px solid ${palette.gray.dark2}`,
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  color: palette.white,
  fontFamily: "monospace",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.08em",
};

const MONO = { fontFamily: "monospace", fontSize: 11 };

function PanelBody({ empty, children }) {
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
      {empty ? <span style={{ ...MONO, color: palette.gray.dark1 }}>—</span> : children}
    </div>
  );
}

function Count({ n }) {
  return (
    <span style={{ backgroundColor: palette.gray.dark2, color: palette.gray.light1, fontSize: 10, borderRadius: 10, padding: "1px 7px" }}>
      {n}
    </span>
  );
}

function ControlButton({ children, ...props }) {
  return (
    <button
      {...props}
      style={{
        background: "none",
        border: `1px solid ${palette.gray.dark1}`,
        borderRadius: 4,
        color: props.disabled ? palette.gray.dark1 : palette.gray.light1,
        fontFamily: "monospace",
        fontSize: 11,
        fontWeight: 700,
        padding: "5px 10px",
        cursor: props.disabled ? "default" : "pointer",
        ...props.style,
      }}
    >
      {children}
    </button>
  );
}

export default function MissionReplay({ missionId }) {
  const r = useMissionReplay(missionId);
  // Hidden where no object store is configured, rather than offering a download
  // that can only fail.
  const reportsEnabled = useFeatures()?.reports === true;

  if (r.error) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12 }}>
        <span style={{ color: palette.red.base, fontFamily: "monospace", fontSize: 13 }}>⚠ {r.error}</span>
        <Link href="/missions" style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 12 }}>← Back to missions</Link>
      </div>
    );
  }

  if (!r.timeline || !r.frame) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: palette.gray.dark1, fontFamily: "monospace", fontSize: 12 }}>
        Loading mission…
      </div>
    );
  }

  const mission = r.timeline.mission;

  // Reachable only by guessing the URL — a running mission has no timeline to
  // replay. Send the operator back to the live view.
  if (mission.status === "active") {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12, padding: 24, textAlign: "center" }}>
        <span style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 13, fontWeight: 700 }}>
          ● {mission.name} is still running
        </span>
        <span style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 12 }}>
          A live mission cannot be replayed. Watch it on the command center instead.
        </span>
        <Link href="/" style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 12 }}>← Go to the live view</Link>
      </div>
    );
  }

  const { frame } = r;
  const progress = r.duration ? (r.elapsed / r.duration) * 100 : 0;

  // Open the map where the mission took place. At the first instant of a replay
  // nothing has been recorded yet, so without this it opens on the default
  // location and the operator has to go looking.
  const located = (docs) => (docs ?? []).find((d) => d.j != null && d.l != null);
  const first = located(r.timeline.samples) ?? located(r.timeline.events?.mapitem);
  const origin = first ? { lat: first.j, lng: first.l } : null;

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>

      {/* ── PAST MISSION banner + transport ─────────────────────────────── */}
      <div style={{
        backgroundColor: "#1a1a1a",
        borderBottom: `1px solid ${palette.gray.dark2}`,
        padding: "10px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        flexShrink: 0,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{
            color: "#f59e0b",
            border: "1px solid #f59e0b",
            borderRadius: 3,
            padding: "1px 7px",
            fontFamily: "monospace",
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.1em",
          }}>
            PAST MISSION
          </span>
          <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 14, fontWeight: 700 }}>
            {mission.name}
          </span>
          <span style={{ ...MONO, color: palette.gray.base }}>
            {formatDateTime(mission.started_at_ms)} · {formatDuration(mission.started_at_ms, mission.completed_at_ms)}
          </span>
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 14 }}>
            {reportsEnabled && (
              <a
                href={`/api/missions/${missionId}/report`}
                style={{ color: palette.gray.light1, fontFamily: "monospace", fontSize: 12, textDecoration: "none", border: `1px solid ${palette.gray.dark1}`, borderRadius: 4, padding: "3px 8px" }}
              >
                ↓ Report
              </a>
            )}
            <Link href="/missions" style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 12, textDecoration: "none" }}>
              ← All missions
            </Link>
          </span>
        </div>

        {mission.goal && (
          <div style={{ ...MONO, color: palette.gray.base }}>Goal: {mission.goal}</div>
        )}

        {/* Transport */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <ControlButton onClick={r.restart} title="Restart">↺</ControlButton>
          <ControlButton onClick={r.toggle} style={{ minWidth: 54 }}>
            {r.playing ? "❚❚ Pause" : "▶ Play"}
          </ControlButton>

          <input
            type="range"
            min={r.start}
            max={r.end}
            step={100}
            value={Math.round(r.t)}
            onChange={(e) => r.seek(Number(e.target.value))}
            style={{ flex: 1, accentColor: "#22c55e", cursor: "pointer" }}
            aria-label="Replay position"
          />

          <span style={{ ...MONO, color: palette.gray.light1, minWidth: 96, textAlign: "right" }}>
            {formatOffset(r.elapsed)} / {formatOffset(r.duration)}
          </span>
          <span style={{ ...MONO, color: palette.gray.base, minWidth: 78, textAlign: "right" }}>
            {formatClock(r.t)}
          </span>

          <select
            value={r.speed}
            onChange={(e) => r.setSpeed(Number(e.target.value))}
            style={{
              backgroundColor: palette.gray.dark2,
              border: `1px solid ${palette.gray.dark1}`,
              borderRadius: 4,
              color: palette.gray.light1,
              fontFamily: "monospace",
              fontSize: 11,
              padding: "5px 6px",
              cursor: "pointer",
            }}
            aria-label="Replay speed"
          >
            {REPLAY_SPEEDS.map((s) => (
              <option key={s} value={s}>{s}×</option>
            ))}
          </select>
        </div>

        {/* Progress bar (mirrors the scrubber, and reads well at a glance) */}
        <div style={{ height: 3, backgroundColor: palette.gray.dark2, borderRadius: 2, overflow: "hidden" }}>
          <div style={{ width: `${progress}%`, height: "100%", backgroundColor: "#22c55e", transition: r.playing ? "none" : "width 0.1s linear" }} />
        </div>
      </div>

      {/* ── Panels ──────────────────────────────────────────────────────── */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", padding: 12, gap: 12, overflow: "hidden" }}>

        {/* LEFT — nodes at time t */}
        <div style={{ width: 240, flexShrink: 0, display: "flex", flexDirection: "column" }}>
          <div style={{ ...PANEL, height: "100%" }}>
            <div style={PANEL_HEADER}>
              <span>CONNECTED NODES</span>
              {frame.tracks.length > 0 && <Count n={frame.tracks.length} />}
            </div>
            <PanelBody empty={frame.tracks.length === 0}>
              {frame.tracks.map((tr) => {
                const stale = r.t > (tr.o ?? 0);
                return (
                  <div key={tr._id} style={{ border: `1px solid ${stale ? palette.red.dark2 : palette.green.dark2}`, borderRadius: 6, padding: "8px 10px", backgroundColor: palette.gray.dark2 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ ...MONO, color: palette.white, fontWeight: 700 }}>{tr.c || tr.e || tr._id}</span>
                      <span style={{ ...MONO, color: stale ? palette.red.base : palette.green.base, fontSize: 9, fontWeight: 700 }}>
                        {stale ? "STALE" : "ACTIVE"}
                      </span>
                    </div>
                    {tr.j != null && tr.l != null && (
                      <div style={{ ...MONO, color: palette.gray.base, marginTop: 4 }}>
                        {tr.j.toFixed(4)}, {tr.l.toFixed(4)}
                      </div>
                    )}
                  </div>
                );
              })}
            </PanelBody>
          </div>
        </div>

        {/* CENTRE — map + recorded AI turns */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ flex: 1, minHeight: 0, borderRadius: 6, overflow: "hidden", position: "relative", zIndex: 0 }}>
            <MapInner
              tracks={frame.tracks}
              mapitems={frame.mapitems}
              alerts={frame.alerts}
              photoFiles={frame.files}
              isStale={(tr) => r.t > (tr.o ?? 0)}
              readOnly
              center={origin}
            />
          </div>

          {/* Asks about the mission and can jump the player to the moment it
              names — "find the first alarm" seeks the clock to that alert. */}
          <AiChatPanel missionId={missionId} onMoment={(moment) => r.seek(moment.t)} />

          <div style={{ height: 140, flexShrink: 0, ...PANEL }}>
            <div style={PANEL_HEADER}>
              <span>SYSTEM AI — RECORDED</span>
              <Count n={frame.ai.length} />
            </div>
            <PanelBody empty={frame.ai.length === 0}>
              {frame.ai.map((m, i) => (
                <div key={`${m.ts_ms ?? i}-${i}`} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <span style={{ ...MONO, color: m.role === "user" ? "#22c55e" : "#f59e0b", fontWeight: 700, flexShrink: 0 }}>
                    {m.role === "user" ? "[CMD]" : "LEAFY-AI"}
                  </span>
                  <span style={{ ...MONO, color: m.role === "user" ? palette.gray.base : "#e5e7eb", lineHeight: 1.5 }}>
                    {m.content}
                  </span>
                </div>
              ))}
            </PanelBody>
          </div>
        </div>

        {/* RIGHT — chat + photos at time t */}
        <div style={{ width: 280, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ flex: 1, minHeight: 0, ...PANEL }}>
            <div style={PANEL_HEADER}>
              <span>COMMS</span>
              <Count n={frame.chat.length} />
            </div>
            <PanelBody empty={frame.chat.length === 0}>
              {frame.chat.map((m) => (
                <div key={m._id}>
                  <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                    <span style={{ ...MONO, color: palette.green.base, fontWeight: 700 }}>{m.e || m.c || "UNKNOWN"}</span>
                    <span style={{ ...MONO, color: palette.gray.base, fontSize: 10 }}>{formatClock(m.b)}</span>
                  </div>
                  <div style={{ ...MONO, color: palette.gray.light2, marginTop: 2, lineHeight: 1.4 }}>{m.msg}</div>
                </div>
              ))}
            </PanelBody>
          </div>

          <div style={{ height: 170, flexShrink: 0, ...PANEL }}>
            <div style={PANEL_HEADER}>
              <span>PHOTOS</span>
              <Count n={frame.files.length} />
            </div>
            <PanelBody empty={frame.files.length === 0}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {frame.files.map((f) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={f._id}
                    src={`/api/files/${f._id}/thumb`}
                    alt={f.e || "photo"}
                    style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, display: "block", backgroundColor: palette.gray.dark1 }}
                  />
                ))}
              </div>
            </PanelBody>
          </div>
        </div>

      </div>
    </div>
  );
}
