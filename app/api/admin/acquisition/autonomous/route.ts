import { NextResponse } from "next/server";

import { run, one } from "@/lib/db";
import { recordAudit } from "@/lib/admin";
import { fail, guardOrigin, ok, requireAdminApi } from "@/lib/http";

export const runtime = "nodejs";

const KEY_ENABLED = "autonomous_publishing_enabled";
const KEY_UNTIL = "autonomous_publishing_until";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const enabled = await one<{ value: string }>("SELECT value FROM acquisition_settings WHERE key=?", [KEY_ENABLED]);
  const until = await one<{ value: string }>("SELECT value FROM acquisition_settings WHERE key=?", [KEY_UNTIL]);
  const now = new Date();
  const untilDate = until?.value ? new Date(until.value) : null;
  const active = enabled?.value === "1" && !!untilDate && untilDate > now;
  return ok({ enabled: enabled?.value === "1", until: until?.value ?? null, active });
}

export async function PATCH(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  let body: { enabled?: boolean; days?: number; kill?: boolean };
  try { body = await request.json(); } catch { return fail("Expected JSON body.", 400); }

  if (body.kill) {
    await run(`INSERT INTO acquisition_settings (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, [KEY_ENABLED, "0"]);
    await recordAudit(auth.user.id, "kill", "autonomous_publishing", null, "disabled");
    return ok({ message: "Autonomous publishing disabled." });
  }

  const enabled = body.enabled === true;
  await run(`INSERT INTO acquisition_settings (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, [KEY_ENABLED, enabled ? "1" : "0"]);

  if (enabled) {
    const days = Math.min(Math.max(Number(body.days) || 14, 1), 30);
    const until = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    await run(`INSERT INTO acquisition_settings (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, [KEY_UNTIL, until]);
    await recordAudit(auth.user.id, "enable", "autonomous_publishing", null, `${days} days`);
    return ok({ message: `Autonomous publishing enabled for ${days} days.`, until });
  }

  await recordAudit(auth.user.id, "disable", "autonomous_publishing", null, "manual");
  return ok({ message: "Autonomous publishing disabled." });
}