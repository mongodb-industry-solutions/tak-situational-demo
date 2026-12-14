import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

// Everything needed to replay a mission: recorded positions plus the
// chat/markers/alerts/photos/AI turns inside its window.
export async function GET(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(
      `${BACKEND_URL}/api/missions/${encodeURIComponent(id)}/timeline`,
      { cache: "no-store" }
    );
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch timeline" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission timeline error:", error);
    return NextResponse.json({ error: "Failed to fetch timeline" }, { status: 500 });
  }
}
