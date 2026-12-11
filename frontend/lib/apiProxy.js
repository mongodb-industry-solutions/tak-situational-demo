// Shared plumbing for the /api/* Route Handlers that proxy to the FastAPI
// backend. Read at request time (never NEXT_PUBLIC_*), so one image works
// locally and on Kanopy.
export const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:8000";

// Query params the browser may pass through to the backend. Everything else on
// the incoming URL is dropped, so a caller cannot smuggle arbitrary parameters
// into the upstream request.
const FORWARDED = ["mission_id", "limit", "session"];

export function backendUrl(path, request) {
  const url = new URL(`${BACKEND_URL}${path}`);
  if (request?.url) {
    const incoming = new URL(request.url);
    for (const key of FORWARDED) {
      const value = incoming.searchParams.get(key);
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}
