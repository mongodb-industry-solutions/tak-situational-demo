import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

// The one running mission, or null. Polled by the mission context.
export async function GET() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/missions/active`, { cache: "no-store" });
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch active mission" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Active mission fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch active mission" }, { status: 500 });
  }
}
