import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

export async function GET(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(
      `${BACKEND_URL}/api/missions/${encodeURIComponent(id)}/report`,
      { cache: "no-store" }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to fetch report", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    const bytes = await res.arrayBuffer();
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": res.headers.get("Content-Disposition") ?? "attachment",
      },
    });
  } catch (error) {
    console.error("Mission report error:", error);
    return NextResponse.json({ error: "Failed to fetch report" }, { status: 500 });
  }
}
