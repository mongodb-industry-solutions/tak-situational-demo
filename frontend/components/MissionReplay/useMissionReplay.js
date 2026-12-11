"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Replays a completed mission like a video: one clock, `t`, scrubs through the
// mission window, and every panel is derived from what had happened by then.
//
// The whole timeline is fetched up front (GET /api/missions/{id}/timeline) so
// scrubbing is instant and needs no further requests.
const TICK_MS = 100;
export const REPLAY_SPEEDS = [1, 2, 4, 8, 16];

// Docs are sorted by `b` ascending, so a scan can stop at the first future
// event. `visible` collects the last state of each id up to `t`.
function collectById(events, t, { skipTombstones = true } = {}) {
  const byId = new Map();
  for (const ev of events ?? []) {
    if (ev.b > t) break;
    byId.set(ev._id, ev);
  }
  return [...byId.values()].filter((ev) => !(skipTombstones && ev._r === true));
}

// Where playback begins: the moment the first unit entered the mission. Before
// that a mission is only waiting — for devices to boot, or for someone to pair
// — and replaying it is dead air. Anything said or placed during the wait is
// already on screen when playback starts. A mission no unit ever joined starts
// at its own start.
//
// A simulated device reports its position while it is still being set up,
// behind a cover. It has entered the mission when that setup finishes.
function replayStart(timeline) {
  const began = timeline?.started_at_ms ?? 0;
  const first = timeline?.samples?.[0]?.b;
  if (first == null) return began;
  const ready = Object.values(timeline?.mission?.device_prep ?? {})
    .map((d) => d?.at_ms)
    .filter(Boolean);
  const shown = ready.length ? Math.min(...ready) : first;
  const start = Math.max(began, first, shown);
  const end = timeline?.completed_at_ms;
  return end ? Math.min(start, end) : start;
}

function collectList(events, t, { skipTombstones = true } = {}) {
  return (events ?? []).filter((ev) => ev.b <= t && !(skipTombstones && ev._r === true));
}

export function useMissionReplay(missionId) {
  const [timeline, setTimeline] = useState(null);
  const [error, setError] = useState(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/missions/${missionId}/timeline`, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load the mission timeline");
        const data = await res.json();
        if (cancelled) return;
        setTimeline(data);
        setT(replayStart(data));
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [missionId]);

  const start = replayStart(timeline);
  const end = Math.max(start, timeline?.completed_at_ms ?? start);
  const duration = Math.max(0, end - start);

  // Playback clock. Advancing by real elapsed time (rather than a fixed step)
  // keeps the replay honest even if a tick is late.
  const lastRef = useRef(null);
  useEffect(() => {
    if (!playing) {
      lastRef.current = null;
      return;
    }
    const id = setInterval(() => {
      const now = Date.now();
      const dt = lastRef.current == null ? 0 : now - lastRef.current;
      lastRef.current = now;
      setT((prev) => Math.min(end, prev + dt * speed));
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playing, speed, end]);

  // Stop at the end of the window.
  useEffect(() => {
    if (playing && t >= end) setPlaying(false);
  }, [playing, t, end]);

  const play = useCallback(() => {
    setT((prev) => (prev >= end ? start : prev));
    setPlaying(true);
  }, [end, start]);

  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => (playing ? pause() : play()), [playing, play, pause]);
  const seek = useCallback((ms) => {
    setT(Math.max(start, Math.min(end, ms)));
  }, [start, end]);
  const restart = useCallback(() => {
    setT(start);
    setPlaying(true);
  }, [start]);

  // The world as of `t`. Rebuilt on every clock tick; the datasets are a demo
  // mission, so a linear scan is cheaper than the bookkeeping of an index.
  const frame = useMemo(() => {
    if (!timeline) return null;
    const { samples = [], events = {}, ai } = timeline;

    const latest = new Map();
    for (const s of samples) {
      if (s.b > t) break;
      latest.set(s.uid, s);
    }
    const tracks = [...latest.values()].map((s) => ({
      _id: s.uid,
      c: s.callsign,
      e: s.callsign,
      d: s.device_uid,
      j: s.j,
      l: s.l,
      w: s.w,
      o: s.o,
      b: s.b,
      r1: s.r1,
      r2: s.r2,
      i: s.i,
      h: s.h,
    }));

    return {
      tracks,
      mapitems: collectById(events.mapitem, t),
      alerts: collectList(events.alert, t).filter((a) => a.w !== "b-a-o-can"),
      files: collectList(events.file, t),
      chat: collectList(events.chat, t),
      // AI turns carry ts_ms; anything from before that field existed is shown
      // from the start rather than dropped.
      ai: (ai?.messages ?? []).filter((m) => m.ts_ms == null || m.ts_ms <= t),
    };
  }, [timeline, t]);

  const elapsed = Math.max(0, t - start);

  return {
    timeline,
    error,
    t,
    start,
    end,
    duration,
    elapsed,
    playing,
    speed,
    setSpeed,
    play,
    pause,
    toggle,
    seek,
    restart,
    frame,
  };
}
