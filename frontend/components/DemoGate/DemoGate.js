"use client";

import { useEffect, useState } from "react";
import { palette } from "@leafygreen-ui/palette";
import { useMission } from "@/lib/hooks/useMission";

function remaining(locked, now) {
  const end = (locked.started_at_ms ?? 0) + (locked.max_duration_ms ?? 0);
  const ms = Math.max(0, end - now);
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// Where single-session mode is on, one browser runs the demo at a time. Anyone
// else gets this in place of the app until the mission ends. The mission poll
// in useMission lifts it without a reload.
export default function DemoGate({ children }) {
  const { locked, resumeMission } = useMission();
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await resumeMission(code);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!locked) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [locked]);

  if (!locked) return children;

  return (
    <main style={{
      backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column",
      alignItems: "center", justifyContent: "center", gap: 14, padding: 24, textAlign: "center",
    }}>
      <span style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 11, fontWeight: 700, letterSpacing: "0.14em" }}>
        ● ONGOING DEMO
      </span>
      <h1 style={{ color: palette.white, fontSize: 26, fontWeight: 700, margin: 0 }}>
        Please wait to use the app
      </h1>
      <p style={{ color: palette.gray.light1, fontSize: 14, maxWidth: 460, margin: 0, lineHeight: 1.5 }}>
        Someone is running a demo right now, and it can only be used by one person at a time.
        This page opens on its own as soon as it ends.
      </p>
      <span style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 12 }}>
        ends in at most {remaining(locked, now)}
      </span>

      {/* For the presenter on a second browser, or someone they hand over to. */}
      <form onSubmit={submit} style={{ marginTop: 22, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
        <label htmlFor="resume-code" style={{ color: palette.gray.base, fontSize: 12 }}>
          Running this demo? Enter its resume code.
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            id="resume-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            spellCheck={false}
            maxLength={12}
            style={{
              backgroundColor: palette.gray.dark3, border: `1px solid ${palette.gray.dark1}`, borderRadius: 6,
              color: palette.white, fontFamily: "monospace", fontSize: 14, letterSpacing: "0.18em",
              padding: "7px 10px", width: 150, textAlign: "center",
            }}
          />
          <button
            type="submit"
            disabled={busy || !code.trim()}
            style={{
              backgroundColor: "#166534", border: "1px solid #22c55e", borderRadius: 6,
              color: palette.white, fontFamily: "monospace", fontSize: 12, fontWeight: 700,
              padding: "7px 14px", cursor: busy || !code.trim() ? "default" : "pointer",
              opacity: busy || !code.trim() ? 0.5 : 1,
            }}
          >
            {busy ? "Checking…" : "Resume"}
          </button>
        </div>
        {error && (
          <span role="alert" style={{ color: palette.red.light1, fontSize: 12 }}>{error}</span>
        )}
      </form>
    </main>
  );
}
