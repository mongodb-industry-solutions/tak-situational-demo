"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import GpsControl from "@/components/GpsControl/GpsControl";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { useMission } from "@/lib/hooks/useMission";
import { deviceStart } from "@/lib/deviceStart";
import { palette } from "@leafygreen-ui/palette";

const GenymotionEmulator = dynamic(
  () => import("@/components/GenymotionEmulator/GenymotionEmulator"),
  { ssr: false, loading: () => <DeviceSkeleton /> }
);

// Every device this view knows how to drive. Which ones actually render comes
// from the backend (/api/features → simulateDevices): only devices with a
// configured Genymotion host and token.
const DEVICE_CONFIG = {
  alpha: { callsign: "ALPHA", title: "FIELD DEVICE — ALPHA" },
  bravo: { callsign: "BRAVO", title: "FIELD DEVICE — BRAVO" },
};

function DeviceSkeleton() {
  return (
    <div style={{
      flex: 1, minHeight: 0, backgroundColor: "#1a1a1a", borderRadius: 12,
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <span style={{ color: palette.gray.dark1, fontFamily: "monospace", fontSize: 11 }}>Loading…</span>
    </div>
  );
}

// The left-hand column of a simulated mission: the emulated device screens and
// the controls that move them. `origin`, when given, replaces the preset so the
// devices start where the command center is.
export default function SimulatedDevices({ origin = null }) {
  const [renderers, setRenderers] = useState({});
  const [startSignal, setStartSignal] = useState(0);
  // A simulated mission boots its devices itself — there is no separate start
  // step. Once, on mount: a reload must not restart them.
  useEffect(() => {
    setStartSignal(1);
  }, []);
  // Each device's own movement pattern, and its live position so "approach
  // nearest" has something to aim at.
  const [patterns, setPatterns] = useState({});
  const [positions, setPositions] = useState({});
  const features = useFeatures();
  const { active } = useMission();

  // Where each device was when this page loaded, by callsign. A page opened
  // partway through a mission — a reload, or a second browser joining — must
  // pick the devices up where they are, not send them back to the start.
  const [lastKnown, setLastKnown] = useState(null);
  const missionId = active?._id;
  useEffect(() => {
    if (!missionId) return;
    let cancelled = false;
    fetch(`/api/tracks?mission_id=${encodeURIComponent(missionId)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .catch(() => [])
      .then((tracks) => {
        if (cancelled) return;
        const byCallsign = {};
        for (const t of tracks) {
          if (t.j != null && t.l != null) byCallsign[t.e || t.c] = { lat: t.j, lng: t.l };
        }
        setLastKnown(byCallsign);
      });
    return () => {
      cancelled = true;
    };
  }, [missionId]);

  const devices = useMemo(
    () => (features?.simulateDevices ?? []).filter((d) => DEVICE_CONFIG[d]),
    [features]
  );
  const onReadyByDevice = useMemo(
    () =>
      Object.fromEntries(
        Object.keys(DEVICE_CONFIG).map((d) => [d, (r) => setRenderers((prev) => ({ ...prev, [d]: r }))])
      ),
    []
  );

  // The mission records where each device starts, and the backend has already
  // put it there. A mission from before that was recorded falls back to working
  // it out here, which is also what places the device.
  const startFor = (d) => {
    const recorded = active?.device_starts?.[d];
    return recorded ? { label: "Mission start", ...recorded } : deviceStart(d, origin);
  };
  const placedByBackend = (d) =>
    !!active?.device_starts?.[d] && active?.device_prep?.[d]?.state !== "failed";

  return (
    <div style={{
      width: 620, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12,
      minHeight: 0, paddingRight: 16, borderRight: `1px solid ${palette.gray.dark2}`,
    }}>
      {devices.map((d) => {
        const cfg = DEVICE_CONFIG[d];
        return (
          <div key={d} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            <GenymotionEmulator
              label={d}
              title={cfg.title}
              fluid
              startSignal={startSignal}
              onReady={onReadyByDevice[d]}
            />
            <GpsControl
              label={cfg.callsign}
              renderer={renderers[d] ?? null}
              preset={startFor(d)}
              placed={placedByBackend(d)}
              current={lastKnown?.[cfg.callsign] ?? null}
              pattern={patterns[d] ?? "wander"}
              onPattern={(next) => setPatterns((prev) => ({ ...prev, [d]: next }))}
              others={devices.filter((o) => o !== d).map((o) => positions[o]).filter(Boolean)}
              onPosition={(pos) => setPositions((prev) => ({ ...prev, [d]: pos }))}
            />
          </div>
        );
      })}
    </div>
  );
}

// What the command center itself writes as: chat is authored by the callsign,
// markers by the UID. Both must be allowed or the dashboard hides its own
// messages and markers.
const COMMAND_IDENTITIES = ["COMMAND", "COMMAND-VEHICLE"];

// The callsigns a simulated mission's panels should be filtered to. Derived from
// the same device list the column renders, so a deployment with one device
// doesn't show panels waiting for a second that can never connect.
export function useSimCallsigns() {
  const features = useFeatures();
  return useMemo(
    () => [
      ...(features?.simulateDevices ?? [])
        .filter((d) => DEVICE_CONFIG[d])
        .map((d) => DEVICE_CONFIG[d].callsign),
      ...COMMAND_IDENTITIES,
    ],
    [features]
  );
}
