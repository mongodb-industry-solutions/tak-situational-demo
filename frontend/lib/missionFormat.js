// Shared time formatting for the mission list and the replay player.

export function formatDateTime(ms) {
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

export function formatClock(ms) {
  if (!ms) return "--:--:--";
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  } catch {
    return "--:--:--";
  }
}

// Elapsed time between two epoch-millis values, e.g. "1h 04m", "4m 12s", "37s".
export function formatDuration(startMs, endMs) {
  if (!startMs || !endMs) return "—";
  const secs = Math.max(0, Math.round((endMs - startMs) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

// mm:ss within a replay, where `elapsed` is ms since the mission started.
export function formatOffset(elapsed) {
  const secs = Math.max(0, Math.floor(elapsed / 1000));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
