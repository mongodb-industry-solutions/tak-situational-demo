"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePolling } from "@/lib/hooks/usePolling";
import { filterByCallsign } from "@/lib/filterByCallsign";
import { useMissionScopeId, missionQuery } from "@/lib/hooks/useMission";

export function useChatPanel(callsigns) {
  const bottomRef = useRef(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // Sends are rejected with a 409 once a mission is complete (or before one is
  // started). Surfacing the backend's reason is the difference between "the
  // demo is broken" and "this mission is closed".
  const [sendError, setSendError] = useState(null);

  const missionId = useMissionScopeId();
  const qs = missionQuery(missionId);

  const fetchChat = useCallback(async () => {
    const res = await fetch(`/api/chat${qs}`);
    if (!res.ok) throw new Error("Failed to fetch chat");
    return res.json();
  }, [qs]);

  const { data: messages, loading } = usePolling(fetchChat, 2000);

  useEffect(() => {
    if (bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  const post = useCallback(async (msg) => {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msg }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.detail || "Failed to send message");
    }
  }, []);

  const sendMessage = useCallback(async () => {
    const msg = draft.trim();
    if (!msg || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await post(msg);
      setDraft("");
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }, [draft, sending, post]);

  const sendQuick = useCallback(async (text) => {
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await post(text);
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }, [sending, post]);

  return {
    messages: filterByCallsign(messages, callsigns),
    loading,
    bottomRef,
    draft,
    setDraft,
    sending,
    sendError,
    sendMessage,
    sendQuick,
  };
}
