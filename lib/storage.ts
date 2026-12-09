import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { cloudflareEnv, isWorkersRuntime } from "./cloudflare-context";

/**
 * File storage for the served library.
 *
 * Two drivers, chosen by runtime:
 *
 * - Cloudflare Workers → the R2 bucket bound as `FILES` (no filesystem exists
 *   in workerd, and objects must survive redeploys)
 * - Node (dev, scripts, tests) → `storage/uploads` on disk, as before
 *
 * Callers only see `storageKey`, so the two drivers are interchangeable.
 */

export const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : // Vercel serves from a read-only filesystem; /tmp is the only writable path.
    process.env.VERCEL
    ? path.join("/tmp", "freeresources-storage")
    : path.join(process.cwd(), "storage", "uploads");

const MAX_BYTES = Number(process.env.MAX_UPLOAD_MB || 20) * 1024 * 1024;

export type StoredFile = {
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
};

export class UploadError extends Error {}

type R2ObjectLike = {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
};

type R2BucketLike = {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string): Promise<unknown>;
  list?(options?: { limit?: number; cursor?: string }): Promise<{
    objects: { key: string; size?: number }[];
    truncated?: boolean;
    cursor?: string;
  }>;
};

let bucketPromise: Promise<R2BucketLike | null> | null = null;

/** The R2 bucket on Workers, or null on Node. Throws when the binding is missing. */
function bucket(): Promise<R2BucketLike | null> {
  if (!isWorkersRuntime()) return Promise.resolve(null);
  bucketPromise ??= (async () => {
    const env = await cloudflareEnv();
    const files = env?.FILES as R2BucketLike | undefined;
    if (!files) {
      throw new UploadError(
        "File storage is not configured: the R2 bucket binding `FILES` is missing from the Worker configuration.",
      );
    }
    return files;
  })();
  return bucketPromise;
}

function safeName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(-120);
}

function newKey(): string {
  return `${randomUUID()}.pdf`;
}

async function writeBytes(key: string, bytes: Buffer, contentType = "application/pdf"): Promise<void> {
  const r2 = await bucket();
  if (r2) {
    await r2.put(key, new Uint8Array(bytes), { httpMetadata: { contentType } });
    return;
  }
  await fs.mkdir(STORAGE_DIR, { recursive: true });
  await fs.writeFile(path.join(STORAGE_DIR, key), bytes);
}

/**
 * Validates and stores an uploaded PDF. Only the generated key is persisted;
 * the original filename is stored as metadata.
 */
export async function savePdfUpload(file: File | null): Promise<StoredFile> {
  if (!file || typeof file === "string" || file.size === 0) {
    throw new UploadError("Attach a PDF file.");
  }
  if (file.size > MAX_BYTES) {
    throw new UploadError(`File is too large. Maximum size is ${Math.round(MAX_BYTES / (1024 * 1024))} MB.`);
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const isPdfMagic = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  const extension = path.extname(file.name).toLowerCase();
  if (!isPdfMagic || (extension !== ".pdf" && file.type !== "application/pdf")) {
    throw new UploadError("Only PDF files are accepted. Export your document as PDF and try again.");
  }

  const storageKey = newKey();
  await writeBytes(storageKey, bytes);

  return {
    storageKey,
    originalName: safeName(file.name) || "resource.pdf",
    mimeType: "application/pdf",
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Stores already-validated PDF bytes in the public file store. Used when an
 * acquired document is approved and becomes part of the served library.
 */
export async function storePdfBuffer(bytes: Buffer, originalName: string): Promise<StoredFile> {
  if (bytes.byteLength === 0) throw new UploadError("The file is empty.");
  if (bytes.byteLength > MAX_BYTES) {
    throw new UploadError(`File is too large. Maximum size is ${Math.round(MAX_BYTES / (1024 * 1024))} MB.`);
  }
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new UploadError("Only PDF files can be stored in the library.");
  }

  const storageKey = newKey();
  await writeBytes(storageKey, bytes);

  return {
    storageKey,
    originalName: safeName(originalName) || "resource.pdf",
    mimeType: "application/pdf",
    sizeBytes: bytes.byteLength,
  };
}

/** Local filesystem path for a stored key. Node only. */
export function resolveStoredFile(storageKey: string): string {
  const target = path.resolve(STORAGE_DIR, storageKey);
  if (!target.startsWith(path.resolve(STORAGE_DIR) + path.sep)) {
    throw new UploadError("Invalid file reference.");
  }
  return target;
}

export async function readStoredFile(storageKey: string): Promise<Buffer> {
  const r2 = await bucket();
  if (r2) {
    const object = await r2.get(storageKey);
    if (!object) throw new UploadError("The stored file is missing.");
    return Buffer.from(await object.arrayBuffer());
  }
  return fs.readFile(resolveStoredFile(storageKey));
}

/**
 * Verifies a stored object really exists and really is a PDF.
 *
 * Used by the catalogue visibility health check: a D1 row is not evidence that
 * a student can open the file.
 */
export async function inspectStoredFile(
  storageKey: string,
): Promise<{ exists: boolean; sizeBytes: number; isPdf: boolean }> {
  const r2 = await bucket();
  if (r2) {
    const object = await r2.get(storageKey);
    if (!object) return { exists: false, sizeBytes: 0, isPdf: false };
    const bytes = new Uint8Array(await object.arrayBuffer());
    return {
      exists: true,
      sizeBytes: bytes.byteLength,
      isPdf: Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-",
    };
  }
  try {
    const target = resolveStoredFile(storageKey);
    const stat = await fs.stat(target);
    const handle = await fs.open(target, "r");
    const head = Buffer.alloc(5);
    await handle.read(head, 0, 5, 0);
    await handle.close();
    return { exists: true, sizeBytes: stat.size, isPdf: head.toString("latin1") === "%PDF-" };
  } catch {
    return { exists: false, sizeBytes: 0, isPdf: false };
  }
}

/** Every stored key, for orphan detection. Returns null when listing is unavailable. */
export async function listStoredKeys(): Promise<string[] | null> {
  const r2 = await bucket();
  if (r2) {
    if (!r2.list) return null;
    const keys: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const result = await r2.list({ limit: 1000, cursor });
      for (const object of result.objects) keys.push(object.key);
      if (!result.truncated || !result.cursor) break;
      cursor = result.cursor;
    }
    return keys;
  }
  try {
    return await fs.readdir(STORAGE_DIR);
  } catch {
    return [];
  }
}

export async function duplicateStoredFile(
  storageKey: string,
  originalName: string,
  mimeType = "application/pdf",
): Promise<StoredFile> {
  const bytes = await readStoredFile(storageKey);
  const nextKey = newKey();
  await writeBytes(nextKey, bytes, mimeType);
  return {
    storageKey: nextKey,
    originalName: safeName(originalName) || "resource.pdf",
    mimeType,
    sizeBytes: bytes.byteLength,
  };
}

export async function deleteStoredFile(storageKey: string): Promise<void> {
  try {
    const r2 = await bucket();
    if (r2) {
      await r2.delete(storageKey);
      return;
    }
    await fs.unlink(resolveStoredFile(storageKey));
  } catch {
    // Already gone — nothing to do.
  }
}

export function maxUploadMb(): number {
  return Math.round(MAX_BYTES / (1024 * 1024));
}
