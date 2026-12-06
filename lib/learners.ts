import { randomUUID } from "node:crypto";

import { all, one, run } from "./db";

/**
 * Name-only learner profiles.
 *
 * A learner is a real `users` row so the existing session cookie and
 * `getCurrentUser()` work unchanged, plus one `learner_profiles` row holding
 * what the student actually agreed to share. The password hash is a marker that
 * `verifyPassword` rejects, so the account cannot be signed into with a
 * password — the cookie is the only credential.
 *
 * This is a guest profile, not verified identity: anyone can type any name. The
 * design says so on the page rather than implying otherwise.
 */

export type LearnerProfile = {
  userId: string;
  displayName: string;
  publicListing: boolean;
  course: string | null;
  branch: string | null;
  semester: number | null;
  language: string;
  createdAt: string;
};

const GUEST_PASSWORD = "guest:none";
const MAX_NAME = 60;

export function cleanName(input: unknown): string {
  return String(input ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
}

/**
 * A name that is only whitespace, digits or a single character is almost always
 * a mistyped field. Rejecting it keeps the public listing readable.
 */
export function nameLooksUsable(name: string): boolean {
  return name.length >= 2 && /[a-z]/i.test(name);
}

export async function createLearner(name: string): Promise<LearnerProfile> {
  const displayName = cleanName(name);
  if (!nameLooksUsable(displayName)) throw new Error("Please enter a name of at least two letters.");

  const id = randomUUID();
  // The address is internal and never shown or emailed; `users.email` is unique
  // and NOT NULL, so a random address is the least surprising way to satisfy it.
  const email = `learner-${id}@guest.oknotes.in`;
  await run("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, ?, ?, 'student')", [
    id,
    email,
    displayName,
    GUEST_PASSWORD,
  ]);
  await run(
    "INSERT INTO learner_profiles (user_id, display_name) VALUES (?, ?)",
    [id, displayName],
  );

  const profile = await getLearner(id);
  if (!profile) throw new Error("The learner profile could not be created.");
  return profile;
}

export async function getLearner(userId: string): Promise<LearnerProfile | null> {
  const row = await one<{
    user_id: string;
    display_name: string;
    public_listing: number;
    course: string | null;
    branch: string | null;
    semester: number | null;
    language: string;
    created_at: string;
  }>(
    `SELECT user_id, display_name, public_listing, course, branch, semester, language, created_at
       FROM learner_profiles WHERE user_id = ?`,
    [userId],
  );
  if (!row) return null;
  return {
    userId: row.user_id,
    displayName: row.display_name,
    publicListing: Number(row.public_listing) === 1,
    course: row.course,
    branch: row.branch,
    semester: row.semester === null ? null : Number(row.semester),
    language: row.language ?? "en",
    createdAt: row.created_at,
  };
}

export async function updateLearner(
  userId: string,
  patch: { publicListing?: boolean; course?: string | null; branch?: string | null; semester?: number | null; language?: string },
): Promise<LearnerProfile | null> {
  const current = await getLearner(userId);
  if (!current) return null;
  await run(
    `UPDATE learner_profiles
        SET public_listing = ?, course = ?, branch = ?, semester = ?, language = ?, updated_at = datetime('now')
      WHERE user_id = ?`,
    [
      patch.publicListing === undefined ? (current.publicListing ? 1 : 0) : patch.publicListing ? 1 : 0,
      patch.course === undefined ? current.course : patch.course,
      patch.branch === undefined ? current.branch : patch.branch,
      patch.semester === undefined ? current.semester : patch.semester,
      patch.language === undefined ? current.language : patch.language,
      userId,
    ],
  );
  return getLearner(userId);
}

export type LearnerEventKind = "view" | "download" | "bookmark" | "parrot" | "pdf";

export async function recordLearnerEvent(
  userId: string,
  kind: LearnerEventKind,
  detail: { resourceId?: string | null; subjectId?: string | null; unitNo?: number | null; meta?: string | null } = {},
): Promise<void> {
  await run(
    `INSERT INTO learner_events (id, user_id, kind, resource_id, subject_id, unit_no, meta)
     VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?)`,
    [userId, kind, detail.resourceId ?? null, detail.subjectId ?? null, detail.unitNo ?? null, detail.meta ?? null],
  );
}

/** Skips a repeat view of the same resource within ten minutes. */
export async function recordViewOnce(userId: string, resourceId: string, subjectId: string | null): Promise<void> {
  const recent = await one(
    `SELECT 1 AS hit FROM learner_events
      WHERE user_id = ? AND resource_id = ? AND kind = 'view'
        AND created_at > datetime('now', '-10 minutes') LIMIT 1`,
    [userId, resourceId],
  );
  if (recent) return;
  await recordLearnerEvent(userId, "view", { resourceId, subjectId });
}

export type LearningHistory = {
  recent: { title: string; slug: string | null; resourceId: string; kind: string; at: string; unitNo: number | null }[];
  downloads: { title: string; resourceId: string; at: string }[];
  bookmarks: { title: string; resourceId: string; at: string }[];
};

export async function getLearningHistory(userId: string): Promise<LearningHistory> {
  const rows = await all<{ title: string; slug: string | null; resource_id: string; kind: string; created_at: string; unit_no: number | null }>(
    `SELECT COALESCE(r.title, e.meta, 'Resource') AS title, r.slug, e.resource_id, e.kind, e.created_at, e.unit_no
       FROM learner_events e LEFT JOIN resources r ON r.id = e.resource_id
      WHERE e.user_id = ? AND e.kind IN ('view','download')
      ORDER BY e.created_at DESC LIMIT 40`,
    [userId],
  );
  return {
    recent: rows
      .filter((row) => row.kind === "view")
      .slice(0, 10)
      .map((row) => ({
        title: row.title,
        slug: row.slug,
        resourceId: row.resource_id,
        kind: row.kind,
        at: row.created_at,
        unitNo: row.unit_no === null ? null : Number(row.unit_no),
      })),
    downloads: rows
      .filter((row) => row.kind === "download")
      .slice(0, 10)
      .map((row) => ({ title: row.title, resourceId: row.resource_id, at: row.created_at })),
    bookmarks: (
      await all<{ title: string; resource_id: string; created_at: string }>(
        `SELECT COALESCE(r.title, 'Resource') AS title, b.resource_id, b.created_at
           FROM learner_bookmarks b LEFT JOIN resources r ON r.id = b.resource_id
          WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 20`,
        [userId],
      )
    ).map((row) => ({ title: row.title, resourceId: row.resource_id, at: row.created_at })),
  };
}

/** Clears activity, bookmarks and AI usage, but keeps the profile and session. */
export async function clearLearningHistory(userId: string): Promise<void> {
  await run("DELETE FROM learner_events WHERE user_id = ?", [userId]);
  await run("DELETE FROM learner_bookmarks WHERE user_id = ?", [userId]);
  await run("DELETE FROM learner_ai_usage WHERE user_id = ?", [userId]);
}

export type PublicLearner = { displayName: string; course: string | null; branch: string | null; semester: number | null; joined: string };

/** Only profiles that explicitly opted in. Never includes ids or sessions. */
export async function listPublicLearners(limit = 60): Promise<PublicLearner[]> {
  const rows = await all<{ display_name: string; course: string | null; branch: string | null; semester: number | null; created_at: string }>(
    `SELECT display_name, course, branch, semester, created_at
       FROM learner_profiles WHERE public_listing = 1
      ORDER BY created_at DESC LIMIT ?`,
    [Math.min(Math.max(limit, 1), 200)],
  );
  return rows.map((row) => ({
    displayName: row.display_name,
    course: row.course,
    branch: row.branch,
    semester: row.semester === null ? null : Number(row.semester),
    joined: row.created_at,
  }));
}

export async function countLearners(): Promise<{ total: number; publicCount: number }> {
  const row = await one<{ total: number; publicCount: number }>(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN public_listing = 1 THEN 1 ELSE 0 END) AS publicCount
       FROM learner_profiles`,
  );
  return { total: Number(row?.total ?? 0), publicCount: Number(row?.publicCount ?? 0) };
}
