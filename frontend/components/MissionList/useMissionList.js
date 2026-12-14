"use client";

import { useCallback, useEffect, useState } from "react";

export function useMissionList() {
  const [missions, setMissions] = useState(null);
  const [error, setError] = useState(null);
  // The mission id with an in-flight favorite/delete, so its row can show it.
  const [busyId, setBusyId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/missions", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load missions");
      setMissions(await res.json());
      setError(null);
    } catch (err) {
      setError(err.message);
      setMissions([]);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const toggleFavorite = useCallback(async (mission) => {
    const next = !mission.favorite;
    setBusyId(mission._id);
    try {
      const res = await fetch(`/api/missions/${mission._id}/favorite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ favorite: next }),
      });
      if (!res.ok) throw new Error("Failed to update favorite");
      setMissions((prev) =>
        (prev ?? []).map((m) => (m._id === mission._id ? { ...m, favorite: next } : m))
      );
    } finally {
      setBusyId(null);
    }
  }, []);

  const remove = useCallback(async (mission) => {
    setBusyId(mission._id);
    try {
      const res = await fetch(`/api/missions/${mission._id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.detail || "Failed to delete mission");
      }
      setMissions((prev) => (prev ?? []).filter((m) => m._id !== mission._id));
    } finally {
      setBusyId(null);
    }
  }, []);

  return { missions, error, busyId, refresh, toggleFavorite, remove };
}
