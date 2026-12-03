/**
 * Runs once per server instance, before requests are served.
 *
 * The database is now reached through the async port in `lib/db.ts`: Cloudflare
 * D1 on Workers, SQLite on Node. The only start-up work left is the bootstrap
 * administrator, which every driver implements idempotently (an existing admin
 * is never touched). D1 databases restored from `db/d1-data/data.sql` already
 * carry their admins, so this is normally a no-op there.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  try {
    const { ensureAdminAccount, isWorkersRuntime } = await import("./lib/db");
    await ensureAdminAccount();
    console.info(
      `[freeresources] Database ready (${isWorkersRuntime() ? "Cloudflare D1" : "SQLite"}); administrator bootstrap checked.`,
    );
  } catch (error) {
    console.error(
      `[freeresources] Database start-up check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
