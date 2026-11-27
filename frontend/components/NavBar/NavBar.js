"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import InfoWizard from "@/components/infoWizard/InfoWizard";
import JoinMeshModal from "@/components/JoinMeshModal/JoinMeshModal";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { useMission } from "@/lib/hooks/useMission";
import { palette } from "@leafygreen-ui/palette";

// Both clocks a live mission runs on. `remaining` is what is left; the caller
// decides which deadline. Never negative, so a stale poll shows 0:00 rather than
// counting up.
function useCountdown(deadlineMs) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deadlineMs) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deadlineMs]);
  if (!deadlineMs) return null;
  return Math.max(0, deadlineMs - now);
}

function formatRemaining(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function NavBar() {
  const pathname = usePathname();
  const onSimulate = pathname === "/simulate";
  const onMissions = pathname === "/missions" || pathname.startsWith("/missions/");
  const features = useFeatures();
  const { active, completeMission } = useMission();
  const [completing, setCompleting] = useState(false);

  // Two deadlines, both shown. The idle one resets whenever this page is open;
  // the cap never does. Polling refreshes `last_seen_ms`, so the idle countdown
  // jumps back up rather than running out while someone is watching.
  const idleLeft = useCountdown(
    active ? (active.last_seen_ms ?? active.started_at_ms) + (active.idle_timeout_ms ?? 0) : null
  );
  const capLeft = useCountdown(
    active ? active.started_at_ms + (active.max_duration_ms ?? 0) : null
  );

  // Completing is a one-way door: the mission becomes read-only and the
  // recorder stops. Confirm before doing that to a live operation.
  const handleComplete = async () => {
    if (completing || !active) return;
    const ok = window.confirm(
      `Complete “${active.name}”?\n\n` +
        "The mission becomes read-only: no more chat, markers or AI, and the " +
        "recorder stops. You can still replay it afterwards."
    );
    if (!ok) return;
    setCompleting(true);
    try {
      await completeMission();
    } catch (err) {
      window.alert(err.message);
    } finally {
      setCompleting(false);
    }
  };
  // The Simulate view is paused internal work (Genymotion-backed ATAK
  // emulation) and depends on infrastructure that only exists in the internal
  // deployment. Hide the entry point unless the backend says it's enabled, so a
  // public clone doesn't show a button that leads nowhere.
  // Still render the link while on /simulate, so there is always a way back.
  const showSimulate = features?.simulate === true || onSimulate;
  // "Add Device" needs a Ditto identity to show: either a self-hosted Big Peer
  // or the cloud QR asset. Without one the QR request 503s, so hide the button
  // rather than open a modal with a broken image.
  const showJoinMesh = features?.joinMesh === true;

  return (
    <nav
      style={{
        backgroundColor: palette.black,
        borderBottom: `1px solid ${palette.gray.dark2}`,
        padding: "0 24px",
        height: "56px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        position: "sticky",
        top: 0,
        zIndex: 100,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        {/* MongoDB leaf mark */}
        <Image src="/mongo.png" alt="MongoDB" height={28} width={13} />
        <span
          style={{
            color: palette.white,
            fontFamily: "var(--font-geist-sans, sans-serif)",
            fontWeight: 600,
            fontSize: "16px",
            letterSpacing: "0.02em",
          }}
        >
          TAK Situational Demo
        </span>
        {onSimulate ? (
          <span style={{ display: "flex", alignItems: "center", gap: "8px", fontFamily: "var(--font-geist-sans, sans-serif)", fontSize: "13px" }}>
            <span style={{ color: palette.gray.light1, fontWeight: 600 }}>Field Devices</span>
            <span style={{ color: palette.gray.dark1 }}>|</span>
            <span style={{ color: palette.gray.base, fontWeight: 400 }}>Command Vehicle View</span>
          </span>
        ) : (
          <span
            style={{
              color: palette.gray.base,
              fontFamily: "var(--font-geist-sans, sans-serif)",
              fontWeight: 400,
              fontSize: "13px",
            }}
          >
            Command Vehicle View
          </span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        {/* Live mission indicator. The whole dashboard is scoped to this
            mission; past missions get their own PAST banner on the replay page. */}
        {active && (
          <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span
              style={{
                color: "#22c55e",
                fontFamily: "monospace",
                fontSize: "11px",
                fontWeight: 700,
                letterSpacing: "0.08em",
                display: "flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", backgroundColor: "#22c55e", display: "inline-block", animation: "alert-pulse-border 1.6s ease-in-out infinite" }} />
              LIVE
            </span>
            <span style={{ color: palette.white, fontFamily: "monospace", fontSize: "12px", fontWeight: 600, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {active.name}
            </span>
            {idleLeft != null && (
              <span
                title="Closes automatically if nobody is watching"
                style={{ color: idleLeft < 60_000 ? palette.yellow.base : palette.gray.base, fontFamily: "monospace", fontSize: "11px" }}
              >
                idle {formatRemaining(idleLeft)}
              </span>
            )}
            {capLeft != null && (
              <span
                title="A mission cannot run longer than this"
                style={{ color: capLeft < 60_000 ? palette.red.base : palette.gray.base, fontFamily: "monospace", fontSize: "11px" }}
              >
                ends {formatRemaining(capLeft)}
              </span>
            )}
            <button
              onClick={handleComplete}
              disabled={completing}
              style={{
                background: "none",
                border: `1px solid ${palette.gray.dark1}`,
                borderRadius: 6,
                color: completing ? palette.gray.dark1 : palette.gray.light1,
                fontFamily: "monospace",
                fontSize: "11px",
                padding: "5px 10px",
                cursor: completing ? "default" : "pointer",
                letterSpacing: "0.04em",
              }}
            >
              {completing ? "Completing…" : "Complete"}
            </button>
          </span>
        )}

        {!onSimulate && (
          <Link
            href="/missions"
            style={{
              color: onMissions ? palette.white : palette.gray.base,
              fontFamily: "monospace",
              fontSize: "12px",
              textDecoration: "none",
              border: `1px solid ${onMissions ? palette.gray.dark1 : "transparent"}`,
              borderRadius: 6,
              padding: "6px 10px",
            }}
          >
            Missions
          </Link>
        )}

        {showSimulate && (
          <Link
            href={onSimulate ? "/" : "/simulate"}
            style={{
              backgroundColor: onSimulate ? palette.gray.dark2 : "#166534",
              border: `1px solid ${onSimulate ? palette.gray.dark1 : "#22c55e"}`,
              borderRadius: 6,
              color: palette.white,
              fontFamily: "monospace",
              fontSize: "12px",
              fontWeight: 700,
              padding: "6px 12px",
              textDecoration: "none",
              letterSpacing: "0.04em",
            }}
          >
            {onSimulate ? "← Command Center" : "▶ Simulate"}
          </Link>
        )}
        {showJoinMesh && <JoinMeshModal />}
        <InfoWizard tooltipText="About this demo" iconGlyph="Wizard" />
      </div>
    </nav>
  );
}
