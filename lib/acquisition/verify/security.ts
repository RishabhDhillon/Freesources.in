/**
 * Security screening: active content, encryption, and an optional ClamAV scan.
 *
 * Active content and encryption are hard vetoes. ClamAV is used only when
 * CLAMD_HOST is set; without it the check is skipped and the report says so.
 */
import net from "node:net";

import { REASON_CODES, VERIFY_CONFIG } from "./config";

export type SecurityResult = {
  ok: boolean;
  flags: string[];
  vetoes: string[];
  notes: string[];
  clamav: "clean" | "infected" | "unavailable" | "not_configured";
};

const BENIGN = new Set(["/URI"]);

export function findActiveMarkers(bytes: Buffer): string[] {
  const latin = bytes
    .subarray(0, Math.min(bytes.byteLength, VERIFY_CONFIG.security.maxScanBytes))
    .toString("latin1");
  return VERIFY_CONFIG.security.activeMarkers.filter((marker) => {
    if (BENIGN.has(marker)) return false;
    // /JS is a prefix of /JavaScript: match it as a complete name only.
    if (marker === "/JS") return /\/JS[\s/<>[\]]/.test(latin);
    return latin.includes(marker);
  });
}

function clamdScan(bytes: Buffer, host: string, port: number, timeoutMs = 15_000): Promise<"clean" | "infected" | "unavailable"> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let reply = "";
    const done = (value: "clean" | "infected" | "unavailable") => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done("unavailable"));
    socket.on("error", () => done("unavailable"));
    socket.on("data", (chunk) => {
      reply += chunk.toString("latin1");
      if (reply.includes("\0") || reply.includes("\n")) {
        done(/FOUND/.test(reply) ? "infected" : /OK/.test(reply) ? "clean" : "unavailable");
      }
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let offset = 0; offset < bytes.byteLength; offset += 64 * 1024) {
        const chunk = bytes.subarray(offset, Math.min(offset + 64 * 1024, bytes.byteLength));
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.byteLength, 0);
        socket.write(size);
        socket.write(chunk);
      }
      const end = Buffer.alloc(4);
      end.writeUInt32BE(0, 0);
      socket.write(end);
    });
  });
}

export async function scanSecurity(
  bytes: Buffer,
  options: { encrypted?: boolean } = {},
): Promise<SecurityResult> {
  const flags: string[] = [];
  const vetoes: string[] = [];
  const notes: string[] = [];

  const encrypted = options.encrypted === true || /\/Encrypt\s/.test(bytes.subarray(0, 4_000_000).toString("latin1"));
  if (encrypted) {
    vetoes.push(REASON_CODES.encrypted);
    notes.push("The PDF is encrypted; its contents cannot be audited.");
  }

  const active = findActiveMarkers(bytes);
  if (active.length) {
    flags.push("ACTIVE_CONTENT");
    vetoes.push(REASON_CODES.activeContent);
    notes.push(`Active PDF features found: ${active.join(", ")}.`);
  }

  let clamav: SecurityResult["clamav"] = "not_configured";
  const host = process.env.CLAMD_HOST;
  if (host) {
    const port = Number(process.env.CLAMD_PORT ?? 3310) || 3310;
    clamav = await clamdScan(bytes, host, port).catch(() => "unavailable" as const);
    if (clamav === "infected") {
      vetoes.push("MALWARE_DETECTED");
      notes.push("ClamAV reported malware.");
    } else if (clamav === "unavailable") {
      notes.push("ClamAV was configured but did not answer; the scan is skipped, not passed.");
    }
  }

  return {
    ok: vetoes.length === 0,
    flags,
    vetoes: [...new Set(vetoes)],
    notes,
    clamav,
  };
}
