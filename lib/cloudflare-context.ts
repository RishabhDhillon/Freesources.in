/**
 * Access to the Cloudflare Worker environment (`env.DB`, `env.FILES`, vars).
 *
 * OpenNext is the only supported way for a Next.js server component or route
 * handler to reach those bindings. The import is dynamic so the plain Node
 * build (`next dev`, `next start`, scripts) never loads the Cloudflare package,
 * and the helper returns null off Workers.
 */

export function isWorkersRuntime(): boolean {
  return (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent === "Cloudflare-Workers";
}

export async function cloudflareEnv(): Promise<Record<string, unknown> | null> {
  if (!isWorkersRuntime()) return null;

  const mod = (await import("@opennextjs/cloudflare")) as unknown as {
    getCloudflareContext: (options?: { async?: boolean }) => unknown;
  };

  let context: unknown;
  try {
    context = await mod.getCloudflareContext({ async: true });
  } catch {
    context = mod.getCloudflareContext();
  }

  return ((context as { env?: Record<string, unknown> } | undefined)?.env ?? null) as Record<string, unknown> | null;
}
