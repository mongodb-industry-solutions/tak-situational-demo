import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

// The id of the build this server is running. An open tab remembers the one it
// first saw and reloads when it changes — see lib/hooks/useBuildGuard.js.
export async function GET() {
  try {
    const id = await readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8");
    return NextResponse.json({ id: id.trim() });
  } catch {
    // No build id (e.g. `next dev`): nothing to compare, so never reload.
    return NextResponse.json({ id: null });
  }
}
