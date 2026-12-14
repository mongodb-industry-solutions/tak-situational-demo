"use client";

import NavBar from "@/components/NavBar/NavBar";
import MissionList from "@/components/MissionList/MissionList";

export default function MissionsPage() {
  return (
    <main style={{ backgroundColor: "#0d1117", height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <NavBar />
      <MissionList />
    </main>
  );
}
