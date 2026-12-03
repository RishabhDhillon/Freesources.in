import type { D1DatabaseLike } from "./database/d1";

/**
 * The single data-access port for the whole site.
 *
 * Historically every query went through a synchronous `better-sqlite3`
 * connection. That cannot work on Cloudflare Workers, where the database is D1
 * (asynchronous) and the filesystem does not exist. This module keeps the same
 * `one` / `all` / `run` vocabulary but every call is asynchronous, and the
 * driver is chosen once per runtime:
 *
 * - workerd                  → Cloudflare D1 binding (`env.DB`)
 * - Node (dev, scripts, CI)  → SQLite file through better-sqlite3
 *
 * Call sites only needed an `await`; nothing about the SQL or the row shapes
 * changed.
 */

export type Row = Record<string, unknown>;

export type DbStatement = { sql: string; params?: unknown[] };

export type DbClient = {
  /** "sqlite" on Node, "d1" on Cloudflare Workers. */
  readonly kind: "sqlite" | "d1";
  all<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  /**
   * Applies several statements atomically. D1 batches them; SQLite wraps them in
   * a transaction. Undefined on no driver.
   */
  batch(statements: DbStatement[]): Promise<void>;
  /** Creates the bootstrap administrator when the database has none. */
  bootstrapAdmin(): Promise<void>;
};

/**
 * True inside the Cloudflare Workers runtime. OpenNext does not expose a version
 * flag, so detect workerd itself; this is the documented marker and it is not
 * present under Node (`next dev`, `next start`, scripts).
 */
export function isWorkersRuntime(): boolean {
  return (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent === "Cloudflare-Workers";
}

let client: Promise<DbClient> | null = null;

async function connect(): Promise<DbClient> {
  if (isWorkersRuntime()) {
    const { createD1Client, getD1Binding } = await import("./database/d1");
    return createD1Client(await getD1Binding());
  }
  const { createSqliteClient } = await import("./database/sqlite");
  return createSqliteClient();
}

/** The shared client for this runtime (one connection/binding per instance). */
export function db(): Promise<DbClient> {
  client ??= connect().catch((error: unknown) => {
    // Do not cache a failed connection: a later call may succeed once the
    // configuration is fixed.
    client = null;
    throw error;
  });
  return client;
}

/** Convenience helper: fetch the first row or undefined. */
export async function one<T = Row>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await db()).one<T>(sql, params);
}

/** Convenience helper: fetch all rows. */
export async function all<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db()).all<T>(sql, params);
}

/** Convenience helper: run a mutation and return the change info. */
export async function run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
  return (await db()).run(sql, params);
}

/** Applies several statements atomically. */
export async function batch(statements: DbStatement[]): Promise<void> {
  return (await db()).batch(statements);
}

/** Creates the bootstrap administrator when the database has none. */
export async function ensureAdminAccount(): Promise<void> {
  return (await db()).bootstrapAdmin();
}

/** Runs raw DDL/script text (no parameters). */
export async function exec(sql: string): Promise<void> {
  return (await db()).exec(sql);
}

/**
 * Runs a unit of work against the shared database.
 *
 * D1 has no interactive transactions (only `batch` over pre-built statements),
 * so this no longer wraps the statements in BEGIN/COMMIT. On SQLite the write
 * itself is still atomic per statement; multi-statement admin flows rely on
 * this helper for readability only. Keep batches small and idempotent.
 */
export async function transaction<T>(fn: () => Promise<T> | T): Promise<T> {
  await db();
  return fn();
}

/** Re-exported so callers can describe which driver is active in logs. */
export type { D1DatabaseLike };
