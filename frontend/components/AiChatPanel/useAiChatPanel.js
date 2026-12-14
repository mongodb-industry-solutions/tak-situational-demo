"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMissionScopeId } from "@/lib/hooks/useMission";

// How often to re-check while the model is downloading or the backend is
// unreachable. Both are transient on a freshly started stack.
const WARMING_POLL_MS = 15000;
const UNREACHABLE_RETRY_MS = 10000;

// `callsigns` (optional) scopes the agent's data tools to those units, the
// same way filterByCallsign scopes the map, node list and chat. Omit it on the
// command center to let the AI see everything in the mission.
//
// The conversation itself belongs to the mission: the backend stores it under
// the mission's own session id, and this hook clears the transcript when the
// mission changes so one operation's history never bleeds into the next.
export function useAiChatPanel(callsigns = null, { missionId: missionIdOverride = null, onMoment = null } = {}) {
  const scopeId = useMissionScopeId();
  // The replay view names its mission, because there is no active one. Everywhere
  // else the panel follows whatever mission is live.
  const missionId = missionIdOverride ?? scopeId;
  const [messages, setMessages] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [draft, setDraft] = useState("");
  // null = still checking. The panel renders nothing until we know, so it
  // doesn't flash in on deployments that have no LLM configured at all.
  const [status, setStatus] = useState(null);
  const bottomRef = useRef(null);

  // Stable key for the scope, so a new array literal on every render doesn't
  // look like a scope change.
  const scopeKey = useMemo(
    () => (callsigns && callsigns.length ? [...callsigns].sort().join(",") : ""),
    [callsigns]
  );

  const conversationKey = `${missionId ?? "none"}|${scopeKey}`;
  useEffect(() => {
    setMessages([]);
  }, [conversationKey]);

  // Is there an LLM backend, and is it ready? Keep checking while the answer is
  // transient:
  //   • enabled but not ready → the model is still downloading
  //   • unreachable           → the backend or proxy is down/rolling out
  // A definite "disabled" (no LLM configured) stops polling. A transport
  // failure must NOT be treated as disabled, or one failed request during a
  // rollout would hide the panel until a manual reload.
  useEffect(() => {
    let cancelled = false;
    let timer;
    const retry = (ms) => {
      if (!cancelled) timer = setTimeout(check, ms);
    };

    async function check() {
      let data = null;
      try {
        const res = await fetch("/api/systemai/status", { cache: "no-store" });
        data = await res.json().catch(() => null);
        if (!res.ok || !data || data.unreachable) data = null;
      } catch {
        data = null;
      }
      if (cancelled) return;

      if (data === null) {
        // Keep whatever we last knew (null on first load = stay hidden).
        retry(UNREACHABLE_RETRY_MS);
        return;
      }
      setStatus(data);
      if (data.enabled && data.ready === false) retry(WARMING_POLL_MS);
    }

    check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking]);

  // Submitting is only meaningful once the backend has said it's ready; while
  // warming up the request would just 503.
  const canSend = status?.enabled === true && status?.ready !== false;

  const sendMessage = useCallback(async () => {
    const msg = draft.trim();
    if (!msg || thinking || !canSend) return;

    setDraft("");
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: msg, ts: Date.now() },
    ]);
    setThinking(true);

    try {
      const res = await fetch("/api/systemai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          msg,
          ...(scopeKey ? { callsigns: scopeKey.split(",") } : {}),
          ...(missionIdOverride ? { mission_id: missionIdOverride } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Surface the backend's reason (e.g. "model is still downloading", or
        // "no active mission") rather than a generic failure.
        throw new Error(data?.detail || data?.error || `Request failed (${res.status})`);
      }
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "ai", text: data.reply, ts: Date.now() },
      ]);
      // A replay question that names a moment seeks the player there. The live
      // view passes no handler, so this is a no-op for it.
      if (data.moment?.t != null) onMoment?.(data.moment);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "ai",
          text: `LEAFY-AI OFFLINE — ${err.message || "connection error."}`,
          ts: Date.now(),
        },
      ]);
    } finally {
      setThinking(false);
    }
  }, [draft, thinking, canSend, scopeKey, missionIdOverride, onMoment]);

  return { messages, thinking, draft, setDraft, sendMessage, bottomRef, status, canSend };
}
