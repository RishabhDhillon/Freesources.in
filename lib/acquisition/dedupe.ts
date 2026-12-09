/**
 * Duplicate detection (Crawler v2, Phase 2).
 *
 * Exact duplicates use SHA-256. Near-duplicates use a 64-bit SimHash over token
 * shingles of the text layer: a re-upload, a re-print or an OCR pass of the same
 * pages lands within a small Hamming distance.
 *
 * Scans without a text layer have no SimHash, so only the exact hash applies
 * until Phase 4 OCR exists.
 */
import { all, one, run } from "../db";

const SHINGLE_SIZE = 3;
const NEAR_DUPLICATE_DISTANCE = 4;

export function textShingles(text: string, size = SHINGLE_SIZE): string[] {
  const tokens = text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  if (tokens.length <= size) return tokens.length ? [tokens.join(" ")] : [];
  const shingles: string[] = [];
  for (let index = 0; index + size <= tokens.length; index += 1) {
    shingles.push(tokens.slice(index, index + size).join(" "));
  }
  return shingles;
}

/** 32-bit FNV-1a, stable across runs and platforms. */
export function hash32(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 64-bit SimHash as 16 hex characters. Empty text gives "0". */
export function simhash64(text: string): string {
  const shingles = textShingles(text);
  if (!shingles.length) return "0".repeat(16);
  const counters = new Array<number>(64).fill(0);
  for (const shingle of shingles) {
    const low = hash32(shingle);
    const high = hash32(`${shingle}#1`);
    for (let bit = 0; bit < 32; bit += 1) {
      counters[bit] += (low >>> bit) & 1 ? 1 : -1;
      counters[bit + 32] += (high >>> bit) & 1 ? 1 : -1;
    }
  }
  let result = 0n;
  for (let bit = 63; bit >= 0; bit -= 1) {
    result = (result << 1n) | (counters[bit] > 0 ? 1n : 0n);
  }
  return result.toString(16).padStart(16, "0");
}

export function hammingDistance(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return Number.MAX_SAFE_INTEGER;
  let distance = 0;
  for (let index = 0; index < a.length; index += 1) {
    const left = parseInt(a[index], 16);
    const right = parseInt(b[index], 16);
    if (Number.isNaN(left) || Number.isNaN(right)) return Number.MAX_SAFE_INTEGER;
    let xor = left ^ right;
    while (xor) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

export type DuplicateCheck = {
  duplicateOf: string | null;
  kind: "sha256" | "near" | null;
  similarity: number;
  simhash?: string;
};

/**
 * Looks for the same file (exact) or the same content (near) in this job's own
 * fingerprints and in already published documents.
 *
 * `duplicateOf` is the job id, or `resource:<id>` for a published resource.
 */
export async function checkDuplicate(input: {
  sha256: string;
  text: string;
  jobId: string;
  pages: number;
}): Promise<DuplicateCheck> {
  const exact = await one<{ job_id: string }>(
    "SELECT job_id FROM resource_fingerprints WHERE sha256 = ? AND job_id <> ? LIMIT 1",
    [input.sha256, input.jobId],
  );
  if (exact) return { duplicateOf: exact.job_id, kind: "sha256", similarity: 1 };

  const published = await one<{ id: string }>(
    `SELECT r.id FROM resources r JOIN document_versions dv ON dv.resource_id = r.id
      WHERE dv.sha256 = ? LIMIT 1`,
    [input.sha256],
  ).catch(() => undefined);
  if (published) return { duplicateOf: `resource:${published.id}`, kind: "sha256", similarity: 1 };

  const simhash = simhash64(input.text);
  if (simhash === "0".repeat(16)) return { duplicateOf: null, kind: null, similarity: 0, simhash };

  const rows = await all<{ job_id: string; simhash: string; pages: number | null }>(
    `SELECT job_id, simhash, pages FROM resource_fingerprints
      WHERE job_id <> ? AND simhash IS NOT NULL AND simhash <> ? ORDER BY created_at DESC LIMIT 200`,
    [input.jobId, "0".repeat(16)],
  );
  let best: { jobId: string; distance: number } | null = null;
  for (const row of rows) {
    const distance = hammingDistance(simhash, row.simhash);
    if (distance <= NEAR_DUPLICATE_DISTANCE && (!best || distance < best.distance)) {
      best = { jobId: row.job_id, distance };
    }
  }
  if (best) {
    return { duplicateOf: best.jobId, kind: "near", similarity: 1 - best.distance / 64, simhash };
  }
  return { duplicateOf: null, kind: null, similarity: 0, simhash };
}

export async function recordFingerprint(input: {
  sha256: string;
  jobId: string;
  simhash: string;
  pages: number;
  quality: number;
}): Promise<void> {
  await run(
    `INSERT INTO resource_fingerprints (id, sha256, simhash, phash, job_id, pages, quality)
     VALUES (?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(sha256) DO UPDATE SET job_id = excluded.job_id, simhash = excluded.simhash,
       pages = excluded.pages, quality = excluded.quality`,
    [`fp-${input.sha256.slice(0, 32)}`, input.sha256, input.simhash, input.jobId, input.pages, input.quality],
  ).catch(() => undefined);
}
