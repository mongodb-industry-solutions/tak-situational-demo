"use client";

import { useRouter } from "next/navigation";
import { palette } from "@leafygreen-ui/palette";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { useMissionWizard } from "./useMissionWizard";

// The mission gate. The dashboard is always scoped to a mission, so with none
// running there is nothing to show — this is what the operator sees instead.
// It is not dismissible: you either start a mission or open a past one.

const CARD = {
  backgroundColor: palette.gray.dark3,
  border: `1px solid ${palette.gray.dark2}`,
  borderRadius: 8,
  padding: 16,
};

const FIELD = {
  width: "100%",
  boxSizing: "border-box",
  backgroundColor: palette.gray.dark2,
  border: `1px solid ${palette.gray.dark1}`,
  borderRadius: 4,
  color: palette.white,
  fontSize: 13,
  fontFamily: "monospace",
  padding: "8px 10px",
  outline: "none",
};

const LABEL = {
  display: "block",
  color: palette.gray.light1,
  fontSize: 10,
  fontFamily: "monospace",
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  marginBottom: 4,
};

function PrimaryButton({ children, ...props }) {
  return (
    <button
      {...props}
      style={{
        backgroundColor: "#166534",
        border: "1px solid #22c55e",
        borderRadius: 6,
        color: palette.white,
        fontFamily: "monospace",
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: "0.06em",
        padding: "9px 16px",
        cursor: props.disabled ? "not-allowed" : "pointer",
        opacity: props.disabled ? 0.5 : 1,
        ...props.style,
      }}
    >
      {children}
    </button>
  );
}

function GhostButton({ children, ...props }) {
  return (
    <button
      {...props}
      style={{
        background: "none",
        border: `1px solid ${palette.gray.dark1}`,
        borderRadius: 6,
        color: palette.gray.light1,
        fontFamily: "monospace",
        fontSize: 12,
        letterSpacing: "0.04em",
        padding: "9px 16px",
        cursor: "pointer",
        ...props.style,
      }}
    >
      {children}
    </button>
  );
}

function formatDate(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString([], {
      year: "numeric", month: "short", day: "2-digit",
      hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatDuration(mission) {
  const start = mission.started_at_ms;
  const end = mission.completed_at_ms;
  if (!start || !end) return "—";
  const secs = Math.max(0, Math.round((end - start) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

function ModeOption({ selected, onClick, title, detail }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        textAlign: "left",
        background: selected ? "#052e16" : palette.gray.dark2,
        border: `1px solid ${selected ? "#22c55e" : palette.gray.dark1}`,
        borderRadius: 6,
        padding: "8px 10px",
        cursor: "pointer",
      }}
    >
      <div style={{ color: palette.white, fontFamily: "monospace", fontSize: 12, fontWeight: 700 }}>
        {title}
      </div>
      <div style={{ color: palette.gray.base, fontSize: 11, marginTop: 3, lineHeight: 1.5 }}>
        {detail}
      </div>
    </button>
  );
}

export default function MissionWizard() {
  const router = useRouter();
  const w = useMissionWizard();
  // Simulated actors need the Genymotion instances, which only the internal
  // deployment has. Everywhere else the choice is hidden and the mission runs
  // with real devices.
  const canSimulate = useFeatures()?.simulate === true;

  const openReplay = (id) => router.push(`/missions/${id}`);

  return (
    <div style={{
      flex: 1,
      minHeight: 0,
      overflowY: "auto",
      display: "flex",
      alignItems: "flex-start",
      justifyContent: "center",
      padding: "40px 20px",
    }}>
      <div style={{ width: 560, maxWidth: "100%", display: "flex", flexDirection: "column", gap: 16 }}>

        <div style={{ textAlign: "center", marginBottom: 4 }}>
          <div style={{ color: palette.green.base, fontFamily: "monospace", fontSize: 11, fontWeight: 700, letterSpacing: "0.14em" }}>
            COMMAND VEHICLE
          </div>
          <h1 style={{ color: palette.white, fontSize: 22, margin: "8px 0 4px" }}>Mission Control</h1>
          <p style={{ color: palette.gray.base, fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            Every mission records the units, comms, markers and AI insight generated
            while it runs, so it can be replayed afterwards.
          </p>
        </div>

        {/* ── Step: choose ─────────────────────────────────────────────── */}
        {w.step === "choose" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <button onClick={() => w.setStep("details")} style={{ ...CARD, textAlign: "left", cursor: "pointer" }}>
              <div style={{ color: palette.white, fontFamily: "monospace", fontSize: 14, fontWeight: 700 }}>
                ▶ Start a new mission
              </div>
              <div style={{ color: palette.gray.base, fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
                Name the operation, set its goal, then pair devices. Recording begins
                the moment the mission starts.
              </div>
            </button>

            <button onClick={() => w.setStep("load")} style={{ ...CARD, textAlign: "left", cursor: "pointer" }}>
              <div style={{ color: palette.white, fontFamily: "monospace", fontSize: 14, fontWeight: 700 }}>
                ⟲ Load a past mission
              </div>
              <div style={{ color: palette.gray.base, fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
                Open a completed mission read-only and replay it like a recording.
              </div>
            </button>
          </div>
        )}

        {/* ── Step: details ────────────────────────────────────────────── */}
        {w.step === "details" && (
          <div style={{ ...CARD, display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label style={LABEL} htmlFor="mission-name">Mission name *</label>
              <input
                id="mission-name"
                style={FIELD}
                value={w.name}
                onChange={(e) => w.setName(e.target.value)}
                placeholder="OPERATION NIGHTFALL"
                maxLength={120}
                autoFocus
              />
            </div>
            <div>
              <label style={LABEL} htmlFor="mission-desc">Description</label>
              <textarea
                id="mission-desc"
                style={{ ...FIELD, height: 68, resize: "vertical" }}
                value={w.description}
                onChange={(e) => w.setDescription(e.target.value)}
                placeholder="What this operation is, in one or two lines."
                maxLength={2000}
              />
            </div>
            <div>
              <label style={LABEL} htmlFor="mission-goal">Goal</label>
              <textarea
                id="mission-goal"
                style={{ ...FIELD, height: 68, resize: "vertical" }}
                onChange={(e) => w.setGoal(e.target.value)}
                value={w.goal}
                placeholder="The objective to achieve."
                maxLength={2000}
              />
            </div>

            {canSimulate && (
              <div>
                <span style={LABEL}>Actors</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <ModeOption
                    selected={w.mode === "simulated"}
                    onClick={() => w.setMode("simulated")}
                    title="Simulated"
                    detail="Drive emulated devices from this dashboard."
                  />
                  <ModeOption
                    selected={w.mode === "real"}
                    onClick={() => w.setMode("real")}
                    title="Real devices"
                    detail="Pair ATAK devices over the mesh."
                  />
                </div>
              </div>
            )}

            {w.error && (
              <div style={{ color: palette.red.base, fontSize: 12, fontFamily: "monospace" }}>⚠ {w.error}</div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 4 }}>
              <GhostButton onClick={() => w.setStep("choose")}>← Back</GhostButton>
              <PrimaryButton onClick={w.create} disabled={!w.name.trim() || w.busy}>
                {w.busy ? "Starting…" : "Start mission"}
              </PrimaryButton>
            </div>
          </div>
        )}

        {/* ── Step: join ───────────────────────────────────────────────── */}
        {w.step === "join" && (
          <div style={{ ...CARD, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <div style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 11, fontWeight: 700, letterSpacing: "0.1em" }}>
                ● MISSION LIVE — {w.mission?.name}
              </div>
              <div style={{ color: palette.gray.base, fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
                Scan this with ATAK CIV (Ditto Edge Sync plugin) to add a device.
                Units appear below as they check in.
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "center", background: palette.white, padding: 14, borderRadius: 8 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/api/ditto/qr"
                alt="Ditto mesh join QR code"
                style={{ width: 240, height: 240, display: "block" }}
              />
            </div>

            <div>
              <div style={{ ...LABEL, marginBottom: 6 }}>
                Actors — {w.actors.length}
              </div>
              {w.actors.length === 0 ? (
                <div style={{ color: palette.gray.dark1, fontSize: 12, fontFamily: "monospace" }}>
                  Waiting for devices…
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {w.actors.map((a) => (
                    <div key={a.uid} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: palette.green.base, flexShrink: 0 }} />
                      <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 12, fontWeight: 600 }}>
                        {a.callsign}
                      </span>
                      <span style={{ color: palette.gray.dark1, fontFamily: "monospace", fontSize: 11, marginLeft: "auto" }}>
                        {a.samples} updates
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <PrimaryButton onClick={() => router.push("/")}>Enter mission →</PrimaryButton>
            </div>
          </div>
        )}

        {/* ── Step: load ───────────────────────────────────────────────── */}
        {w.step === "load" && (
          <div style={{ ...CARD, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ color: palette.white, fontFamily: "monospace", fontSize: 13, fontWeight: 700 }}>
                PAST MISSIONS
              </div>
              <button
                onClick={() => router.push("/missions")}
                style={{ background: "none", border: "none", color: "#22c55e", fontFamily: "monospace", fontSize: 11, cursor: "pointer" }}
              >
                Manage (favorites, delete) →
              </button>
            </div>

            {w.past === null && (
              <div style={{ color: palette.gray.base, fontSize: 12, fontFamily: "monospace" }}>Loading…</div>
            )}
            {w.past?.length === 0 && (
              <div style={{ color: palette.gray.dark1, fontSize: 12, fontFamily: "monospace" }}>
                No completed missions yet.
              </div>
            )}

            {w.past?.map((m) => (
              <button
                key={m._id}
                onClick={() => openReplay(m._id)}
                style={{
                  textAlign: "left",
                  background: palette.gray.dark2,
                  border: `1px solid ${palette.gray.dark1}`,
                  borderRadius: 6,
                  padding: "10px 12px",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {m.favorite && <span style={{ color: "#facc15" }}>★</span>}
                  <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 12, fontWeight: 700 }}>
                    {m.name}
                  </span>
                  <span style={{ color: palette.gray.dark1, fontFamily: "monospace", fontSize: 10, marginLeft: "auto" }}>
                    {formatDuration(m)}
                  </span>
                </div>
                <div style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 11 }}>
                  {formatDate(m.started_at_ms)}
                </div>
              </button>
            ))}

            <div>
              <GhostButton onClick={() => w.setStep("choose")}>← Back</GhostButton>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
