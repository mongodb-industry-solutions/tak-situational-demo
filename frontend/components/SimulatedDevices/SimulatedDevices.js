"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import GpsControl, { GPS_PRESETS } from "@/components/GpsControl/GpsControl";
import { useFeatures } from "@/lib/hooks/useFeatures";
import { palette } from "@leafygreen-ui/palette";

const GenymotionEmulator = dynamic(
  () => import("@/components/GenymotionEmulator/GenymotionEmulator"),
  { ssr: false, loading: () => <DeviceSkeleton /> }
);

// Both devices start in the same area, a few hundred metres apart, so they read
// as one team. The preset is the fallback; a simulated mission overrides it with
// the command center's own location once the browser can provide one.
const ALPHA_START = GPS_PRESETS[0];
const BRAVO_START = {
  label: GPS_PRESETS[0].label,
  lat: GPS_PRESETS[0].lat + 0.004,
  lng: GPS_PRESETS[0].lng + 0.004,
};

// Every device this view knows how to drive. Which ones actually render comes
// from the backend (/api/features → simulateDevices): only devices with a
// configured Genymotion host and token.
const DEVICE_CONFIG = {
  alpha: { callsign: "ALPHA", title: "FIELD DEVICE — ALPHA", preset: ALPHA_START },
  bravo: { callsign: "BRAVO", title: "FIELD DEVICE — BRAVO", preset: BRAVO_START },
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
  const features = useFeatures();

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

  const presetFor = (d) => {
    const base = DEVICE_CONFIG[d].preset;
    if (!origin) return base;
    // Keep the two devices apart even when they share an origin, or they stack
    // on one coordinate and read as a single unit.
    const spread = d === "bravo" ? 0.004 : 0;
    return { label: "Command center", lat: origin.lat + spread, lng: origin.lng + spread };
  };

  return (
    <div style={{
      width: 620, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12,
      minHeight: 0, paddingRight: 16, borderRight: `1px solid ${palette.gray.dark2}`,
    }}>
      <button
        onClick={() => setStartSignal((s) => s + 1)}
        style={{
          backgroundColor: "#166534", border: "1px solid #22c55e", borderRadius: 6, color: palette.white,
          fontFamily: "monospace", fontSize: 13, fontWeight: 700, padding: "8px 12px", cursor: "pointer",
          letterSpacing: "0.05em", flexShrink: 0,
        }}
      >
        ▶ START SIMULATION
      </button>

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
            <GpsControl label={cfg.callsign} renderer={renderers[d] ?? null} preset={presetFor(d)} />
          </div>
        );
      })}
    </div>
  );
}

// The callsigns a simulated mission's panels should be filtered to. Derived from
// the same device list the column renders, so a deployment with one device
// doesn't show panels waiting for a second that can never connect.
export function useSimCallsigns() {
  const features = useFeatures();
  return useMemo(
    () =>
      (features?.simulateDevices ?? [])
        .filter((d) => DEVICE_CONFIG[d])
        .map((d) => DEVICE_CONFIG[d].callsign),
    [features]
  );
}
