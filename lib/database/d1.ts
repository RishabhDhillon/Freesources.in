import { randomBytes, scryptSync } from "node:crypto";

import type { DbClient } from "../db";
import {
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_PASSWORD,
  MIN_ADMIN_PASSWORD_LENGTH,
} from "./shared";

/**
 * Cloudflare D1 driver.
 *
 * The binding is reached through OpenNext's `getCloudflareContext()`, which is
 * the only supported way for a Next.js server component or route handler to see
 * `env.DB`. It is imported dynamically so the plain Node build never loads the
 * Cloudflare package.
 */

type D1Meta = { changes?: number; last_row_id?: number; duration?: number };

type D1Result<T> = {
  results?: T[];
  success?: boolean;
  meta?: D1Meta;
};

type D1PreparedStatement = {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result<never>>;
};

export type D1DatabaseLike = {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result<never>[]>;
};

let bound: D1DatabaseLike | null = null;

/** Reads the D1 binding from the Cloudflare context, or throws a clear error. */
export async function getD1Binding(): Promise<D1DatabaseLike> {
  if (bound) return bound;

  const mod = (await import("@opennextjs/cloudflare")) as unknown as {
    getCloudflareContext: (options?: { async?: boolean }) => unknown;
  };

  let context: unknown;
  try {
    context = await mod.getCloudflareContext({ async: true });
  } catch {
    context = mod.getCloudflareContext();
  }

  const env = (context as { env?: Record<string, unknown> } | undefined)?.env;
  const database = env?.DB as D1DatabaseLike | undefined;
  if (!database) {
    throw new Error(
      "The D1 binding `DB` is not available. Add it to the Worker configuration (wrangler.jsonc → d1_databases) and redeploy.",
    );
  }

  bound = database;
  return database;
}

/**
 * D1 rejects `undefined` and booleans as bound values; SQLite accepts NULL and
 * 0/1. Normalise once here so call sites can keep passing plain objects.
 */
function normalise(params: unknown[] = []): unknown[] {
  return params.map((value) => {
    if (value === undefined) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    return value;
  });
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL_ENV);
}

/**
 * Same administrator-bootstrap policy as the SQLite driver. Runs once when the
 * Worker instance starts (see instrumentation.ts): a D1 database restored from
 * `db/d1-data/data.sql` already carries its admins, so this is normally a no-op.
 */
async function ensureD1Admin(database: D1DatabaseLike): Promise<void> {
  const admins = await database.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").first<{ c: number }>();
  if (Number(admins?.c ?? 0) > 0) return;

  const email = (process.env.ADMIN_EMAIL ?? DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
  const configured = process.env.ADMIN_PASSWORD?.trim() ?? "";

  if (isProductionRuntime()) {
    if (!configured || configured === DEFAULT_ADMIN_PASSWORD || configured.length < MIN_ADMIN_PASSWORD_LENGTH) {
      console.error(
        `[freeresources] No administrator exists and ADMIN_PASSWORD is missing, too short (< ${MIN_ADMIN_PASSWORD_LENGTH}) or the documented development password. Refusing to create one.`,
      );
      return;
    }
  }

  const password = configured || DEFAULT_ADMIN_PASSWORD;
  const salt = randomBytes(16).toString("hex");
  const hash = `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;

  await database
    .prepare(
      "INSERT INTO users (id, email, name, password_hash, role) VALUES (lower(hex(randomblob(16))), ?, ?, ?, 'admin')",
    )
    .bind(email, "Administrator", hash)
    .run();
}

export function createD1Client(database: D1DatabaseLike): DbClient {
  return {
    kind: "d1",
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const result = await database
        .prepare(sql)
        .bind(...normalise(params))
        .all<T>();
      return result.results ?? [];
    },
    async one<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const result = await database
        .prepare(sql)
        .bind(...normalise(params))
        .first<T>();
      return result ?? undefined;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const result = await database
        .prepare(sql)
        .bind(...normalise(params))
        .run();
      return { changes: Number(result.meta?.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      await database.prepare(sql).run();
    },
    async batch(statements) {
      if (statements.length === 0) return;
      await database.batch(
        statements.map((statement) =>
          database.prepare(statement.sql).bind(...normalise(statement.params ?? [])),
        ),
      );
    },
    async bootstrapAdmin() {
      await ensureD1Admin(database);
    },
  };
}
