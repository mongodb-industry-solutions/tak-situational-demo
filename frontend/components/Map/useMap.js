"use client";

import { useCallback } from "react";
import { usePolling } from "@/lib/hooks/usePolling";
import { filterByCallsign } from "@/lib/filterByCallsign";
import { useMissionScopeId, missionQuery } from "@/lib/hooks/useMission";

export function isStale(doc) {
  if (!doc.o) return false;
  return Date.now() > doc.o;
}

export function useMap(callsigns) {
  // Every read is scoped to the mission the operator is looking at. `qs` is a
  // string so it is a stable dependency — a mission change restarts the polls.
  const missionId = useMissionScopeId();
  const qs = missionQuery(missionId);

  const fetchTracks = useCallback(async () => {
    const res = await fetch(`/api/tracks${qs}`);
    if (!res.ok) throw new Error("Failed to fetch tracks");
    return res.json();
  }, [qs]);

  const fetchMapitems = useCallback(async () => {
    const res = await fetch(`/api/mapitems${qs}`);
    if (!res.ok) throw new Error("Failed to fetch mapitems");
    return res.json();
  }, [qs]);

  const fetchAlerts = useCallback(async () => {
    const res = await fetch(`/api/alerts${qs}`);
    if (!res.ok) throw new Error("Failed to fetch alerts");
    return res.json();
  }, [qs]);

  const fetchFiles = useCallback(async () => {
    const res = await fetch(`/api/files${qs}`);
    if (!res.ok) throw new Error("Failed to fetch files");
    return res.json();
  }, [qs]);

  const { data: tracks, loading: tracksLoading } = usePolling(fetchTracks, 2000);
  const { data: mapitems, loading: mapitemsLoading } = usePolling(fetchMapitems, 2000);
  const { data: alerts } = usePolling(fetchAlerts, 2000);
  const { data: photoFiles } = usePolling(fetchFiles, 5000);

  const placeMarker = useCallback(async (lat, lon, label, markerType) => {
    const res = await fetch("/api/mapitems", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat, lon, label, marker_type: markerType }),
    });
    if (!res.ok) throw new Error("Failed to place marker");
    return res.json();
  }, []);

  const deleteMarker = useCallback(async (id) => {
    const res = await fetch(`/api/mapitems?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete marker");
    return res.json();
  }, []);

  return {
    tracks: filterByCallsign(tracks, callsigns),
    mapitems: filterByCallsign(mapitems, callsigns),
    alerts: filterByCallsign(alerts, callsigns),
    photoFiles: filterByCallsign(photoFiles, callsigns),
    loading: tracksLoading || mapitemsLoading,
    placeMarker,
    deleteMarker,
  };
}
