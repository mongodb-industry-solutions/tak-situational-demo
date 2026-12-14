"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import InfoWizard from "@/components/infoWizard/InfoWizard";
import JoinMeshModal from "@/components/JoinMeshModal/JoinMeshModal";
import ConfirmDialog from "@/components/ConfirmDialog/ConfirmDialog";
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

// Lets the presenter bring another browser into the mission, where the demo is
// limited to one operator. Nothing is shown until it is clicked: the dashboard
// is usually on a projector, and the code is what lets someone in.
function ShareAccess({ code }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const copyLink = async () => {
    const link = `${window.location.origin}/?resume=${code}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked. The code is on screen to be typed instead.
    }
  };

  const button = {
    background: "none",
    border: `1px solid ${palette.gray.dark1}`,
    borderRadius: 6,
    color: palette.gray.light1,
    fontFamily: "monospace",
    fontSize: "11px",
    padding: "5px 10px",
    cursor: "pointer",
    letterSpacing: "0.04em",
  };

  return (
    <span style={{ position: "relative" }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Open this mission in another browser, or hand it to someone else"
        style={button}
      >
        Share access
      </button>
      {open && (
        <div
          style={{
            position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 200, width: 250,
            backgroundColor: palette.gray.dark3, border: `1px solid ${palette.gray.dark1}`,
            borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 10,
            boxShadow: "0 8px 30px rgba(0,0,0,0.6)",
          }}
        >
          <span style={{ color: palette.gray.light1, fontSize: 12, lineHeight: 1.4 }}>
            Anyone with this code can run the mission. Open the link on the other browser,
            or type the code on its wait screen.
          </span>
          <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 18, letterSpacing: "0.2em", textAlign: "center" }}>
            {code}
          </span>
          <button onClick={copyLink} style={{ ...button, color: copied ? "#22c55e" : palette.gray.light1 }}>
            {copied ? "Link copied" : "Copy link"}
          </button>
        </div>
      )}
    </span>
  );
}

function formatRemaining(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function NavBar() {
  const pathname = usePathname();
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
  const [confirming, setConfirming] = useState(false);
  const [completeError, setCompleteError] = useState(null);
  const closeConfirm = () => {
    setConfirming(false);
    setCompleteError(null);
  };
  const handleComplete = async () => {
    if (completing || !active) return;
    setCompleting(true);
    setCompleteError(null);
    try {
      await completeMission();
      setConfirming(false);
    } catch (err) {
      setCompleteError(err.message);
    } finally {
      setCompleting(false);
    }
  };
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
            {active.resume_code && <ShareAccess code={active.resume_code} />}
            <button
              onClick={() => setConfirming(true)}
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
        {showJoinMesh && <JoinMeshModal />}
        <InfoWizard tooltipText="About this demo" iconGlyph="Wizard" />
      </div>

      <ConfirmDialog
        open={confirming && !!active}
        title={`Complete “${active?.name ?? ""}”?`}
        confirmLabel="Complete mission"
        busyLabel="Completing…"
        busy={completing}
        error={completeError}
        onConfirm={handleComplete}
        onCancel={closeConfirm}
      >
        The mission becomes read-only: no more chat, markers or AI, and the
        recorder stops. You can still replay it afterwards.
      </ConfirmDialog>
    </nav>
  );
}
