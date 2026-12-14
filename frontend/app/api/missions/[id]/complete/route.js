import { NextResponse } from "next/server";
import { backendUrl } from "@/lib/apiProxy";

export async function POST(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(
      backendUrl(`/api/missions/${encodeURIComponent(id)}/complete`, request),
      { method: "POST" }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to complete mission", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission complete error:", error);
    return NextResponse.json({ error: "Failed to complete mission" }, { status: 500 });
  }
}
