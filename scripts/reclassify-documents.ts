/**
 * Re-runs the evidence-only document classifier over documents that are already
 * staged for review.
 *
 * Classification rules improve over time; a job that was imported before a rule
 * existed keeps the old verdict in its payload and on its asset. This is safe to
 * run repeatedly: it only rewrites rows whose stored type disagrees with the
 * current classifier, and it never publishes or deletes anything.
 *
 *   npx tsx scripts/reclassify-documents.ts [--dry]
 */
import Database from "better-sqlite3";
import path from "node:path";

import { classifyDocument, DOCUMENT_TYPE_LABELS } from "../lib/acquisition/doctype";

const DRY = process.argv.includes("--dry");
const file = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(process.cwd(), "db", "freeresources.db");

const db = new Database(file);

type Job = { id: string; state: string; payload: string | null; asset_id: string | null };
type Asset = { id: string; page_count: number | null; text_content: string | null; document_type: string | null };

const jobs = db
  .prepare(
    `SELECT id, state, payload, asset_id FROM ingestion_jobs
      WHERE asset_id IS NOT NULL AND state IN ('awaiting_approval','needs_review','failed')
      ORDER BY created_at DESC`,
  )
  .all() as Job[];

let changed = 0;
let examined = 0;

for (const job of jobs) {
  const asset = db
    .prepare("SELECT id, page_count, text_content, document_type FROM document_assets WHERE id = ?")
    .get(job.asset_id) as Asset | undefined;
  if (!asset) continue;
  examined += 1;

  const evidence = classifyDocument(asset.text_content ?? "", asset.page_count);
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(job.payload ?? "{}") as Record<string, unknown>;
  } catch {
    payload = {};
  }

  const previous = String(payload.documentType ?? asset.document_type ?? "unknown");
  if (previous === evidence.documentType) continue;

  const metadata = (payload.metadata ?? {}) as Record<string, unknown>;
  const suggestedName = typeof payload.suggestedName === "string" ? payload.suggestedName : "";
  // Older naming runs stamped every non-scheme document as SYLLABUS, so a
  // question paper reached review as "..._SYLLABUS_2023-24.pdf".
  const rename =
    payload.kind === "pyq" && suggestedName.includes("_SYLLABUS_")
      ? (name: string) => name.replace("_SYLLABUS_", "_PYQ_")
      : null;

  const nextSuggested = rename ? rename(suggestedName) : suggestedName;
  const nextFilename =
    rename && typeof metadata.filename === "string" ? rename(metadata.filename) : metadata.filename;

  console.log(
    `${DRY ? "[dry] " : ""}${job.id.slice(0, 8)} ${previous} → ${evidence.documentType} ` +
      `(${DOCUMENT_TYPE_LABELS[evidence.documentType]}, ${Math.round(evidence.confidence * 100)}%)` +
      (nextSuggested && nextSuggested !== suggestedName ? ` rename ${nextSuggested}` : ""),
  );

  changed += 1;
  if (DRY) continue;

  db.prepare("UPDATE document_assets SET document_type = ?, covers_semesters = ? WHERE id = ?").run(
    evidence.documentType,
    evidence.coversSemesters.length ? evidence.coversSemesters.join(",") : null,
    asset.id,
  );

  db.prepare("UPDATE ingestion_jobs SET payload = ? WHERE id = ?").run(
    JSON.stringify({
      ...payload,
      documentType: evidence.documentType,
      evidence,
      coversSemesters: evidence.coversSemesters,
      ...(nextSuggested ? { suggestedName: nextSuggested } : {}),
      ...(nextFilename ? { metadata: { ...metadata, filename: nextFilename } } : {}),
    }),
    job.id,
  );
}

console.log(
  `\n${DRY ? "Would reclassify" : "Reclassified"} ${changed} of ${examined} staged document(s).`,
);
db.close();
