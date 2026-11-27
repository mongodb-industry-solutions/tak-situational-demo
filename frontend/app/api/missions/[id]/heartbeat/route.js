import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

export async function POST(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(
      `${BACKEND_URL}/api/missions/${encodeURIComponent(id)}/heartbeat`,
      { method: "POST" }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to record heartbeat", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission heartbeat error:", error);
    return NextResponse.json({ error: "Failed to record heartbeat" }, { status: 500 });
  }
}
