import { NextResponse } from "next/server";
import { BACKEND_URL, backendUrl } from "@/lib/apiProxy";

export async function GET(request) {
  try {
    const res = await fetch(backendUrl("/api/chat", request), { cache: "no-store" });
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch chat" }, { status: res.status });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error("Chat fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch chat" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BACKEND_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      // Forward FastAPI's reason — a 409 here means "no active mission", which
      // the comms panel surfaces instead of a generic failure.
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: "Failed to send message", detail: err?.detail ?? null },
        { status: res.status }
      );
    }
    const data = await res.json();
    return NextResponse.json(data, { status: 201 });
  } catch (error) {
    console.error("Chat send error:", error);
    return NextResponse.json({ error: "Failed to send message" }, { status: 500 });
  }
}
