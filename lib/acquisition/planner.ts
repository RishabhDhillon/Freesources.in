/**
 * Coverage planner (Crawler v2, Phase 2).
 *
 * Replaces the plain "subjects with no syllabus" query with a priority list:
 *
 *   priority = demand × gap × freshness × backoff
 *
 * `demand`   1 + ln(1 + misses in the last 30 days), from `search_queries`
 *            (this repo has no separate search-miss log — documented deviation)
 * `gap`      (target − have) / target, target 1 per kind unless configured
 * `freshness` 1 when never attempted, else min(1, days since attempt / 7)
 * `backoff`  attempts < 3 → 1, < 5 → 7-day cooldown, else 30-day cooldown
 *
 * The planner is used only when `planner_enabled=1`; the caller falls back to
 * `listCoverageGaps()` on any error.
 */
import { all, one, run } from "../db";
import type { DocKind } from "./universities/types";

export type PlannerTarget = {
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  semester: number;
  programmeShort: string;
  branchName: string | null;
  universitySlug: string;
  curriculumId: string | null;
  kind: DocKind;
  targetCount: number;
  haveCount: number;
  attempts: number;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  demand: number;
  gap: number;
  freshness: number;
  backoff: number;
  priority: number;
};

const DAY_MS = 86_400_000;

export function backoffFactor(attempts: number): number {
  if (attempts < 3) return 1;
  if (attempts < 5) return 1 / 7;
  return 1 / 30;
}

export function freshnessFactor(lastAttemptAt: string | null, now = Date.now()): number {
  if (!lastAttemptAt) return 1;
  const days = (now - new Date(lastAttemptAt).getTime()) / DAY_MS;
  if (!Number.isFinite(days)) return 1;
  return Math.max(0, Math.min(1, days / 7));
}

export function demandFactor(misses: number): number {
  return 1 + Math.log(1 + Math.max(0, misses));
}

export function gapFactor(target: number, have: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(1, (target - have) / target));
}

export function priorityOf(input: { demand: number; gap: number; freshness: number; backoff: number }): number {
  return Math.round(input.demand * input.gap * input.freshness * input.backoff * 1000) / 1000;
}

export function inCooldown(nextAttemptAt: string | null, now = Date.now()): boolean {
  if (!nextAttemptAt) return false;
  return new Date(nextAttemptAt).getTime() > now;
}

/** Cooldown end for an attempt count: 7 days under five attempts, else 30. */
export function nextAttemptFor(attempts: number, now = Date.now()): string | null {
  if (attempts < 3) return null;
  const days = attempts < 5 ? 7 : 30;
  return new Date(now + days * DAY_MS).toISOString();
}

/** Rows from `coverage_targets` for one university and kind, keyed for lookup. */
async function targetRows(universitySlug: string): Promise<Map<string, { attempts: number; last_attempt_at: string | null; next_attempt_at: string | null; target_count: number }>> {
  const rows = await all<{
    subject_id: string;
    kind: string;
    target_count: number;
    attempts: number;
    last_attempt_at: string | null;
    next_attempt_at: string | null;
  }>("SELECT subject_id, kind, target_count, attempts, last_attempt_at, next_attempt_at FROM coverage_targets WHERE university = ?", [
    universitySlug,
  ]);
  return new Map(rows.map((row) => [`${row.subject_id}:${row.kind}`, row]));
}

export async function planTargets(
  universitySlug: string,
  limit: number,
  kind: DocKind = "syllabus",
  now = Date.now(),
): Promise<PlannerTarget[]> {
  const targets = await targetRows(universitySlug).catch(() => new Map());

  const subjects = await all<{
    id: string;
    name: string;
    code: string | null;
    semester: number;
    programme_short: string;
    branch_name: string | null;
    curriculum_id: string | null;
    have: number;
    misses: number;
  }>(
    `SELECT s.id, s.name, s.code, s.semester, p.short_name AS programme_short, b.name AS branch_name,
            (SELECT cu.id FROM curricula cu WHERE cu.university_id=s.university_id AND cu.programme_id=s.programme_id
              AND IFNULL(cu.branch_id,'')=IFNULL(s.branch_id,'') ORDER BY cu.status='active' DESC LIMIT 1) AS curriculum_id,
            (SELECT COUNT(*) FROM resources r JOIN categories c ON c.id=r.category_id
              WHERE r.subject_id=s.id AND r.status='published' AND c.group_slug='syllabus') AS have,
            (SELECT COUNT(*) FROM search_queries sq
              WHERE sq.created_at >= datetime('now','-30 days') AND lower(sq.query) LIKE '%' || lower(s.name) || '%') AS misses
       FROM subjects s JOIN universities u ON u.id=s.university_id
       JOIN programmes p ON p.id=s.programme_id LEFT JOIN branches b ON b.id=s.branch_id
      WHERE u.slug=? AND s.status='published'
      ORDER BY s.semester, s.name`,
    [universitySlug],
  );

  const plan: PlannerTarget[] = [];
  for (const subject of subjects) {
    const key = `${subject.id}:${kind}`;
    const stored = targets.get(key);
    const targetCount = Math.max(1, Number(stored?.target_count ?? 1));
    const haveCount = Number(subject.have ?? 0);
    const attempts = Number(stored?.attempts ?? 0);
    const demand = demandFactor(Number(subject.misses ?? 0));
    const gap = gapFactor(targetCount, haveCount);
    const freshness = freshnessFactor(stored?.last_attempt_at ?? null, now);
    const backoff = backoffFactor(attempts);
    plan.push({
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      semester: subject.semester,
      programmeShort: subject.programme_short,
      branchName: subject.branch_name,
      universitySlug,
      curriculumId: subject.curriculum_id,
      kind,
      targetCount,
      haveCount,
      attempts,
      lastAttemptAt: stored?.last_attempt_at ?? null,
      nextAttemptAt: stored?.next_attempt_at ?? null,
      demand: Math.round(demand * 100) / 100,
      gap: Math.round(gap * 100) / 100,
      freshness: Math.round(freshness * 100) / 100,
      backoff,
      priority: priorityOf({ demand, gap, freshness, backoff }),
    });
  }

  return plan
    .filter((target) => target.gap > 0 && !inCooldown(target.nextAttemptAt, now))
    .sort((a, b) => b.priority - a.priority || a.semester - b.semester)
    .slice(0, Math.max(1, limit));
}

/** Records that a target was attempted, and schedules its cooldown. */
export async function recordTargetAttempt(target: PlannerTarget, discovered: number): Promise<void> {
  const attempts = target.attempts + 1;
  const next = nextAttemptFor(attempts);
  await run(
    `INSERT INTO coverage_targets (id, university, subject_id, kind, target_count, have_count, attempts,
        last_attempt_at, next_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
     ON CONFLICT(university, subject_id, kind) DO UPDATE SET
       attempts = excluded.attempts, last_attempt_at = datetime('now'),
       next_attempt_at = excluded.next_attempt_at, have_count = excluded.have_count,
       target_count = excluded.target_count`,
    [
      `ct-${target.subjectId}-${target.kind}`,
      target.universitySlug,
      target.subjectId,
      target.kind,
      target.targetCount,
      target.haveCount + Math.max(0, discovered),
      attempts,
      next,
    ],
  );
}

/** Current coverage row, for tests and the admin view. */
export async function coverageTargetFor(university: string, subjectId: string, kind: string) {
  return await one<{ attempts: number; next_attempt_at: string | null }>(
    "SELECT attempts, next_attempt_at FROM coverage_targets WHERE university=? AND subject_id=? AND kind=?",
    [university, subjectId, kind],
  );
}
