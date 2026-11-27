"use client";

import Link from "next/link";
import NavBar from "@/components/NavBar/NavBar";
import { useFeatures } from "@/lib/hooks/useFeatures";
import Map from "@/components/Map/Map";
import ChatPanel from "@/components/ChatPanel/ChatPanel";
import NodeStatus from "@/components/NodeStatus/NodeStatus";
import AiChatPanel from "@/components/AiChatPanel/AiChatPanel";
import SimulatedDevices, { useSimCallsigns } from "@/components/SimulatedDevices/SimulatedDevices";
import { palette } from "@leafygreen-ui/palette";

// Standalone split view, kept for direct navigation. A simulated mission renders
// the same column inside the live dashboard instead — see app/page.js.
export default function SimulatePage() {
  const features = useFeatures();
  const simCallsigns = useSimCallsigns();

  // This view needs Genymotion PaaS instances that only exist in the internal
  // deployment, so it is gated on ENABLE_SIMULATE. The NavBar already hides the
  // link; this guards direct navigation to /simulate.
  if (features === null) return null;
  if (features.simulate !== true) {
    return (
      <main style={{ backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column" }}>
        <NavBar />
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 520, textAlign: "center", fontFamily: "monospace" }}>
            <p style={{ color: palette.yellow.base, fontSize: 13, fontWeight: 700, letterSpacing: "0.06em" }}>
              SIMULATE VIEW DISABLED
            </p>
            <p style={{ color: palette.gray.base, fontSize: 12, lineHeight: 1.6, marginTop: 12 }}>
              This view drives emulated ATAK devices, which this deployment is not
              configured for. Start a mission and pair a real device instead.
            </p>
            <Link href="/" style={{ color: "#22c55e", fontSize: 12, display: "inline-block", marginTop: 20 }}>
              ← Back to the command center
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main style={{ backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <NavBar />

      <div style={{ flex: 1, minHeight: 0, display: "flex", padding: "12px", gap: "16px", overflow: "hidden" }}>
        <SimulatedDevices />

        {/* RIGHT — command center, filtered to the configured devices */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", gap: "12px", overflow: "hidden" }}>
          <div style={{ width: 240, flexShrink: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <NodeStatus callsigns={simCallsigns} />
          </div>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ flex: 1, minHeight: 0, borderRadius: "6px", overflow: "hidden", position: "relative", zIndex: 0 }}>
              <Map callsigns={simCallsigns} />
            </div>
            <AiChatPanel callsigns={simCallsigns} />
          </div>
          <div style={{ width: 260, flexShrink: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <ChatPanel callsigns={simCallsigns} />
          </div>
        </div>
      </div>
    </main>
  );
}
