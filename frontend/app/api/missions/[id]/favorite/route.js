import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

export async function POST(request, { params }) {
  const { id } = await params;
  try {
    const body = await request.json();
    const res = await fetch(
      `${BACKEND_URL}/api/missions/${encodeURIComponent(id)}/favorite`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to update favorite" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission favorite error:", error);
    return NextResponse.json({ error: "Failed to update favorite" }, { status: 500 });
  }
}
