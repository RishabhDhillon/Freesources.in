/**
 * Rotates the Gemini API key without the key ever reaching the chat, shell
 * history or a git-tracked file.
 *
 *   npm run ai:rotate
 *
 * 1. Revoke the exposed key at https://aistudio.google.com/apikey
 * 2. Create a new key there and paste it into this prompt (input is hidden).
 *
 * The script updates AI_API_KEY in .env (and the sibling working copy when
 * present), then performs a live health check. If the new key fails, the
 * previous value is restored and nothing is broken.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

import { loadEnv } from "../lib/acquisition/env";
import { checkAiHealth } from "../lib/acquisition/providers";

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const mutable = rl as unknown as { _writeToOutput?: (text: string) => void };
    mutable._writeToOutput = () => {};
    process.stdout.write(question);
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

/** The two working copies this project is developed in, when both exist. */
function envFiles(): string[] {
  const here = path.join(process.cwd(), ".env");
  const mirror = path.join(process.cwd(), "..", "..", "freeresources", ".env");
  const sibling = path.join(process.cwd(), "..", "parrot-repo", "freeresources", ".env");
  return [here, sibling, mirror].filter(
    (file, index, all) => fs.existsSync(file) && all.indexOf(file) === index,
  );
}

function currentKey(file: string): string | null {
  try {
    const match = fs.readFileSync(file, "utf8").match(/^AI_API_KEY\s*=\s*(.*)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, "") : null;
  } catch {
    return null;
  }
}

function writeKey(file: string, key: string): void {
  const contents = fs.readFileSync(file, "utf8");
  if (/^AI_API_KEY\s*=.*$/m.test(contents)) {
    fs.writeFileSync(file, contents.replace(/^AI_API_KEY\s*=.*$/m, `AI_API_KEY=${key}`), "utf8");
  } else {
    fs.writeFileSync(file, `${contents.replace(/\s*$/, "")}\nAI_API_KEY=${key}\n`, "utf8");
  }
}

async function main(): Promise<void> {
  const files = envFiles();
  if (!files.length) {
    console.error("No .env found. Run this from the freeresources project root.");
    process.exit(1);
  }

  console.log("Revoke the exposed key first: https://aistudio.google.com/apikey");
  const key = await promptHidden("Paste the NEW Gemini API key (hidden): ");
  if (!key) {
    console.error("No key entered; nothing changed.");
    process.exit(1);
  }
  if (/\s/.test(key)) {
    console.error("The key contains whitespace; paste only the key value.");
    process.exit(1);
  }

  const previous = files.map((file) => ({ file, key: currentKey(file) }));
  if (previous.some((entry) => entry.key === key)) {
    console.error("That is the key already in .env; create a new one instead.");
    process.exit(1);
  }

  for (const file of files) writeKey(file, key);
  process.env.AI_API_KEY = key;
  loadEnv();
  const health = await checkAiHealth({ timeoutMs: 20_000 });
  if (health.status !== "ok") {
    for (const entry of previous) {
      if (entry.key) writeKey(entry.file, entry.key);
    }
    console.error(`The new key failed validation (${health.status}): ${health.message ?? "no detail"}`);
    console.error("Previous key restored. Nothing was broken.");
    process.exit(1);
  }

  console.log(`New key validated live with ${health.provider} (${health.model}) in ${health.latencyMs}ms.`);
  console.log(`Updated: ${files.join(", ")}`);
  console.log("Restart the dev server and worker so they load the new value.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
