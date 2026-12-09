import { NextResponse } from "next/server";

import { one } from "@/lib/db";
import { readStoredFile } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Serves a persisted OKNotes revision sheet from R2. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^rev_[a-z0-9]{6,40}$/i.test(id)) {
    return NextResponse.json({ error: "Invalid sheet reference." }, { status: 400 });
  }

  const sheet = await one<{ storage_key: string; title: string; subject_code: string | null; unit_no: number; kind: string }>(
    "SELECT storage_key, title, subject_code, unit_no, kind FROM revision_sheets WHERE id = ?",
    [id],
  );
  if (!sheet) return NextResponse.json({ error: "That revision sheet does not exist." }, { status: 404 });

  let buffer: Buffer;
  try {
    buffer = await readStoredFile(sheet.storage_key);
  } catch {
    return NextResponse.json({ error: "The stored file is missing." }, { status: 410 });
  }

  const inline = new URL(request.url).searchParams.get("preview") === "1";
  const filename = `${sheet.subject_code ?? "oknotes"}-unit${sheet.unit_no}-${sheet.kind}.pdf`;

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.byteLength),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
