import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

export async function GET(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(`${BACKEND_URL}/api/missions/${encodeURIComponent(id)}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json({ error: "Mission not found" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch mission" }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const { id } = await params;
  try {
    const res = await fetch(`${BACKEND_URL}/api/missions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to delete mission", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Mission delete error:", error);
    return NextResponse.json({ error: "Failed to delete mission" }, { status: 500 });
  }
}
