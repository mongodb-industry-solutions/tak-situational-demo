// A stable id for this browser, so the backend can tell the tab that started a
// mission from every other visitor. Kept in localStorage so a reload — or a
// second tab in the same browser — is still the same operator.
const KEY = "tak.session";

export function getSessionId() {
  if (typeof window === "undefined") return null;
  try {
    let id = window.localStorage.getItem(KEY);
    if (!id) {
      id = window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      window.localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    // Storage blocked, so this browser cannot be told apart from any other and
    // the backend will refuse to let it start a mission.
    return null;
  }
}

export function sessionQuery() {
  const id = getSessionId();
  return id ? `?session=${encodeURIComponent(id)}` : "";
}
