import { createHash } from "node:crypto";

import { all, one, run } from "./db";
import { getSubjectCatalogue } from "./catalogue";
import { inspectStoredFile, listStoredKeys, readStoredFile } from "./storage";

/**
 * Visibility health check for the public academic library.
 *
 * Answers the only question that matters: can a student actually open the file?
 * A D1 row or an R2 object on its own is not evidence — each stored key is
 * inspected, each record's associations are checked, and every visible id is
 * confirmed against the catalogue the subject pages render.
 */

type ResourceRow = {
  id: string;
  slug: string;
  title: string;
  subject_id: string | null;
  subject_slug: string | null;
  subject_published: number | null;
  is_sample: number;
  status: string;
  unit_no: number | null;
  storage_key: string | null;
  size_bytes: number | null;
  content_hash: string | null;
};

type SheetRow = {
  id: string;
  title: string;
  subject_id: string | null;
  subject_slug: string | null;
  subject_published: number | null;
  unit_no: number;
  storage_key: string;
  size_bytes: number;
};

export type CatalogueHealth = {
  generatedAt: string;
  storage: { listed: boolean; objects: number | null };
  totals: {
    resources: number;
    revisionSheets: number;
    storedPdfs: number;
  };
  files: {
    validPdf: number;
    missingFromStorage: number;
    notPdf: number;
    noFileRecord: number;
  };
  associations: {
    missingSubject: number;
    subjectUnpublished: number;
    missingUnit: number;
  };
  filters: {
    hiddenByStatus: number;
    hiddenBySampleFlag: number;
  };
  visibility: {
    visibleThroughApi: number;
    visibleOnSubjectPage: number;
    visibleOnUnitPage: number;
    unreachable: number;
  };
  integrity: {
    duplicateContent: number;
    orphanedObjects: number;
  };
  issues: {
    missingObjects: { kind: string; id: string; title: string; storageKey: string }[];
    unreachable: { kind: string; id: string; title: string; reason: string }[];
    duplicates: { id: string; title: string; contentHash: string }[];
    orphans: string[];
  };
};

async function loadResources(): Promise<ResourceRow[]> {
  return await all<ResourceRow>(
    `SELECT r.id, r.slug, r.title, r.subject_id, s.slug AS subject_slug,
            s.status AS subject_published, r.is_sample, r.status, r.unit_no,
            f.storage_key, f.size_bytes, r.content_hash
       FROM resources r
       LEFT JOIN subjects s ON s.id = r.subject_id
       LEFT JOIN resource_files f ON f.resource_id = r.id AND f.is_primary = 1
      ORDER BY r.created_at`,
  );
}

async function loadSheets(): Promise<SheetRow[]> {
  return await all<SheetRow>(
    `SELECT rs.id, rs.title, rs.subject_id, s.slug AS subject_slug,
            s.status AS subject_published, rs.unit_no, rs.storage_key, rs.size_bytes
       FROM revision_sheets rs
       LEFT JOIN subjects s ON s.id = rs.subject_id
      ORDER BY rs.subject_id, rs.unit_no`,
  );
}

export async function catalogueHealth(): Promise<CatalogueHealth> {
  const [resources, sheets, keys] = await Promise.all([loadResources(), loadSheets(), listStoredKeys()]);

  const health: CatalogueHealth = {
    generatedAt: new Date().toISOString(),
    storage: { listed: keys !== null, objects: keys ? keys.length : null },
    totals: { resources: resources.length, revisionSheets: sheets.length, storedPdfs: 0 },
    files: { validPdf: 0, missingFromStorage: 0, notPdf: 0, noFileRecord: 0 },
    associations: { missingSubject: 0, subjectUnpublished: 0, missingUnit: 0 },
    filters: { hiddenByStatus: 0, hiddenBySampleFlag: 0 },
    visibility: { visibleThroughApi: 0, visibleOnSubjectPage: 0, visibleOnUnitPage: 0, unreachable: 0 },
    integrity: { duplicateContent: 0, orphanedObjects: 0 },
    issues: { missingObjects: [], unreachable: [], duplicates: [], orphans: [] },
  };

  type Entry = {
    kind: "resource" | "revision-sheet";
    id: string;
    title: string;
    subjectId: string | null;
    subjectSlug: string | null;
    subjectPublished: boolean;
    unitNo: number | null;
    storageKey: string | null;
    status: "published" | "hidden" | "sample";
    validFile: boolean;
  };

  const entries: Entry[] = [];
  const inspected = new Map<string, { exists: boolean; sizeBytes: number; isPdf: boolean }>();

  for (const row of resources) {
    const key = row.storage_key;
    if (!key) {
      health.files.noFileRecord += 1;
      entries.push({
        kind: "resource",
        id: row.id,
        title: row.title,
        subjectId: row.subject_id,
        subjectSlug: row.subject_slug,
        subjectPublished: Number(row.subject_published) === 1,
        unitNo: row.unit_no,
        storageKey: null,
        status: "hidden",
        validFile: false,
      });
      continue;
    }
    let info = inspected.get(key);
    if (!info) {
      info = await inspectStoredFile(key);
      inspected.set(key, info);
    }
    if (!info.exists) {
      health.files.missingFromStorage += 1;
      health.issues.missingObjects.push({ kind: "resource", id: row.id, title: row.title, storageKey: key });
    } else if (!info.isPdf) {
      health.files.notPdf += 1;
    } else {
      health.files.validPdf += 1;
    }

    const status: Entry["status"] =
      Number(row.is_sample) === 1 ? "sample" : row.status === "published" ? "published" : "hidden";

    entries.push({
      kind: "resource",
      id: row.id,
      title: row.title,
      subjectId: row.subject_id,
      subjectSlug: row.subject_slug,
      subjectPublished: Number(row.subject_published) === 1,
      unitNo: row.unit_no,
      storageKey: key,
      status,
      validFile: info.exists && info.isPdf,
    });
  }

  for (const row of sheets) {
    let info = inspected.get(row.storage_key);
    if (!info) {
      info = await inspectStoredFile(row.storage_key);
      inspected.set(row.storage_key, info);
    }
    if (!info.exists) {
      health.files.missingFromStorage += 1;
      health.issues.missingObjects.push({
        kind: "revision-sheet",
        id: row.id,
        title: row.title,
        storageKey: row.storage_key,
      });
    } else if (!info.isPdf) {
      health.files.notPdf += 1;
    } else {
      health.files.validPdf += 1;
    }

    entries.push({
      kind: "revision-sheet",
      id: row.id,
      title: row.title,
      subjectId: row.subject_id,
      subjectSlug: row.subject_slug,
      subjectPublished: Number(row.subject_published) === 1,
      unitNo: row.unit_no,
      storageKey: row.storage_key,
      status: "published",
      validFile: info.exists && info.isPdf,
    });
  }

  health.totals.storedPdfs = inspected.size;

  // Associations and filters.
  for (const entry of entries) {
    if (!entry.subjectId) health.associations.missingSubject += 1;
    else if (!entry.subjectPublished) health.associations.subjectUnpublished += 1;
    if (entry.unitNo === null) health.associations.missingUnit += 1;
    if (entry.status === "hidden") health.filters.hiddenByStatus += 1;
    if (entry.status === "sample") health.filters.hiddenBySampleFlag += 1;
  }

  // Visibility: ask the exact catalogue query the pages render.
  const slugs = [...new Set(entries.map((entry) => entry.subjectSlug).filter((slug): slug is string => Boolean(slug)))];
  const visibleIds = new Set<string>();
  for (const slug of slugs) {
    const catalogue = await getSubjectCatalogue(slug);
    if (!catalogue) continue;
    for (const item of catalogue.items) {
      if (item.previewHref && item.downloadHref) visibleIds.add(item.id);
    }
  }

  let onSubjectPage = 0;
  let onUnitPage = 0;
  for (const entry of entries) {
    const reachable = visibleIds.has(entry.id);
    if (reachable) {
      health.visibility.visibleThroughApi += 1;
      onSubjectPage += 1;
      if (entry.unitNo !== null) onUnitPage += 1;
    } else if (entry.validFile && (entry.status === "published" || entry.kind === "revision-sheet")) {
      health.issues.unreachable.push({
        kind: entry.kind,
        id: entry.id,
        title: entry.title,
        reason: !entry.subjectId
          ? "No subject association"
          : !entry.subjectPublished
            ? "Subject is not published"
            : "Excluded by the public catalogue query",
      });
    }
  }
  health.visibility.visibleOnSubjectPage = onSubjectPage;
  health.visibility.visibleOnUnitPage = onUnitPage;
  health.visibility.unreachable = health.issues.unreachable.length;

  // Duplicate content hashes.
  const seen = new Map<string, string>();
  for (const row of resources) {
    if (!row.content_hash) continue;
    const first = seen.get(row.content_hash);
    if (first) {
      health.integrity.duplicateContent += 1;
      health.issues.duplicates.push({ id: row.id, title: row.title, contentHash: row.content_hash });
    } else {
      seen.set(row.content_hash, row.id);
    }
  }

  // Orphaned R2 objects: stored but no D1 row points at them.
  if (keys) {
    const referenced = new Set<string>();
    for (const entry of entries) if (entry.storageKey) referenced.add(entry.storageKey);
    const assets = await all<{ storage_key: string }>(
      "SELECT storage_key FROM document_versions WHERE storage_key IS NOT NULL",
    );
    for (const asset of assets) referenced.add(asset.storage_key);
    const orphans = keys.filter((key) => !referenced.has(key));
    health.integrity.orphanedObjects = orphans.length;
    health.issues.orphans = orphans.slice(0, 200);
  }

  return health;
}

export type RepairResult = {
  resourcesPublished: number;
  sheetsCompleted: number;
  hashesBackfilled: number;
  duplicatesHidden: number;
  skipped: number;
  notes: string[];
};

/**
 * Repairs only records whose intended association can be established with
 * certainty. It never invents a unit, never republishes sample rows and never
 * touches a record whose file is missing.
 */
export async function repairCatalogue(): Promise<RepairResult> {
  const result: RepairResult = {
    resourcesPublished: 0,
    sheetsCompleted: 0,
    hashesBackfilled: 0,
    duplicatesHidden: 0,
    skipped: 0,
    notes: [],
  };

  // 1. Self-made sheets missing the display metadata the UI reads.
  const sheets = await all<{
    id: string;
    subject_id: string;
    subject_code: string | null;
    unit_no: number;
    unit_title: string | null;
    syllabus_version: string | null;
    syllabus_version_id: string | null;
  }>(
    `SELECT rs.id, rs.subject_id, rs.subject_code, rs.unit_no, rs.unit_title, rs.syllabus_version, rs.syllabus_version_id
       FROM revision_sheets rs
      WHERE rs.subject_code IS NULL OR rs.unit_title IS NULL OR rs.syllabus_version_id IS NULL`,
  );

  for (const sheet of sheets) {
    const subject = await one<{ code: string | null }>("SELECT code FROM subjects WHERE id = ?", [sheet.subject_id]);
    const unit = await one<{ title: string | null; syllabus_version_id: string; scheme_label: string | null }>(
      `SELECT su.title, su.syllabus_version_id, c.scheme_label
         FROM syllabus_units su
         JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
         JOIN curricula c ON c.id = sv.curriculum_id
        WHERE su.subject_id = ? AND su.unit_no = ?
        LIMIT 1`,
      [sheet.subject_id, sheet.unit_no],
    );
    if (!subject?.code || !unit?.syllabus_version_id) {
      result.skipped += 1;
      continue;
    }
    await run(
      `UPDATE revision_sheets
          SET subject_code = COALESCE(subject_code, ?),
              unit_title = COALESCE(unit_title, ?),
              syllabus_version_id = COALESCE(syllabus_version_id, ?),
              syllabus_version = COALESCE(syllabus_version, ?),
              updated_at = datetime('now')
        WHERE id = ?`,
      [subject.code, unit.title ?? `Unit ${sheet.unit_no}`, unit.syllabus_version_id, unit.scheme_label, sheet.id],
    );
    result.sheetsCompleted += 1;
  }

  // 2. Complete, non-sample drafts whose file exists are safe to publish: the
  //    association was already made when the record was created.
  const drafts = await all<{
    id: string;
    title: string;
    storage_key: string;
    subject_id: string;
    subject_published: number;
    category_id: string;
  }>(
    `SELECT r.id, r.title, f.storage_key, r.subject_id, s.status AS subject_published, r.category_id
       FROM resources r
       JOIN subjects s ON s.id = r.subject_id
       JOIN resource_files f ON f.resource_id = r.id AND f.is_primary = 1
      WHERE r.status = 'draft' AND r.is_sample = 0`,
  );

  for (const draft of drafts) {
    if (Number(draft.subject_published) !== 1) {
      result.skipped += 1;
      continue;
    }
    const info = await inspectStoredFile(draft.storage_key);
    if (!info.exists || !info.isPdf) {
      result.skipped += 1;
      continue;
    }
    await run(
      "UPDATE resources SET status='published', published_at=COALESCE(published_at, datetime('now')), updated_at=datetime('now') WHERE id = ?",
      [draft.id],
    );
    result.resourcesPublished += 1;
  }

  // 3. Backfill content hashes so future publication is idempotent and true
  //    duplicates can be identified by bytes rather than by title.
  const unhashed = await all<{ id: string; storage_key: string }>(
    `SELECT r.id, f.storage_key
       FROM resources r
       JOIN resource_files f ON f.resource_id = r.id AND f.is_primary = 1
      WHERE r.content_hash IS NULL AND r.is_sample = 0`,
  );

  for (const row of unhashed) {
    try {
      const bytes = await readStoredFile(row.storage_key);
      const hash = createHash("sha256").update(bytes).digest("hex");
      await run("UPDATE resources SET content_hash = ? WHERE id = ? AND content_hash IS NULL", [hash, row.id]);
      result.hashesBackfilled += 1;
    } catch {
      result.skipped += 1;
    }
  }

  // 4. Hide (never delete) records whose bytes already exist in a published
  //    record. Title coincidence alone is not enough evidence to touch a row.
  const hashed = await all<{ id: string; content_hash: string; created_at: string }>(
    `SELECT id, content_hash, created_at FROM resources
      WHERE content_hash IS NOT NULL AND is_sample = 0 AND status = 'published'
      ORDER BY created_at ASC`,
  );
  const keep = new Map<string, string>();
  for (const row of hashed) {
    const first = keep.get(row.content_hash);
    if (!first) {
      keep.set(row.content_hash, row.id);
      continue;
    }
    await run(
      "UPDATE resources SET status = 'draft', updated_at = datetime('now') WHERE id = ?",
      [row.id],
    );
    result.duplicatesHidden += 1;
  }

  result.notes.push("Sample rows were left hidden deliberately; they are not real academic material.");
  result.notes.push("Duplicate rows are hidden as drafts with their files kept, never deleted.");
  result.notes.push("Records without a subject or with a missing object were left untouched for manual review.");
  return result;
}
