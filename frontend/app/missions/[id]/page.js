"use client";

import { use } from "react";
import NavBar from "@/components/NavBar/NavBar";
import MissionReplay from "@/components/MissionReplay/MissionReplay";

export default function MissionReplayPage({ params }) {
  // Next.js 15 hands route params to a client page as a promise.
  const { id } = use(params);

  return (
    <main style={{ backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <NavBar />
      <MissionReplay missionId={id} />
    </main>
  );
}
