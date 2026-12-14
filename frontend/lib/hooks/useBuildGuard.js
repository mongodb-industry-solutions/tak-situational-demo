"use client";

import { useEffect } from "react";

const CHECK_MS = 30000;

// Reload a tab that is still running an older build.
//
// The dashboard is a single page that people leave open, so after a deploy it
// keeps running the code it loaded — against a backend that has moved on. A
// reload is safe at any point: the mission and the devices live on the server.
export function useBuildGuard() {
  useEffect(() => {
    let loaded = null;
    const check = async () => {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        const { id } = await res.json();
        if (!id) return;
        if (loaded === null) loaded = id;
        else if (id !== loaded) window.location.reload();
      } catch {
        // The server is restarting. The next check decides.
      }
    };
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, []);
}
