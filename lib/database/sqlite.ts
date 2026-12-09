import { randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { DbClient } from "../db";
import {
  addColumnIfMissing,
  BASELINE_DATABASE_PATH,
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_PASSWORD,
  MIN_ADMIN_PASSWORD_LENGTH,
} from "./shared";

/**
 * Node-only driver.
 *
 * `better-sqlite3` is a native addon: it cannot load in workerd and it must not
 * end up in the Cloudflare Worker bundle. The specifier is therefore built at
 * runtime and marked `turbopackIgnore`, so the bundler leaves the import alone
 * instead of tracing the package into every server chunk. On Workers this
 * module is never imported (see `lib/db.ts`), so the import never runs.
 */

type SqliteStatement = {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
};

type SqliteDatabase = {
  pragma(source: string): unknown;
  exec(source: string): void;
  prepare(source: string): SqliteStatement;
  transaction<T extends (...args: never[]) => void>(fn: T): T;
};

type BetterSqlite3 = new (file: string) => SqliteDatabase;

let instance: SqliteDatabase | null = null;
let opening: Promise<SqliteDatabase> | null = null;

/** Resolved lazily so a worker that loads .env after imports still gets the path. */
export function sqlitePath(): string {
  if (process.env.DATABASE_PATH) return path.resolve(process.env.DATABASE_PATH);
  // Vercel's runtime filesystem is read-only apart from /tmp. Cloudflare
  // Workers use D1 and never reach this code path.
  if (process.env.VERCEL) return path.join("/tmp", "freeresources.db");
  return BASELINE_DATABASE_PATH;
}

function applySchema(db: SqliteDatabase): void {
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));

  // Additive acquisition schema (AKTU academic intelligence). Kept in its own
  // file so the baseline schema stays readable and both stay idempotent.
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "acquisition.sql"), "utf8"));

  for (const addition of addColumnIfMissing()) {
    const columns = db.prepare(`PRAGMA table_info(${addition.table})`).all() as { name: string }[];
    if (!columns.some((column) => column.name === addition.column)) db.exec(addition.ddl);
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_resources_college ON resources(college_id)");
}

async function open(): Promise<SqliteDatabase> {
  const file = sqlitePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const specifier = ["better", "sqlite3"].join("-");
  const imported = (await import(/* turbopackIgnore: true */ specifier)) as
    | { default: BetterSqlite3 }
    | BetterSqlite3;
  const Database = (typeof imported === "function" ? imported : imported.default) as BetterSqlite3;

  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  applySchema(db);
  ensureSqliteAdmin(db);
  return db;
}

async function database(): Promise<SqliteDatabase> {
  if (instance) return instance;
  opening ??= open().then((db) => {
    instance = db;
    return db;
  });
  return opening;
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL_ENV);
}

/**
 * Guarantees an administrator exists so /admin is reachable in every
 * environment. Security rules (unchanged from the original implementation):
 *
 * - Existing administrators are never touched or overwritten.
 * - The check is for an `admin` row, not just any user: a student signing up
 *   first must not permanently block administrator bootstrap.
 * - Outside production, the documented development password is used when
 *   `ADMIN_PASSWORD` is unset, so a fresh checkout works offline.
 * - In production, bootstrap only runs with an explicit `ADMIN_PASSWORD` that
 *   is not the documented development password and is at least 12 characters.
 */
function ensureSqliteAdmin(db: SqliteDatabase): void {
  const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number };
  if (Number(admins.c) > 0) return;

  const email = (process.env.ADMIN_EMAIL ?? DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
  const configured = process.env.ADMIN_PASSWORD?.trim() ?? "";

  if (isProductionRuntime()) {
    if (!configured) {
      console.error(
        "[freeresources] No administrator exists and ADMIN_PASSWORD is not set. Refusing to create an account with the development password in production; set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) and restart.",
      );
      return;
    }
    if (configured === DEFAULT_ADMIN_PASSWORD || configured.length < MIN_ADMIN_PASSWORD_LENGTH) {
      console.error(
        `[freeresources] Refusing to create the administrator: ADMIN_PASSWORD is the documented development password or shorter than ${MIN_ADMIN_PASSWORD_LENGTH} characters.`,
      );
      return;
    }
    if (email === DEFAULT_ADMIN_EMAIL) {
      console.warn(
        "[freeresources] ADMIN_EMAIL is unset, so the administrator uses the documented address. Set ADMIN_EMAIL to a mailbox you control.",
      );
    }
  }

  const password = configured || DEFAULT_ADMIN_PASSWORD;
  const salt = randomBytes(16).toString("hex");
  const hash = `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;

  try {
    db.prepare(
      "INSERT INTO users (id, email, name, password_hash, role) VALUES (lower(hex(randomblob(16))), ?, ?, ?, 'admin')",
    ).run(email, "Administrator", hash);
  } catch {
    console.error(
      `[freeresources] Could not create the administrator: ${email} already exists as a non-admin account. Promote it deliberately or choose another ADMIN_EMAIL.`,
    );
    return;
  }

  if (configured) {
    console.info("[freeresources] Created the bootstrap administrator from ADMIN_EMAIL / ADMIN_PASSWORD.");
  } else {
    console.warn(
      "[freeresources] Created the local administrator with the development password. Set ADMIN_EMAIL and ADMIN_PASSWORD to override it; production refuses this password.",
    );
  }
}

export function createSqliteClient(): DbClient {
  return {
    kind: "sqlite",
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const db = await database();
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
    async one<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const db = await database();
      return db.prepare(sql).get(...(params as never[])) as T | undefined;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const db = await database();
      const result = db.prepare(sql).run(...(params as never[]));
      return { changes: result.changes };
    },
    async exec(sql: string): Promise<void> {
      const db = await database();
      db.exec(sql);
    },
    async batch(statements) {
      const db = await database();
      const apply = db.transaction(() => {
        for (const statement of statements) {
          db.prepare(statement.sql).run(...((statement.params ?? []) as never[]));
        }
      });
      apply();
    },
    async bootstrapAdmin() {
      // Opening the database already created one when needed.
      await database();
    },
  };
}
