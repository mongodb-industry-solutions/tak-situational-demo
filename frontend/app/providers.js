"use client";

import LeafyGreenProvider from "@leafygreen-ui/leafygreen-provider";
import { MissionProvider } from "@/lib/hooks/useMission";
import { useBuildGuard } from "@/lib/hooks/useBuildGuard";
import DemoGate from "@/components/DemoGate/DemoGate";

export function Providers({ children }) {
  useBuildGuard();
  return (
    <LeafyGreenProvider>
      {/* Mission state is app-wide: the dashboard is always scoped to one
          mission (live or replayed). See lib/hooks/useMission.js. */}
      <MissionProvider>
        <DemoGate>{children}</DemoGate>
      </MissionProvider>
    </LeafyGreenProvider>
  );
}
