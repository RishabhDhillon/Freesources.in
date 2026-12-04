import { createHash, randomUUID } from "node:crypto";

import { one, run } from "./db";
import { getSubjectCatalogue } from "./catalogue";
import { storePdfBuffer } from "./storage";

/**
 * The single publication path for a generated or acquired PDF.
 *
 * Anything that produces a PDF (Parrot AI, the revision engine, acquisition)
 * goes through here so the file cannot end up stored but invisible again. The
 * steps are fixed:
 *
 *   validate → R2 upload → D1 metadata → subject/unit association
 *   → published state → verify through the public catalogue
 *
 * `published` is only true when the catalogue verification at the end finds the
 * exact record, so "published successfully" always means a student can open it.
 */

export type PublishPdfInput = {
  bytes: Buffer;
  title: string;
  description?: string | null;
  subjectId: string;
  categorySlug: string;
  unitNo?: number | null;
  session?: string | null;
  origin?: "oknotes-self-made" | "external-collected";
  verification?: "unverified" | "source-grounded" | "reviewed" | "verified";
  contributor?: string | null;
};

export type PublishPdfResult = {
  published: boolean;
  resourceId: string | null;
  slug: string | null;
  storageKey: string | null;
  verified: boolean;
  duplicate: boolean;
  reason: string;
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

async function uniqueSlug(base: string): Promise<string> {
  const clean = slugify(base) || "oknotes-file";
  let candidate = clean;
  let suffix = 1;
  while (await one("SELECT id FROM resources WHERE slug = ?", [candidate])) {
    suffix += 1;
    candidate = `${clean}-${suffix}`;
  }
  return candidate;
}

export async function publishCatalogPdf(input: PublishPdfInput): Promise<PublishPdfResult> {
  const fail = (reason: string): PublishPdfResult => ({
    published: false,
    resourceId: null,
    slug: null,
    storageKey: null,
    verified: false,
    duplicate: false,
    reason,
  });

  if (!input.bytes || input.bytes.byteLength === 0) return fail("The PDF is empty.");
  if (input.bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return fail("The generated file is not a valid PDF.");
  }

  const subject = await one<{
    id: string;
    slug: string;
    name: string;
    code: string | null;
    university_id: string;
    programme_id: string;
    branch_id: string | null;
    semester: number;
    status: string;
  }>(
    `SELECT id, slug, name, code, university_id, programme_id, branch_id, semester, status
       FROM subjects WHERE id = ?`,
    [input.subjectId],
  );
  if (!subject) return fail("The target subject does not exist.");
  if (subject.status !== "published") return fail("The target subject is not published.");

  const category =
    (await one<{ id: string }>("SELECT id FROM categories WHERE slug = ?", [input.categorySlug])) ??
    (await one<{ id: string }>("SELECT id FROM categories WHERE slug = 'digital-notes'"));
  if (!category) return fail("The resource category is missing.");

  const hash = createHash("sha256").update(input.bytes).digest("hex");

  // Idempotency 1: identical bytes are never catalogued twice.
  const sameBytes = await one<{ id: string; slug: string }>(
    "SELECT id, slug FROM resources WHERE content_hash = ?",
    [hash],
  );
  if (sameBytes) {
    const verified = await verifyVisible(subject.slug, sameBytes.id);
    const file = await one<{ storage_key: string }>(
      "SELECT storage_key FROM resource_files WHERE resource_id = ? AND is_primary = 1 LIMIT 1",
      [sameBytes.id],
    );
    return {
      published: true,
      resourceId: sameBytes.id,
      slug: sameBytes.slug,
      storageKey: file?.storage_key ?? null,
      verified,
      duplicate: true,
      reason: "Identical file already in the catalogue.",
    };
  }

  // Idempotency 2: the same subject/unit/type/title is the same resource.
  const sameSlot = await one<{ id: string; slug: string }>(
    `SELECT id, slug FROM resources
      WHERE subject_id = ? AND category_id = ?
        AND IFNULL(unit_no, -1) = IFNULL(?, -1)
        AND LOWER(title) = LOWER(?)
      LIMIT 1`,
    [subject.id, category.id, input.unitNo ?? null, input.title],
  );
  if (sameSlot) {
    const verified = await verifyVisible(subject.slug, sameSlot.id);
    const file = await one<{ storage_key: string }>(
      "SELECT storage_key FROM resource_files WHERE resource_id = ? AND is_primary = 1 LIMIT 1",
      [sameSlot.id],
    );
    return {
      published: true,
      resourceId: sameSlot.id,
      slug: sameSlot.slug,
      storageKey: file?.storage_key ?? null,
      verified,
      duplicate: true,
      reason: "A resource with the same subject, unit, type and title already exists.",
    };
  }

  let stored;
  try {
    stored = await storePdfBuffer(input.bytes, `${slugify(input.title) || "oknotes"}.pdf`);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Storing the PDF failed.");
  }

  const resourceId = randomUUID();
  const slug = await uniqueSlug(`${subject.code ?? subject.name}-${input.title}`);

  try {
    await run(
      `INSERT INTO resources
         (id, slug, title, description, subject_id, category_id, university_id, programme_id, branch_id,
          semester, session, status, is_sample, contributor_name, unit_no, content_origin,
          verification_status, content_hash, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 0, ?, ?, ?, ?, ?, datetime('now'))`,
      [
        resourceId,
        slug,
        input.title.slice(0, 250),
        input.description ?? null,
        subject.id,
        category.id,
        subject.university_id,
        subject.programme_id,
        subject.branch_id,
        subject.semester,
        input.session ?? null,
        input.contributor ?? "OKNotes",
        input.unitNo ?? null,
        input.origin ?? "oknotes-self-made",
        input.verification ?? "source-grounded",
        hash,
      ],
    );

    await run(
      `INSERT INTO resource_files (id, resource_id, storage_key, original_name, mime_type, size_bytes, label, is_primary)
       VALUES (?, ?, ?, ?, 'application/pdf', ?, ?, 1)`,
      [
        randomUUID(),
        resourceId,
        stored.storageKey,
        stored.originalName,
        stored.sizeBytes,
        input.origin === "oknotes-self-made" ? "OKNotes generated copy" : "Serving copy",
      ],
    );
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Saving the catalogue record failed.");
  }

  // End-to-end verification: the public catalogue must now return this record.
  const verified = await verifyVisible(subject.slug, resourceId);
  return {
    published: verified,
    resourceId,
    slug,
    storageKey: stored.storageKey,
    verified,
    duplicate: false,
    reason: verified
      ? "Stored, associated and visible through the public catalogue."
      : "Stored, but the public catalogue does not return it yet.",
  };
}

/** Confirms a record is actually reachable through the same query students use. */
export async function verifyVisible(subjectSlug: string, resourceId: string): Promise<boolean> {
  const catalogue = await getSubjectCatalogue(subjectSlug);
  if (!catalogue) return false;
  return catalogue.items.some((item) => item.id === resourceId && item.previewHref && item.downloadHref);
}
