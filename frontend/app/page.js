"use client";

import NavBar from "@/components/NavBar/NavBar";
import Map from "@/components/Map/Map";
import ChatPanel from "@/components/ChatPanel/ChatPanel";
import NodeStatus from "@/components/NodeStatus/NodeStatus";
import AiChatPanel from "@/components/AiChatPanel/AiChatPanel";
import MissionWizard from "@/components/MissionWizard/MissionWizard";
import SimulatedDevices, { useSimCallsigns } from "@/components/SimulatedDevices/SimulatedDevices";
import { useMission } from "@/lib/hooks/useMission";
import { useCommandLocation } from "@/lib/hooks/useCommandLocation";
import { palette } from "@leafygreen-ui/palette";

export default function Home() {
  const { active, loaded } = useMission();
  const simCallsigns = useSimCallsigns();
  // Chosen once, when the mission started. A simulated mission gets the device
  // screens beside the dashboard and its panels show only those devices.
  const simulated = active?.mode === "simulated";
  const callsigns = simulated ? simCallsigns : undefined;
  // Simulated devices start where the command center is. Null on the local run,
  // where the browser refuses geolocation, and the devices fall back to a preset.
  const origin = useCommandLocation();

  return (
    <main style={{ backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <NavBar />

      {/* The dashboard is always scoped to one mission, so with none running
          there is nothing meaningful to render — the wizard is the gate. Every
          panel below reads its mission scope from context. */}
      {!loaded ? (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: palette.gray.dark1, fontFamily: "monospace", fontSize: 12 }}>
          Loading mission state…
        </div>
      ) : !active ? (
        <MissionWizard />
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: "flex", padding: "12px", gap: "12px", overflow: "hidden" }}>

          {simulated && <SimulatedDevices origin={origin} />}

          {/* LEFT — 260px, scrollable node panel */}
          <div style={{ width: 260, flexShrink: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <NodeStatus callsigns={callsigns} />
          </div>

          {/* CENTRE — flex-1, map + AI chat stacked */}
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ flex: 1, minHeight: 0, borderRadius: "6px", overflow: "hidden", position: "relative", zIndex: 0 }}>
              <Map callsigns={callsigns} center={active?.device_starts?.alpha ?? origin} />
            </div>
            <AiChatPanel callsigns={callsigns} />
          </div>

          {/* RIGHT — 280px, unified comms */}
          <div style={{ width: 280, flexShrink: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <ChatPanel callsigns={callsigns} />
          </div>

        </div>
      )}
    </main>
  );
}
