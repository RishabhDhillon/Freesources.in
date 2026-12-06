import { createHash, randomUUID } from "node:crypto";

import { PDFDocument } from "pdf-lib";
import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { publicSectionForCategory } from "@/lib/catalogue";
import { publishCatalogPdf } from "@/lib/catalogue-publish";
import { one, run } from "@/lib/db";
import { detectDocument, type SendDetection } from "@/lib/doc-classify";
import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";
import { getLearner } from "@/lib/learners";
import { compressPdfLossless } from "@/lib/pdf/compress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Send to OKNotes.
 *
 * A student submits a real academic PDF, chooses (or confirms) its destination
 * in the catalogue, and the document is validated, deduplicated and published
 * through the same path the rest of the library uses. Every attempt is written
 * to `learner_ingestions` whether it succeeds or is refused, so there is an
 * audit trail and a single environment switch (`SEND_AUTO_PUBLISH=0`) can stop
 * automatic publication.
 */

const MAX_BYTES = 20 * 1024 * 1024;
const SENSITIVE_NAME = /(aadhaar|aadhar|pan[ _-]?card|marksheet|admit[ _-]?card|fee[ _-]?receipt|bank|passport|resume|cv)\b/i;
const CODE = /\b([A-Z]{2,4}\s?-?\s?\d{3}[A-Z]?)\b/;

async function audit(input: {
  userId: string | null;
  fileName: string;
  sizeBytes: number;
  hash: string | null;
  subjectId: string | null;
  categorySlug: string | null;
  unitNo: number | null;
  resourceId: string | null;
  status: string;
  reason: string;
}) {
  await run(
    `INSERT INTO learner_ingestions
       (id, user_id, file_name, size_bytes, content_hash, subject_id, category_slug, unit_no, resource_id, status, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      input.userId,
      input.fileName.slice(0, 200),
      input.sizeBytes,
      input.hash,
      input.subjectId,
      input.categorySlug,
      input.unitNo,
      input.resourceId,
      input.status,
      input.reason.slice(0, 500),
    ],
  ).catch((error) => console.warn("[send] audit write failed:", error instanceof Error ? error.message : error));
}

function website(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    return parsed.host;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  const limited = rateLimit(`send:${clientIp(request)}`, 6, 60 * 60_000);
  if (limited) return limited;

  if (process.env.SEND_AUTO_PUBLISH === "0") {
    return fail("Send to OKNotes is paused by the site administrator. Please try again later.", 503);
  }

  const user = await getCurrentUser();
  if (!user) return fail("Create a learner profile before sending a document.", 401);
  const learner = await getLearner(user.id);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("Expected a multipart form with a PDF file.", 400);
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Attach the PDF you want to send.", 400);
  if (file.size > MAX_BYTES) return fail("That file is larger than 20 MB.", 413);

  const subjectId = String(form.get("subjectId") ?? "").trim();
  const categorySlug = String(form.get("categorySlug") ?? "").trim();
  const unitRaw = String(form.get("unitNo") ?? "").trim();
  const unitNo = unitRaw ? Number(unitRaw) : null;
  const sourceUrl = String(form.get("sourceUrl") ?? "").trim() || null;
  const requestedTitle = String(form.get("title") ?? "").trim();
  // The browser extracts the printable text layer with pdf.js; it is used to
  // verify that the chosen destination matches the document itself.
  const documentText = String(form.get("documentText") ?? "").slice(0, 40_000);
  const declaredPages = Number(form.get("pagesWithText"));

  const fileName = file.name.replace(/[^\w.\- ]+/g, "_").slice(-160);

  if (SENSITIVE_NAME.test(fileName)) {
    await audit({
      userId: user.id,
      fileName,
      sizeBytes: file.size,
      hash: null,
      subjectId: subjectId || null,
      categorySlug: categorySlug || null,
      unitNo: Number.isInteger(unitNo) ? unitNo : null,
      resourceId: null,
      status: "refused-private",
      reason: "The filename suggests a personal document. Private documents are never auto-published.",
    });
    return fail(
      "That filename looks like a personal document (marksheet, ID, receipt). Send to OKNotes only publishes course material.",
      422,
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return fail("Only PDF files are accepted. Export the document as PDF and try again.", 415);
  }

  let pageCount = 0;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    pageCount = doc.getPageCount();
    if (doc.isEncrypted) return fail("That PDF is password-protected. Remove the password and try again.", 422);
  } catch {
    return fail("That PDF could not be read. It may be corrupt or partially downloaded.", 422);
  }
  if (pageCount < 1) return fail("That PDF has no pages.", 422);

  const subject = await one<{ id: string; slug: string; name: string; code: string | null; semester: number }>(
    `SELECT id, slug, name, code, semester FROM subjects
      WHERE id = ? AND status = 'published' AND is_sample = 0`,
    [subjectId],
  );
  if (!subject) return fail("Choose the subject this document belongs to.", 400);

  const category = await one<{ slug: string; name: string; group: string }>(
    "SELECT slug, name, group_slug AS \"group\" FROM categories WHERE slug = ?",
    [categorySlug],
  );
  if (!category) return fail("Choose a document category.", 400);

  // A filename that names a different paper code than the chosen subject is the
  // clearest sign of a misfiled document, so it is refused rather than guessed.
  const named = fileName.match(CODE)?.[1]?.replace(/[\s-]/g, "").toUpperCase();
  const chosen = subject.code?.replace(/[\s-]/g, "").toUpperCase();

  // Read the document, not its filename: a code printed on the page beats a
  // filename, and a mismatch between them is refused rather than guessed.
  const detection: SendDetection = await detectDocument({
    fileName,
    text: documentText,
    pageCount,
    pagesWithText: Number.isFinite(declaredPages) ? declaredPages : 0,
  });
  const detectedFromContent = detection.matchedFrom === "code" || detection.matchedFrom === "name";
  const chosenCode = chosen ?? "";
  const detectedCode = detection.code?.replace(/[\s-]/g, "").toUpperCase() ?? "";
  if (detectedFromContent && detectedCode && chosenCode && detectedCode !== chosenCode) {
    await audit({
      userId: user.id,
      fileName,
      sizeBytes: file.size,
      hash: null,
      subjectId,
      categorySlug,
      unitNo: Number.isInteger(unitNo) ? unitNo : null,
      resourceId: null,
      status: "refused-mismatch",
      reason: `Document reads ${detectedCode} (${detection.subjectName ?? "unknown subject"}); chosen subject is ${chosenCode}.`,
    });
    return fail(
      `The document itself is ${detectedCode}${detection.subjectName ? ` (${detection.subjectName})` : ""}, but you selected ${subject.code} (${subject.name}). Open it and confirm the code, or pick ${detection.subjectName ?? detectedCode}.`,
      422,
    );
  }

  if (named && chosen && named !== chosen) {
    await audit({
      userId: user.id,
      fileName,
      sizeBytes: file.size,
      hash: null,
      subjectId,
      categorySlug,
      unitNo: Number.isInteger(unitNo) ? unitNo : null,
      resourceId: null,
      status: "refused-mismatch",
      reason: `Filename names ${named}, chosen subject is ${chosen}.`,
    });
    return fail(
      `The filename mentions ${named} but you selected ${subject.code} (${subject.name}). Pick the matching subject or rename the file.`,
      422,
    );
  }

  const hash = createHash("sha256").update(bytes).digest("hex");
  const existing = await one<{ id: string; slug: string }>(
    "SELECT id, slug FROM resources WHERE content_hash = ? LIMIT 1",
    [hash],
  );
  if (existing) {
    await audit({
      userId: user.id,
      fileName,
      sizeBytes: file.size,
      hash,
      subjectId,
      categorySlug,
      unitNo: Number.isInteger(unitNo) ? unitNo : null,
      resourceId: existing.id,
      status: "duplicate",
      reason: "Identical bytes already in the catalogue.",
    });
    return NextResponse.json({
      duplicate: true,
      resourceId: existing.id,
      url: `/resource/${existing.slug}`,
      message: "This exact file is already in the library.",
    });
  }

  const baseTitle =
    requestedTitle ||
    fileName
      .replace(/\.pdf$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160) ||
    `${subject.code ?? subject.name} ${category.name}`;

  const title = requestedTitle ? requestedTitle.slice(0, 180) : `${baseTitle} (${subject.code ?? subject.name})`;
  const host = website(sourceUrl);

  // The original bytes are hashed above for dedupe; the stored copy may be the
  // optimised derivative, and only when it verified as smaller with every page
  // intact. Lossless: text, equations and diagrams are copied, not rasterised.
  const compression = await compressPdfLossless(bytes, pageCount);
  const storedBytes = compression.bytes;

  const published = await publishCatalogPdf({
    bytes: storedBytes,
    title,
    description: `${category.name} for ${subject.name}${subject.code ? ` (${subject.code})` : ""}, submitted by a student through Send to OKNotes${host ? ` from ${host}` : ""}. Textbook or university material — check the edition and scheme before relying on it.`,
    subjectId: subject.id,
    categorySlug: category.slug,
    unitNo: Number.isInteger(unitNo) ? unitNo : null,
    origin: "external-collected",
    verification: "unverified",
    contributor: learner?.displayName ?? "OKNotes learner",
  });

  const auditReason = [
    published.reason,
    detection.code ? `Detected ${detection.code}${detection.subjectName ? ` (${detection.subjectName})` : ""} from ${detection.source}` : `Detected from ${detection.source}`,
    compression.reason,
  ]
    .filter(Boolean)
    .join(" · ");

  await audit({
    userId: user.id,
    fileName,
    sizeBytes: file.size,
    hash,
    subjectId,
    categorySlug,
    unitNo: Number.isInteger(unitNo) ? unitNo : null,
    resourceId: published.resourceId,
    status: published.published ? "published" : "failed",
    reason: auditReason,
  });

  if (!published.published) {
    return fail(published.reason || "The document could not be published.", 422);
  }

  // Link to the section page the catalogue actually renders, not the raw
  // database category slug.
  const section = publicSectionForCategory(category.slug, category.group);
  return NextResponse.json({
    duplicate: published.duplicate,
    resourceId: published.resourceId,
    slug: published.slug,
    url: published.slug ? `/resource/${published.slug}` : null,
    previewHref: published.resourceId
      ? `/subjects/${subject.slug}/${section}${Number.isInteger(unitNo) ? `/${unitNo}` : ""}`
      : null,
    pageCount,
    detection,
    compression: {
      status: compression.status,
      originalBytes: compression.originalBytes,
      sizeBytes: compression.sizeBytes,
      savingPercent: compression.savingPercent,
      reason: compression.reason,
    },
    message: published.duplicate
      ? "Already in the library at the same place; no duplicate was created."
      : "Published and visible in the catalogue.",
  });
}
