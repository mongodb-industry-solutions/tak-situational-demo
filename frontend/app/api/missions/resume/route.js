import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

// Join the running mission with its resume code. See lib/hooks/useMission.js.
export async function POST(request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BACKEND_URL}/api/missions/resume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to resume mission", detail: typeof err?.detail === "string" ? err.detail : null },
        { status: res.status }
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission resume error:", error);
    return NextResponse.json({ error: "Failed to resume mission" }, { status: 500 });
  }
}
