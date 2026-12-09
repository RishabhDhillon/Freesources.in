import path from "node:path";

/** The database file a fresh checkout uses. */
export const BASELINE_DATABASE_PATH = path.join(process.cwd(), "db", "freeresources.db");

export const DEFAULT_ADMIN_EMAIL = "admin@freeresources.in";

/**
 * Local-development fallback only. Production refuses this value outright.
 * Keeping it here lets an existing local database stay usable while making it
 * impossible to bootstrap a deployment with it.
 */
export const DEFAULT_ADMIN_PASSWORD = "FreeResources@2026";
export const MIN_ADMIN_PASSWORD_LENGTH = 12;

/**
 * Columns added after the first release. CREATE TABLE IF NOT EXISTS does not
 * alter existing databases, so both drivers apply these explicitly.
 */
export function addColumnIfMissing(): { table: string; column: string; ddl: string }[] {
  return [
    [
      "resources",
      "college_id",
      "ALTER TABLE resources ADD COLUMN college_id TEXT REFERENCES colleges(id) ON DELETE SET NULL",
    ],
    [
      "contributions",
      "user_id",
      "ALTER TABLE contributions ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL",
    ],
    ["discovery_sources", "index_url", "ALTER TABLE discovery_sources ADD COLUMN index_url TEXT"],
    ["document_assets", "document_type", "ALTER TABLE document_assets ADD COLUMN document_type TEXT"],
    [
      "document_assets",
      "covers_semesters",
      "ALTER TABLE document_assets ADD COLUMN covers_semesters TEXT",
    ],
    ["document_assets", "import_method", "ALTER TABLE document_assets ADD COLUMN import_method TEXT"],
    ["document_assets", "text_pages", "ALTER TABLE document_assets ADD COLUMN text_pages INTEGER"],
    [
      "document_assets",
      "is_scanned",
      "ALTER TABLE document_assets ADD COLUMN is_scanned INTEGER NOT NULL DEFAULT 0",
    ],
    ["ingestion_jobs", "outcome", "ALTER TABLE ingestion_jobs ADD COLUMN outcome TEXT"],
    ["ingestion_jobs", "outcome_detail", "ALTER TABLE ingestion_jobs ADD COLUMN outcome_detail TEXT"],
    ["ingestion_jobs", "retryable", "ALTER TABLE ingestion_jobs ADD COLUMN retryable INTEGER"],
    ["discovery_sources", "policy", "ALTER TABLE discovery_sources ADD COLUMN policy TEXT"],
    ["discovery_sources", "last_probe_at", "ALTER TABLE discovery_sources ADD COLUMN last_probe_at TEXT"],
    // Crawler v2 Phase 3: per-source crawl limits and candidate provenance.
    ["discovery_sources", "max_pages", "ALTER TABLE discovery_sources ADD COLUMN max_pages INTEGER"],
    ["discovery_sources", "max_depth", "ALTER TABLE discovery_sources ADD COLUMN max_depth INTEGER"],
    ["discovery_sources", "max_pdfs", "ALTER TABLE discovery_sources ADD COLUMN max_pdfs INTEGER"],
    ["discovered_candidates", "provenance", "ALTER TABLE discovered_candidates ADD COLUMN provenance TEXT"],
    ["discovered_candidates", "triage_json", "ALTER TABLE discovered_candidates ADD COLUMN triage_json TEXT"],
    // Crawler v2 wiring: template attribution and a per-source crawl delay.
    ["discovered_candidates", "template_id", "ALTER TABLE discovered_candidates ADD COLUMN template_id TEXT"],
    ["discovery_sources", "delay_ms", "ALTER TABLE discovery_sources ADD COLUMN delay_ms INTEGER"],
  ].map(([table, column, ddl]) => ({ table, column, ddl }));
}
