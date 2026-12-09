import { NextResponse } from "next/server";

import { readStoredFile } from "@/lib/storage";

export const runtime = "nodejs";

const KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/i;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key") || "";
  if (!KEY_RE.test(key)) {
    return NextResponse.json({ error: "Invalid file reference." }, { status: 400 });
  }
  try {
    const buffer = await readStoredFile(key);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(buffer.byteLength),
        "Content-Disposition": `attachment; filename="parrot-notes.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "The stored file is missing." }, { status: 410 });
  }
}