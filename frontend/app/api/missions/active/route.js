import { NextResponse } from "next/server";
import { backendUrl } from "@/lib/apiProxy";

// The one running mission, or null. Polled by the mission context.
export async function GET(request) {
  try {
    const res = await fetch(backendUrl("/api/missions/active", request), { cache: "no-store" });
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch active mission" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Active mission fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch active mission" }, { status: 500 });
  }
}
