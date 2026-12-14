"use client";

import { useState } from "react";
import Link from "next/link";
import ConfirmDialog from "@/components/ConfirmDialog/ConfirmDialog";
import { palette } from "@leafygreen-ui/palette";
import { useMission } from "@/lib/hooks/useMission";
import { useMissionList } from "./useMissionList";
import { formatDateTime, formatDuration } from "@/lib/missionFormat";

function StatusBadge({ status }) {
  const live = status === "active";
  const color = live ? "#22c55e" : palette.gray.base;
  return (
    <span style={{
      color,
      border: `1px solid ${color}`,
      borderRadius: 3,
      padding: "1px 6px",
      fontSize: 10,
      fontFamily: "monospace",
      fontWeight: 700,
      letterSpacing: "0.06em",
    }}>
      {live ? "LIVE" : "COMPLETED"}
    </span>
  );
}

export default function MissionList() {
  const { active } = useMission();
  const { missions, error, busyId, toggleFavorite, remove } = useMissionList();

  // Favorites float to the top; within each group the backend's newest-first
  // order is preserved (sort is stable in every browser we target).
  const ordered = missions
    ? [...missions].sort((a, b) => Number(b.favorite) - Number(a.favorite))
    : null;

  // The mission waiting on a yes or no, and why the last attempt failed.
  const [pending, setPending] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const handleDelete = (mission) => {
    setDeleteError(null);
    setPending(mission);
  };
  const confirmDelete = async () => {
    setDeleteError(null);
    try {
      await remove(pending);
      setPending(null);
    } catch (err) {
      setDeleteError(err.message);
    }
  };

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "24px" }}>
      <ConfirmDialog
        open={!!pending}
        title={`Delete “${pending?.name ?? ""}”?`}
        confirmLabel="Delete mission"
        busyLabel="Deleting…"
        danger
        busy={!!pending && busyId === pending._id}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setPending(null)}
      >
        This removes the mission, its recorded positions and its AI conversation.
        Chat, markers and photos synced from devices are not touched.
      </ConfirmDialog>
      <div style={{ maxWidth: 860, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>

        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <h1 style={{ color: palette.white, fontSize: 20, margin: 0 }}>Missions</h1>
          <Link href="/" style={{ color: "#22c55e", fontFamily: "monospace", fontSize: 12, textDecoration: "none" }}>
            ← Command center
          </Link>
        </div>

        {/* Loading a past mission is not available while one is running — the
            dashboard shows the live mission and nothing else. */}
        {active && (
          <div style={{
            background: "rgba(34,197,94,0.08)",
            border: "1px solid #166534",
            borderRadius: 6,
            padding: "10px 14px",
            color: palette.gray.light1,
            fontFamily: "monospace",
            fontSize: 12,
            lineHeight: 1.6,
          }}>
            ● <strong style={{ color: "#22c55e" }}>{active.name}</strong> is live.
            Past missions cannot be opened until it is completed.
          </div>
        )}

        {error && (
          <div style={{ color: palette.red.base, fontFamily: "monospace", fontSize: 12 }}>⚠ {error}</div>
        )}

        {ordered === null && (
          <div style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 12 }}>Loading…</div>
        )}

        {ordered?.length === 0 && (
          <div style={{ color: palette.gray.dark1, fontFamily: "monospace", fontSize: 12 }}>
            No missions yet.
          </div>
        )}

        {ordered?.map((m) => {
          const isActive = m.status === "active";
          const canOpen = !isActive && !active;
          const busy = busyId === m._id;
          return (
            <div
              key={m._id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                background: palette.gray.dark3,
                border: `1px solid ${palette.gray.dark2}`,
                borderRadius: 6,
                padding: "12px 14px",
                opacity: busy ? 0.6 : 1,
              }}
            >
              <button
                title={m.favorite ? "Remove from favorites" : "Add to favorites"}
                onClick={() => toggleFavorite(m)}
                disabled={busy}
                style={{
                  background: "none",
                  border: "none",
                  cursor: busy ? "default" : "pointer",
                  color: m.favorite ? "#facc15" : palette.gray.dark1,
                  fontSize: 16,
                  lineHeight: 1,
                  padding: 0,
                }}
              >
                {m.favorite ? "★" : "☆"}
              </button>

              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 13, fontWeight: 700 }}>
                    {m.name}
                  </span>
                  <StatusBadge status={m.status} />
                </div>
                <div style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 11 }}>
                  {formatDateTime(m.started_at_ms)}
                  {!isActive && ` · ${formatDuration(m.started_at_ms, m.completed_at_ms)}`}
                </div>
                {m.goal && (
                  <div style={{ color: palette.gray.dark1, fontFamily: "monospace", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.goal}
                  </div>
                )}
              </div>

              <Link
                href={isActive ? "/" : `/missions/${m._id}`}
                aria-disabled={!canOpen && !isActive}
                onClick={(e) => { if (!canOpen && !isActive) e.preventDefault(); }}
                style={{
                  border: `1px solid ${canOpen || isActive ? "#22c55e" : palette.gray.dark1}`,
                  borderRadius: 4,
                  color: canOpen || isActive ? "#22c55e" : palette.gray.dark1,
                  fontFamily: "monospace",
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "5px 12px",
                  textDecoration: "none",
                  flexShrink: 0,
                  cursor: canOpen || isActive ? "pointer" : "not-allowed",
                }}
              >
                {isActive ? "View live" : "Replay"}
              </Link>

              <button
                onClick={() => handleDelete(m)}
                disabled={busy || isActive}
                title={isActive ? "Complete the mission before deleting it" : "Delete mission"}
                style={{
                  background: "none",
                  border: `1px solid ${isActive ? palette.gray.dark2 : palette.red.dark2}`,
                  borderRadius: 4,
                  color: isActive ? palette.gray.dark1 : palette.red.base,
                  fontFamily: "monospace",
                  fontSize: 11,
                  padding: "5px 12px",
                  cursor: busy || isActive ? "not-allowed" : "pointer",
                  flexShrink: 0,
                }}
              >
                Delete
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
