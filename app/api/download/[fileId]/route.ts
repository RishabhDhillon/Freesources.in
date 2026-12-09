import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { recordLearnerEvent } from "@/lib/learners";
import { getPublishedFile, safeFileName } from "@/lib/resource-files";
import { readStoredFile } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;

  // The library is public; the file itself needs a name, so downloads can be
  // attributed and a student's history survives a return visit.
  const user = await getCurrentUser();
  if (!user) {
    const url = new URL(request.url);
    return NextResponse.redirect(
      new URL(`/learner?next=${encodeURIComponent(url.pathname)}`, url.origin),
      307,
    );
  }

  const file = await getPublishedFile(fileId);
  if (!file) {
    return NextResponse.json({ error: "This file is not available." }, { status: 404 });
  }

  let buffer: Buffer;
  try {
    buffer = await readStoredFile(file.storageKey);
  } catch {
    return NextResponse.json(
      { error: "The stored file is missing. Please report this resource so an admin can fix it." },
      { status: 410 },
    );
  }

  await run("INSERT INTO downloads (id, resource_id, file_id) VALUES (lower(hex(randomblob(16))), ?, ?)", [
    file.resourceId,
    file.fileId,
  ]);
  await run("UPDATE resources SET download_count = download_count + 1 WHERE id = ?", [file.resourceId]);
  await recordLearnerEvent(user.id, "download", { resourceId: file.resourceId });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": file.mimeType || "application/pdf",
      "Content-Length": String(buffer.byteLength),
      "Content-Disposition": `attachment; filename="${safeFileName(file.originalName)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
