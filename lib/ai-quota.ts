import { one, run } from "./db";

/**
 * Per-learner AI budget.
 *
 * Every AI action in Parrot is charged to the student's internal profile id and
 * checked on the server before the model is called, so a modified client cannot
 * obtain an answer it has not paid for. Anonymous visitors are not charged here;
 * they are held to the per-IP request rate limit instead, because there is no
 * profile to charge and a name alone is not an identity.
 *
 * The numbers are deliberately modest: they keep a single account from spending
 * the site's provider budget, while leaving a normal study session untouched.
 */

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

export function limits() {
  return {
    dailyRequests: envInt("LEARNER_DAILY_AI_REQUESTS", 60),
    dailyPdfs: envInt("LEARNER_DAILY_PDFS", 8),
    dailyTokens: envInt("LEARNER_DAILY_AI_TOKENS", 400_000),
  };
}

export type QuotaSnapshot = {
  charged: boolean;
  allowed: boolean;
  reason?: string;
  requests: number;
  limit: number;
  pdfs: number;
  pdfLimit: number;
  tokens: number;
  tokenLimit: number;
  remaining: number;
};

type UsageRow = {
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  pdfs: number;
  images: number;
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function readUsage(userId: string): Promise<UsageRow> {
  const row = await one<UsageRow>(
    `SELECT requests, prompt_tokens, completion_tokens, pdfs, images
       FROM learner_ai_usage WHERE user_id = ? AND day = ?`,
    [userId, today()],
  );
  return {
    requests: Number(row?.requests ?? 0),
    prompt_tokens: Number(row?.prompt_tokens ?? 0),
    completion_tokens: Number(row?.completion_tokens ?? 0),
    pdfs: Number(row?.pdfs ?? 0),
    images: Number(row?.images ?? 0),
  };
}

async function bump(userId: string, column: "requests" | "pdfs" | "images"): Promise<void> {
  await run(
    `INSERT INTO learner_ai_usage (user_id, day, ${column}) VALUES (?, ?, 1)
       ON CONFLICT(user_id, day) DO UPDATE SET ${column} = ${column} + 1`,
    [userId, today()],
  );
}

/** Charges one request. Call before the model runs, and only act if allowed. */
export async function consumeRequest(userId: string | null): Promise<QuotaSnapshot> {
  const config = limits();
  if (!userId) {
    return {
      charged: false,
      allowed: true,
      requests: 0,
      limit: config.dailyRequests,
      pdfs: 0,
      pdfLimit: config.dailyPdfs,
      tokens: 0,
      tokenLimit: config.dailyTokens,
      remaining: config.dailyRequests,
    };
  }

  const usage = await readUsage(userId);
  const tokens = usage.prompt_tokens + usage.completion_tokens;
  const exhausted =
    usage.requests >= config.dailyRequests
      ? `You have used today's ${config.dailyRequests} Parrot questions. The limit resets at midnight UTC.`
      : tokens >= config.dailyTokens
        ? "You have used today's AI allowance for this profile. It resets at midnight UTC."
        : null;

  if (exhausted) {
    return {
      charged: true,
      allowed: false,
      reason: exhausted,
      requests: usage.requests,
      limit: config.dailyRequests,
      pdfs: usage.pdfs,
      pdfLimit: config.dailyPdfs,
      tokens,
      tokenLimit: config.dailyTokens,
      remaining: 0,
    };
  }

  await bump(userId, "requests");
  return {
    charged: true,
    allowed: true,
    requests: usage.requests + 1,
    limit: config.dailyRequests,
    pdfs: usage.pdfs,
    pdfLimit: config.dailyPdfs,
    tokens,
    tokenLimit: config.dailyTokens,
    remaining: Math.max(0, config.dailyRequests - usage.requests - 1),
  };
}

/** Records the provider's own token counts when it reports them. */
export async function recordTokens(userId: string | null, usage?: Record<string, number>): Promise<void> {
  if (!userId || !usage) return;
  const prompt = Number(usage.prompt_tokens ?? usage.promptTokens ?? 0) || 0;
  const completion = Number(usage.completion_tokens ?? usage.completionTokens ?? 0) || 0;
  if (prompt === 0 && completion === 0) return;
  await run(
    `INSERT INTO learner_ai_usage (user_id, day, prompt_tokens, completion_tokens) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         prompt_tokens = prompt_tokens + excluded.prompt_tokens,
         completion_tokens = completion_tokens + excluded.completion_tokens`,
    [userId, today(), prompt, completion],
  );
}

export async function canGeneratePdf(userId: string | null): Promise<boolean> {
  if (!userId) return true;
  const usage = await readUsage(userId);
  return usage.pdfs < limits().dailyPdfs;
}

export async function recordPdf(userId: string | null): Promise<void> {
  if (!userId) return;
  await bump(userId, "pdfs");
}

/** Counts an image the student attached to a Parrot question. */
export async function recordImage(userId: string | null, count = 1): Promise<void> {
  if (!userId) return;
  for (let index = 0; index < Math.min(count, 3); index += 1) await bump(userId, "images");
}
