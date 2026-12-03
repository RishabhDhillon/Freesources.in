/**
 * Google Drive acquisition through the official Drive v3 REST API.
 *
 * Drive links are extremely common for Indian university material, and the old
 * `/uc?export=download` scraping trick breaks constantly, ignores permissions
 * and can silently serve an HTML consent page. This module only uses supported
 * API endpoints:
 *
 *   GET https://www.googleapis.com/drive/v3/files/{id}
 *   GET https://www.googleapis.com/drive/v3/files/{id}?alt=media
 *
 * It never attempts to circumvent sharing permissions: when a file is private,
 * quota-limited or the API is not configured, the job is parked with a clear
 * recovery path instead of being treated as a broken document.
 */

export type DriveTarget = {
  fileId: string;
  /** Normalised canonical link shown to administrators. */
  canonicalUrl: string;
  /** What the link pointed at. Folders cannot be auto-imported. */
  kind: "file" | "folder" | "document";
};

export function parseDriveUrl(raw: string): DriveTarget | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const isDriveHost =
    host === "drive.google.com" ||
    host === "docs.google.com" ||
    host === "drive.usercontent.google.com";
  if (!isDriveHost) return null;

  // /file/d/<id>/view, /file/u/0/d/<id>/view
  const pathMatch = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,})/);
  if (pathMatch) {
    return {
      fileId: pathMatch[1],
      canonicalUrl: `https://drive.google.com/file/d/${pathMatch[1]}/view`,
      kind: "file",
    };
  }

  // open?id=, uc?id=, uc?export=download&id=, drive/folders/<id>
  const queryId =
    url.searchParams.get("id") ?? url.searchParams.get("fileId") ?? url.searchParams.get("docid");
  const folderMatch = url.pathname.match(/\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,})/);
  if (folderMatch) {
    return {
      fileId: folderMatch[1],
      canonicalUrl: `https://drive.google.com/drive/folders/${folderMatch[1]}`,
      kind: "folder",
    };
  }
  if (queryId && /^[A-Za-z0-9_-]{10,}$/.test(queryId)) {
    const kind = url.pathname.includes("/document/") ? "document" : "file";
    return {
      fileId: queryId,
      canonicalUrl:
        kind === "document"
          ? `https://docs.google.com/document/d/${queryId}/edit`
          : `https://drive.google.com/file/d/${queryId}/view`,
      kind,
    };
  }
  return null;
}

export function isDriveUrl(raw: string): boolean {
  return parseDriveUrl(raw) !== null;
}

export type DriveConfig = {
  configured: boolean;
  mode: "api_key" | "oauth" | "none";
  apiKey?: string;
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
};

export function driveConfig(): DriveConfig {
  const env = process.env;
  const apiKey = env.GOOGLE_DRIVE_API_KEY?.trim() || undefined;
  const accessToken = env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim() || undefined;
  const refreshToken = env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim() || undefined;
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID?.trim() || undefined;
  const clientSecret = env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() || undefined;

  if (refreshToken && clientId && clientSecret) {
    return { configured: true, mode: "oauth", refreshToken, clientId, clientSecret, accessToken };
  }
  if (accessToken) return { configured: true, mode: "oauth", accessToken };
  if (apiKey) return { configured: true, mode: "api_key", apiKey };
  return { configured: false, mode: "none" };
}

export function driveAvailability() {
  const config = driveConfig();
  return {
    configured: config.configured,
    mode: config.mode,
    note: config.configured
      ? config.mode === "api_key"
        ? "Drive links are resolved through the Drive v3 API with an API key (public/shared files only)."
        : "Drive links are resolved through the Drive v3 API with an OAuth token."
      : "Google Drive is not configured. Set GOOGLE_DRIVE_API_KEY (public files) or GOOGLE_DRIVE_REFRESH_TOKEN + GOOGLE_DRIVE_CLIENT_ID + GOOGLE_DRIVE_CLIENT_SECRET. Until then, Drive links are parked as needs_authorization and can be uploaded manually.",
  };
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly reason:
      | "drive_not_configured"
      | "auth_required"
      | "not_authorized"
      | "not_found"
      | "quota_exceeded"
      | "too_large"
      | "html_page"
      | "not_pdf"
      | "folder"
      | "unsupported"
      | "transient",
    readonly retryable: boolean,
    readonly httpStatus?: number,
  ) {
    super(message);
  }
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function bearerToken(config: DriveConfig): Promise<string | null> {
  if (config.apiKey && config.mode === "api_key") return null;
  if (config.accessToken) return config.accessToken;
  if (!config.refreshToken || !config.clientId || !config.clientSecret) return null;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.token;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new DriveError(
      "The configured Google Drive OAuth credentials were rejected; refresh the token or use an API key.",
      "not_authorized",
      false,
      response.status,
    );
  }
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new DriveError("Google did not return an access token.", "not_authorized", false);
  }
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
  };
  return cachedToken.token;
}

function apiUrl(fileId: string, params: Record<string, string>): string {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

async function request(fileId: string, params: Record<string, string>, config: DriveConfig): Promise<Response> {
  if (!config.configured) {
    throw new DriveError(
      "Google Drive access is not configured, so this link cannot be resolved automatically.",
      "drive_not_configured",
      false,
    );
  }
  const headers: Record<string, string> = {};
  const token = await bearerToken(config);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!token && config.apiKey) params = { ...params, key: config.apiKey };
  const response = await fetch(apiUrl(fileId, params), {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (response.ok) return response;

  const status = response.status;
  if (status === 401) {
    throw new DriveError("Google Drive requires sign-in for this file.", "auth_required", false, status);
  }
  if (status === 403) {
    const body = (await response.text().catch(() => "")).slice(0, 400);
    if (/quota/i.test(body)) {
      throw new DriveError("The Google Drive API quota has been exhausted.", "quota_exceeded", true, status);
    }
    throw new DriveError(
      "This file is not shared with the configured Google account or cannot be downloaded by it.",
      "not_authorized",
      false,
      status,
    );
  }
  if (status === 404) {
    throw new DriveError("The Google Drive file was not found, was deleted, or is not visible to this account.", "not_found", false, status);
  }
  if (status === 429) {
    throw new DriveError("Google Drive rate-limited the request.", "transient", true, status);
  }
  throw new DriveError(`Google Drive answered with HTTP ${status}.`, "transient", status >= 500, status);
}

export type DriveFile = {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  bytes: Buffer;
  finalUrl: string;
  /** Google Docs/Sheets are not PDFs; they need an export step. */
  googleNative: boolean;
};

export type DriveMetadata = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  trashed: boolean;
  canDownload: boolean;
};

export async function getDriveMetadata(fileId: string): Promise<DriveMetadata> {
  const config = driveConfig();
  const response = await request(
    fileId,
    { fields: "id,name,mimeType,size,trashed,capabilities(canDownload)", supportsAllDrives: "true" },
    config,
  );
  const data = (await response.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string;
    trashed?: boolean;
    capabilities?: { canDownload?: boolean };
  };
  return {
    id: data.id ?? fileId,
    name: data.name ?? "drive-document",
    mimeType: data.mimeType ?? "application/octet-stream",
    size: Number(data.size ?? 0),
    trashed: data.trashed === true,
    canDownload: data.capabilities?.canDownload !== false,
  };
}

const GOOGLE_NATIVE_MIME = /^application\/vnd\.google-apps\./;

export async function downloadDriveFile(
  target: string | DriveTarget,
  options: { maxBytes?: number } = {},
): Promise<DriveFile> {
  const parsed = typeof target === "string" ? parseDriveUrl(target) : target;
  if (!parsed) throw new DriveError("That is not a Google Drive link.", "unsupported", false);
  if (parsed.kind === "folder") {
    throw new DriveError(
      "That Drive link is a folder, not a file. Open the folder, copy the link of the individual PDF, or import the file manually.",
      "folder",
      false,
    );
  }

  const maxBytes = options.maxBytes ?? 40 * 1024 * 1024;
  const metadata = await getDriveMetadata(parsed.fileId);
  if (metadata.trashed) {
    throw new DriveError("The Drive file is in the owner's trash.", "not_found", false);
  }
  if (!metadata.canDownload) {
    throw new DriveError(
      "The owner has disabled downloading for this Drive file.",
      "not_authorized",
      false,
    );
  }
  if (GOOGLE_NATIVE_MIME.test(metadata.mimeType)) {
    throw new DriveError(
      "This is a Google Docs/Sheets file, not a PDF. Export it as a PDF from Google Drive and upload the exported file.",
      "unsupported",
      false,
    );
  }
  if (!/pdf/i.test(metadata.mimeType) && metadata.mimeType !== "application/octet-stream") {
    throw new DriveError(`The Drive file is ${metadata.mimeType}, which is not a PDF.`, "not_pdf", false);
  }
  if (metadata.size > maxBytes) {
    throw new DriveError(
      `The Drive file is ${Math.round(metadata.size / 1024 / 1024)} MB, above the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`,
      "too_large",
      false,
    );
  }

  const config = driveConfig();
  const response = await request(parsed.fileId, { alt: "media", supportsAllDrives: "true" }, config);
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared && declared > maxBytes) {
    throw new DriveError("The Drive file is larger than the download limit.", "too_large", false);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new DriveError("The Drive file is larger than the download limit.", "too_large", false);
  }
  const head = bytes.subarray(0, 1024).toString("latin1");
  if (!head.includes("%PDF-")) {
    if (contentType.includes("text/html") || /^\s*<(!doctype|html)/i.test(head)) {
      throw new DriveError(
        "Google returned an HTML page instead of the file. The file needs a signed-in session or different sharing settings; import it manually.",
        "html_page",
        false,
      );
    }
    throw new DriveError("The Drive download did not contain a PDF.", "not_pdf", false);
  }

  return {
    fileId: parsed.fileId,
    filename: metadata.name.toLowerCase().endsWith(".pdf") ? metadata.name : `${metadata.name}.pdf`,
    mimeType: "application/pdf",
    sizeBytes: bytes.byteLength,
    bytes,
    finalUrl: parsed.canonicalUrl,
    googleNative: false,
  };
}
