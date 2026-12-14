import { NextResponse } from "next/server";
import { backendUrl } from "@/lib/apiProxy";

export async function GET(request) {
  try {
    const res = await fetch(backendUrl("/api/telemetry", request), { cache: "no-store" });
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch telemetry" }, { status: res.status });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error("Telemetry fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch telemetry" }, { status: 500 });
  }
}
