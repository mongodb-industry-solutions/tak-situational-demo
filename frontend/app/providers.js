"use client";

import LeafyGreenProvider from "@leafygreen-ui/leafygreen-provider";
import { MissionProvider } from "@/lib/hooks/useMission";

export function Providers({ children }) {
  return (
    <LeafyGreenProvider>
      {/* Mission state is app-wide: the dashboard is always scoped to one
          mission (live or replayed). See lib/hooks/useMission.js. */}
      <MissionProvider>{children}</MissionProvider>
    </LeafyGreenProvider>
  );
}
