"use client";

import { useCallback } from "react";
import { usePolling } from "@/lib/hooks/usePolling";
import { filterByCallsign } from "@/lib/filterByCallsign";
import { useMissionScopeId, missionQuery } from "@/lib/hooks/useMission";

export function useFilePanel(callsigns) {
  const missionId = useMissionScopeId();
  const qs = missionQuery(missionId);

  const fetchFiles = useCallback(async () => {
    const res = await fetch(`/api/files${qs}`);
    if (!res.ok) throw new Error("Failed to fetch files");
    return res.json();
  }, [qs]);

  const { data: files, loading, refresh } = usePolling(fetchFiles, 2000);

  const deleteFile = useCallback(async (fileId) => {
    const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete file");
    refresh();
  }, [refresh]);

  return { files: filterByCallsign(files, callsigns), loading, deleteFile };
}
