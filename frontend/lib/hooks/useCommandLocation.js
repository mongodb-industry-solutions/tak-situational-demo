"use client";

import { useEffect, useState } from "react";

// Where the command center is, from the browser. Works on the deployed HTTPS
// origin; plain http://localhost refuses, which is why callers keep a fallback.
// Asked once per page load — a demo doesn't move the laptop mid-mission.
let cached = undefined;
let pending = null;

function locate() {
  if (cached !== undefined) return Promise.resolve(cached);
  if (pending) return pending;
  pending = new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      cached = null;
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        cached = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        resolve(cached);
      },
      () => {
        cached = null;
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
    );
  });
  return pending;
}

// The command center's location for a one-off decision, such as where a new
// mission's devices start. Gives up after `waitMs` — a permission prompt left
// unanswered would otherwise hold the caller forever — but a late answer is
// still cached for the hook below.
export function commandLocation(waitMs = 3000) {
  return Promise.race([
    locate(),
    new Promise((resolve) => setTimeout(() => resolve(null), waitMs)),
  ]);
}

export function useCommandLocation() {
  const [location, setLocation] = useState(cached === undefined ? null : cached);
  useEffect(() => {
    let cancelled = false;
    locate().then((loc) => {
      if (!cancelled) setLocation(loc);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return location;
}
