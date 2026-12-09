import { NextResponse } from "next/server";

import { all } from "@/lib/db";
import { requireAdminApi } from "@/lib/http";
import { getSettings, setSetting, auditAcquisition } from "@/lib/acquisition/store";
import { generateSheet, listPendingSheets } from "@/lib/academic/revision-content";
import { searchProviderInfo, aiProviderInfo } from "@/lib/acquisition/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Autonomous tick, invoked by the Cloudflare Cron Trigger on this Worker.
 *
 * What it does, in order, and nothing else:
 *   1. Verifies the caller: the cron's shared token, or a signed-in admin.
 *   2. Refuses to run unless the 14-day autonomous window is active.
 *   3. Generates a bounded amount of self-made revision material (the part of
 *      the pipeline that is safe to run unattended: no external document is
 *      downloaded or published here).
 *   4. Records the tick and its outcome so the dashboard can prove it ran.
 *
 * It deliberately does NOT auto-publish externally collected documents: the
 * validation gates for that are strict and a bad publish is not reversible by a
 * retry. The audit record says so rather than implying more autonomy than runs.
 */

const KEY_ENABLED = "autonomous_publishing_enabled";
const KEY_UNTIL = "autonomous_publishing_until";
const KEY_LAST_TICK = "autonomous_last_tick_at";
const KEY_LAST_RESULT = "autonomous_last_tick_result";

function authorised(request: Request): boolean {
  const token = process.env.ACQUISITION_TICK_TOKEN;
  const supplied = request.headers.get("x-acquisition-tick");
  return Boolean(token && supplied && supplied === token);
}

export async function POST(request: Request) {
  let actor: string | null = null;
  if (!authorised(request)) {
    const auth = await requireAdminApi();
    if (auth.error) return auth.error;
    actor = auth.user.id;
  }

  const settings = await getSettings();
  const until = settings[KEY_UNTIL] ? new Date(settings[KEY_UNTIL]) : null;
  const active = settings[KEY_ENABLED] === "1" && !!until && until.getTime() > Date.now();
  if (!active) {
    return NextResponse.json(
      {
        ok: true,
        skipped: true,
        reason: settings[KEY_ENABLED] !== "1" ? "Autonomous mode is disabled." : "The autonomous window has expired.",
        until: settings[KEY_UNTIL] || null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const started = Date.now();
  const pending = await listPendingSheets(2);
  const generated = [];
  for (const item of pending) generated.push(await generateSheet(item.unit, item.kind));

  const remaining = (await listPendingSheets(200)).length;
  const failures = generated.filter((entry) => !entry.ok);

  const summary = {
    at: new Date().toISOString(),
    ms: Date.now() - started,
    generated: generated.length - failures.length,
    failed: failures.length,
    remaining,
    ai: aiProviderInfo().configured,
    search: searchProviderInfo().configured,
    failures: failures.slice(0, 3).map((entry) => ({ code: entry.subjectCode, unit: entry.unitNo, kind: entry.kind, error: entry.error })),
  };

  await setSetting(KEY_LAST_TICK, summary.at);
  await setSetting(KEY_LAST_RESULT, JSON.stringify(summary).slice(0, 1800));
  await auditAcquisition(actor, "autonomous.tick", "acquisition", null, summary);

  return NextResponse.json(
    { ok: failures.length === 0, ...summary },
    { status: failures.length && !generated.length ? 502 : 200, headers: { "Cache-Control": "no-store" } },
  );
}

/** Read-only status used by the dashboard. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const settings = await getSettings();
  const until = settings[KEY_UNTIL] ? new Date(settings[KEY_UNTIL]) : null;
  const runs = await all<{ action: string; detail: string | null; created_at: string }>(
    "SELECT action, detail, created_at FROM audit_log WHERE action LIKE 'autonomous.%' ORDER BY created_at DESC LIMIT 5",
  );
  return NextResponse.json(
    {
      enabled: settings[KEY_ENABLED] === "1",
      until: settings[KEY_UNTIL] || null,
      active: settings[KEY_ENABLED] === "1" && !!until && until.getTime() > Date.now(),
      remainingMs: until ? Math.max(0, until.getTime() - Date.now()) : 0,
      lastTickAt: settings[KEY_LAST_TICK] || null,
      lastResult: settings[KEY_LAST_RESULT] ? JSON.parse(settings[KEY_LAST_RESULT]) : null,
      recent: runs,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
