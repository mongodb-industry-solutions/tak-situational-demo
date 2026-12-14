"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { getSessionId, sessionQuery } from "@/lib/session";

// Mission state for the whole dashboard.
//
// The dashboard is mission-scoped: an operator is always looking at exactly one
// mission — the live one, or a past one being replayed. This provider owns the
// *active* mission (there is at most one, enforced by the backend) and hands
// its id to the data hooks, which pass it to the scoped read endpoints.
//
// It deliberately does not hold "which past mission am I replaying" — that is a
// property of the route (/missions/[id]), so a replay is a link you can share
// and refresh, not invisible component state.
const MissionContext = createContext(null);

const POLL_MS = 5000;
// Well inside the idle limit, so a present operator never trips it, and frequent
// enough that closing the tab ends the mission promptly.
const HEARTBEAT_MS = 30000;

export function MissionProvider({ children }) {
  const [active, setActive] = useState(null);
  // null = not determined yet. Pages wait for this rather than flashing the
  // wizard at someone who does in fact have a mission running.
  const [loaded, setLoaded] = useState(false);
  // Set while another browser's mission is running and this deployment allows
  // one operator at a time. Carries only what the wait screen shows.
  const [locked, setLocked] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/missions/active${sessionQuery()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`active mission: ${res.status}`);
      const data = (await res.json()) ?? null;
      setLocked(data?.locked ? data : null);
      setActive(data?.locked ? null : data);
    } catch {
      // Keep whatever we last knew. A transient backend blip during a rollout
      // must not make a running mission look like it disappeared.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  // Presence. Device traffic does not keep a mission alive, so the open page has
  // to say so itself. Stops the moment the mission ends, which is what lets the
  // idle limit fire after the tab is closed.
  useEffect(() => {
    const missionId = active?._id;
    if (!missionId) return;
    const beat = () => {
      fetch(`/api/missions/${missionId}/heartbeat${sessionQuery()}`, { method: "POST" }).catch(() => {});
    };
    beat();
    const id = setInterval(beat, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [active?._id]);

  const startMission = useCallback(async ({ name, description, goal, mode, deviceStarts }) => {
    const res = await fetch("/api/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, goal, mode, device_starts: deviceStarts, session: getSessionId() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.detail || data?.error || "Failed to start the mission");
    }
    setActive(data);
    return data;
  }, []);

  // Join the running mission from a browser that did not start it, using the
  // code its presenter shared. Where one operator at a time is enforced, this
  // is how a presenter moves to another browser or lets a colleague in.
  const resumeMission = useCallback(async (code) => {
    const res = await fetch("/api/missions/resume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, session: getSessionId() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.detail || "That code did not work.");
    }
    setLocked(null);
    setActive(data);
    return data;
  }, []);

  // A resume link carries the code as ?resume=. Use it once, then drop it from
  // the address bar so it is not left on screen or in a later screenshot.
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("resume");
    if (!code) return;
    url.searchParams.delete("resume");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    resumeMission(code).catch(() => {});
  }, [resumeMission]);

  const completeMission = useCallback(async () => {
    if (!active) return;
    const res = await fetch(`/api/missions/${active._id}/complete${sessionQuery()}`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.detail || data?.error || "Failed to complete the mission");
    }
    setActive(null);
    return data;
  }, [active]);

  const value = {
    active,
    loaded,
    locked,
    missionId: active?._id ?? null,
    refresh,
    startMission,
    resumeMission,
    completeMission,
  };

  return <MissionContext.Provider value={value}>{children}</MissionContext.Provider>;
}

export function useMission() {
  return useContext(MissionContext);
}

// The id the data hooks scope their reads to. Null when no mission is active.
export function useMissionScopeId() {
  return useContext(MissionContext)?.missionId ?? null;
}

// Build the `?mission_id=` suffix for a scoped fetch, or "" when unscoped.
export function missionQuery(missionId) {
  return missionId ? `?mission_id=${encodeURIComponent(missionId)}` : "";
}
