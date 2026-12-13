import { randomUUID } from "node:crypto";

import { all, one, run } from "./db";
import type { GoogleIdentity } from "./oauth";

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
  /** Slug of the university the student picked, or null when none is chosen. */
  universitySlug: string | null;
  universityName: string | null;
  universityShort: string | null;
};

export type UniversityOption = { slug: string; name: string; shortName: string };

/** Only a published university can be attached to a profile. */
export async function findUniversity(slug: string): Promise<UniversityOption | null> {
  return (
    (await one<UniversityOption>(
      `SELECT slug, name, short_name AS shortName FROM universities
        WHERE slug = ? AND status = 'published'`,
      [slug],
    )) ?? null
  );
}

export async function listUniversityOptions(): Promise<UniversityOption[]> {
  return await all<UniversityOption>(
    `SELECT slug, name, short_name AS shortName FROM universities
      WHERE status = 'published' ORDER BY featured DESC, name`,
  );
}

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
  // Signing up lists the display name in Our Learners automatically; the
  // student is told this on the form and can hide it from their profile.
  await run(
    "INSERT INTO learner_profiles (user_id, display_name, public_listing) VALUES (?, ?, 1)",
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
    university_slug: string | null;
    university_name: string | null;
    university_short: string | null;
  }>(
    `SELECT p.user_id, p.display_name, p.public_listing, p.course, p.branch, p.semester, p.language,
            p.created_at, p.university_slug, u.name AS university_name, u.short_name AS university_short
       FROM learner_profiles p
       LEFT JOIN universities u ON u.slug = p.university_slug
      WHERE p.user_id = ?`,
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
    universitySlug: row.university_slug,
    universityName: row.university_name,
    universityShort: row.university_short,
  };
}

export async function updateLearner(
  userId: string,
  patch: {
    displayName?: string;
    publicListing?: boolean;
    course?: string | null;
    branch?: string | null;
    semester?: number | null;
    language?: string;
    universitySlug?: string | null;
  },
): Promise<LearnerProfile | null> {
  const current = await getLearner(userId);
  if (!current) return null;

  // The university is validated here as well as in the route, so no caller can
  // store a free-text or unpublished value.
  if (patch.universitySlug) {
    const found = await findUniversity(patch.universitySlug);
    if (!found) throw new Error("Choose a university from the list.");
    patch = { ...patch, universitySlug: found.slug };
  }

  if (patch.displayName !== undefined) {
    const next = cleanName(patch.displayName);
    if (!nameLooksUsable(next)) throw new Error("Please enter a display name of at least two letters.");
    await run("UPDATE learner_profiles SET display_name = ?, updated_at = datetime('now') WHERE user_id = ?", [
      next,
      userId,
    ]);
    // Keep the underlying account name in step so headers and greetings match.
    await run("UPDATE users SET name = ? WHERE id = ?", [next, userId]);
  }

  await run(
    `UPDATE learner_profiles
        SET public_listing = ?, course = ?, branch = ?, semester = ?, language = ?, university_slug = ?,
            updated_at = datetime('now')
      WHERE user_id = ?`,
    [
      patch.publicListing === undefined ? (current.publicListing ? 1 : 0) : patch.publicListing ? 1 : 0,
      patch.course === undefined ? current.course : patch.course,
      patch.branch === undefined ? current.branch : patch.branch,
      patch.semester === undefined ? current.semester : patch.semester,
      patch.language === undefined ? current.language : patch.language,
      patch.universitySlug === undefined ? current.universitySlug : patch.universitySlug,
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

export type GoogleSignInResult = {
  userId: string;
  profile: LearnerProfile;
  /** True when Google returned no usable display name and one must be asked for. */
  needsName: boolean;
  /** True when an existing guest profile was upgraded instead of duplicated. */
  linkedGuest: boolean;
};

/**
 * Signs a student in with Google.
 *
 * The order matters: an existing Google identity is reused first; then the
 * current guest session is upgraded in place (so bookmarks, downloads and AI
 * history survive); then an existing account with the same verified email; only
 * then is a new account created. No duplicate profiles are made for a student
 * who already has one.
 */
export async function signInWithGoogle(
  identity: GoogleIdentity,
  currentUserId: string | null,
): Promise<GoogleSignInResult> {
  const email = identity.emailVerified ? identity.email : "";
  const providedName = cleanName(identity.name ?? "");
  const usableName = nameLooksUsable(providedName) ? providedName : "";

  let userId: string | null = null;
  let linkedGuest = false;

  const bySub = await one<{ id: string }>("SELECT id FROM users WHERE google_sub = ?", [identity.sub]);
  if (bySub) userId = bySub.id;

  // An existing account with the same Google-verified email wins over a guest
  // row on this browser. Upgrading the guest first would leave two accounts for
  // one person, which is exactly what must not happen.
  if (!userId && email) {
    const byEmail = await one<{ id: string }>("SELECT id FROM users WHERE lower(email) = ?", [email]);
    if (byEmail) {
      await run("UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL", [identity.sub, byEmail.id]);
      userId = byEmail.id;
    }
  }

  if (!userId && currentUserId) {
    await run("UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL", [identity.sub, currentUserId]);
    userId = currentUserId;
    linkedGuest = true;
  }

  if (!userId) {
    const id = randomUUID();
    await run(
      "INSERT INTO users (id, email, name, password_hash, role, google_sub) VALUES (?, ?, ?, ?, 'student', ?)",
      [id, email || `google-${id}@guest.oknotes.in`, usableName || "Student", GUEST_PASSWORD, identity.sub],
    );
    userId = id;
  }

  // Upgrade a guest's placeholder address only when the verified address is free.
  if (linkedGuest && email) {
    const taken = await one("SELECT id FROM users WHERE lower(email) = ? AND id <> ?", [email, userId]);
    if (!taken) await run("UPDATE users SET email = ? WHERE id = ?", [email, userId]);
  }

  let profile = await getLearner(userId);
  if (!profile) {
    await run("INSERT INTO learner_profiles (user_id, display_name, public_listing) VALUES (?, ?, 1)", [
      userId,
      usableName || "Student",
    ]);
    profile = await getLearner(userId);
  } else if (!nameLooksUsable(profile.displayName) && usableName) {
    await run("UPDATE learner_profiles SET display_name = ?, updated_at = datetime('now') WHERE user_id = ?", [
      usableName,
      userId,
    ]);
    await run("UPDATE users SET name = ? WHERE id = ?", [usableName, userId]);
    profile = await getLearner(userId);
  }

  if (!profile) throw new Error("The learner profile could not be created.");
  return {
    userId,
    profile,
    needsName: !nameLooksUsable(profile.displayName) || profile.displayName === "Student",
    linkedGuest,
  };
}

export type PublicLearner = {
  displayName: string;
  course: string | null;
  branch: string | null;
  semester: number | null;
  joined: string;
  universitySlug: string | null;
  universityName: string | null;
  universityShort: string | null;
};

export type PublicLearnerPage = {
  items: PublicLearner[];
  total: number;
  page: number;
  pages: number;
};

/** Only profiles that explicitly opted in. Never includes ids, emails or sessions. */
export async function listPublicLearners(options: {
  university?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<PublicLearnerPage> {
  const pageSize = Math.min(Math.max(options.pageSize ?? 24, 1), 60);
  const page = Math.max(options.page ?? 1, 1);
  const clauses = ["p.public_listing = 1"];
  const params: unknown[] = [];

  if (options.university) {
    clauses.push("p.university_slug = ?");
    params.push(options.university);
  }

  const where = `WHERE ${clauses.join(" AND ")}`;
  const totalRow = await one<{ count: number }>(
    `SELECT COUNT(*) AS count FROM learner_profiles p ${where}`,
    params,
  );
  const total = Number(totalRow?.count ?? 0);

  const rows = await all<{
    display_name: string;
    course: string | null;
    branch: string | null;
    semester: number | null;
    created_at: string;
    university_slug: string | null;
    university_name: string | null;
    university_short: string | null;
  }>(
    `SELECT p.display_name, p.course, p.branch, p.semester, p.created_at,
            p.university_slug, u.name AS university_name, u.short_name AS university_short
       FROM learner_profiles p
       LEFT JOIN universities u ON u.slug = p.university_slug
       ${where}
      ORDER BY p.created_at DESC
      LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );

  return {
    items: rows.map((row) => ({
      displayName: row.display_name,
      course: row.course,
      branch: row.branch,
      semester: row.semester === null ? null : Number(row.semester),
      joined: row.created_at,
      universitySlug: row.university_slug,
      universityName: row.university_name,
      universityShort: row.university_short,
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Public learner counts for every published university (zero included, so the
 * filter list stays complete), plus the number who have not chosen one.
 */
export async function learnerUniversityCounts(): Promise<{
  universities: (UniversityOption & { count: number })[];
  unselected: number;
}> {
  const rows = await all<{ slug: string; name: string; shortName: string; count: number }>(
    `SELECT u.slug, u.name, u.short_name AS shortName, COUNT(p.user_id) AS count
       FROM universities u
       LEFT JOIN learner_profiles p ON p.university_slug = u.slug AND p.public_listing = 1
      WHERE u.status = 'published'
      GROUP BY u.id
      ORDER BY count DESC, u.name`,
  );
  const unselected = await one<{ count: number }>(
    `SELECT COUNT(*) AS count FROM learner_profiles WHERE public_listing = 1 AND university_slug IS NULL`,
  );
  return {
    universities: rows.map((row) => ({ ...row, count: Number(row.count) })),
    unselected: Number(unselected?.count ?? 0),
  };
}

export async function countLearners(): Promise<{ total: number; publicCount: number }> {
  const row = await one<{ total: number; publicCount: number }>(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN public_listing = 1 THEN 1 ELSE 0 END) AS publicCount
       FROM learner_profiles`,
  );
  return { total: Number(row?.total ?? 0), publicCount: Number(row?.publicCount ?? 0) };
}
