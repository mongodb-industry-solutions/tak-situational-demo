import { NextResponse } from "next/server";
import { BACKEND_URL } from "@/lib/apiProxy";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const url = new URL(`${BACKEND_URL}/api/missions`);
    for (const key of ["status", "favorite"]) {
      const value = searchParams.get(key);
      if (value) url.searchParams.set(key, value);
    }
    const res = await fetch(url.toString(), { cache: "no-store" });
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch missions" }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Missions fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch missions" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BACKEND_URL}/api/missions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      // Forward FastAPI's reason — a 409 means a mission is already running.
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to start mission", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    return NextResponse.json(await res.json(), { status: 201 });
  } catch (error) {
    console.error("Mission create error:", error);
    return NextResponse.json({ error: "Failed to start mission" }, { status: 500 });
  }
}
