/**
 * Provider configuration and health checks for the AI + web-search stack.
 *
 * Everything here is server-only. Keys are read from the environment, used for
 * an outbound request, and never returned, logged or rendered. `keyHint` is
 * deliberately absent: the UI only ever learns whether a key is configured.
 */

export type AiPreset = {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  keyEnv: string;
};

export const AI_PRESETS: Record<string, AiPreset> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    keyEnv: "AI_API_KEY",
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini (OpenAI-compatible)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    // gemini-2.0-flash is retired; 3.5-flash-lite has a free tier with the
    // highest request allowance, which suits short metadata/research calls.
    defaultModel: "gemini-3.5-flash-lite",
    keyEnv: "AI_API_KEY",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.0-flash-001",
    keyEnv: "AI_API_KEY",
  },
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    keyEnv: "AI_API_KEY",
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-compatible endpoint",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    keyEnv: "AI_API_KEY",
  },
};

export type AiEndpoint = {
  preset: AiPreset;
  baseUrl: string;
  model: string;
  apiKey: string;
  configured: boolean;
  /** Host only — never the full URL with a key in a query string. */
  endpointHost: string;
};

export function resolveAiEndpoint(env: NodeJS.ProcessEnv = process.env): AiEndpoint {
  const presetId = (env.AI_PROVIDER || "openai").trim().toLowerCase();
  const preset = AI_PRESETS[presetId] ?? {
    ...AI_PRESETS.custom,
    id: presetId || "custom",
    label: `Custom provider (${presetId || "unknown"})`,
  };
  const baseUrl = (env.AI_BASE_URL || preset.baseUrl).replace(/\/$/, "");
  const model = env.AI_MODEL || preset.defaultModel;
  const apiKey = env.AI_API_KEY || "";
  let endpointHost = "";
  try {
    endpointHost = new URL(baseUrl).host;
  } catch {
    endpointHost = "invalid-url";
  }
  return { preset, baseUrl, model, apiKey, configured: Boolean(apiKey), endpointHost };
}

/** For UI: no secret material, only what the operator needs to diagnose setup. */
export function aiProviderInfo() {
  const endpoint = resolveAiEndpoint();
  return {
    provider: endpoint.preset.id,
    providerLabel: endpoint.preset.label,
    model: endpoint.model,
    endpointHost: endpoint.endpointHost,
    configured: endpoint.configured,
    keyVariable: endpoint.preset.keyEnv,
  };
}

/* ------------------------------------------------------------ search layer */

export type SearchProviderId = "brave" | "tavily";

export type SearchResult = {
  url: string;
  title: string | null;
  snippet: string | null;
  provider: SearchProviderId;
};

export function searchProviderInfo(): {
  provider: SearchProviderId | null;
  configured: boolean;
  keyVariable: string;
} {
  if (process.env.BRAVE_SEARCH_API_KEY) {
    return { provider: "brave", configured: true, keyVariable: "BRAVE_SEARCH_API_KEY" };
  }
  if (process.env.TAVILY_API_KEY) {
    return { provider: "tavily", configured: true, keyVariable: "TAVILY_API_KEY" };
  }
  return { provider: null, configured: false, keyVariable: "BRAVE_SEARCH_API_KEY or TAVILY_API_KEY" };
}

export type FetchLike = typeof fetch;

/**
 * Web search through the configured provider. Throws SearchNotConfigured when
 * neither key is present so callers can return an honest "needs a key" status
 * instead of empty results that look like "the web has nothing".
 */
export class SearchNotConfigured extends Error {
  constructor() {
    super(
      "No web-search provider is configured. Set BRAVE_SEARCH_API_KEY (or TAVILY_API_KEY) on the server to let the agent research sources.",
    );
  }
}

export type WebSearchOptions = {
  count?: number;
  fetchImpl?: FetchLike;
  /**
   * Which search API to call. Omit it for the historical "first configured key
   * wins" behaviour. Pass an explicit id when the caller *is* that provider, so
   * two configured keys issue one call each instead of two Brave calls (the v1
   * duplication defect).
   */
  provider?: SearchProviderId;
};

export async function braveSearch(
  query: string,
  options: { count?: number; fetchImpl?: FetchLike } = {},
): Promise<SearchResult[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const count = Math.min(Math.max(options.count ?? 10, 1), 20);

  if (process.env.BRAVE_SEARCH_API_KEY) {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(count));
    const response = await fetchImpl(url.toString(), {
      headers: { Accept: "application/json", "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw providerError("Brave search", response.status);
    const data = (await response.json()) as {
      web?: { results?: { url?: string; title?: string; description?: string }[] };
    };
    return (data.web?.results ?? [])
      .filter((result): result is { url: string; title?: string; description?: string } => Boolean(result.url))
      .map((result) => ({
        url: result.url,
        title: result.title ?? null,
        snippet: result.description ?? null,
        provider: "brave" as const,
      }));
  }

  throw new SearchNotConfigured();
}

export async function tavilySearch(
  query: string,
  options: { count?: number; fetchImpl?: FetchLike } = {},
): Promise<SearchResult[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const count = Math.min(Math.max(options.count ?? 10, 1), 20);

  if (process.env.TAVILY_API_KEY) {
    const response = await fetchImpl("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query,
        max_results: count,
        // Basic depth: measured against this niche, advanced cost twice as much
        // and returned paid note marketplaces instead of university documents.
        search_depth: "basic",
        include_answer: false,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) throw providerError("Tavily search", response.status);
    const data = (await response.json()) as { results?: { url?: string; title?: string; content?: string }[] };
    return (data.results ?? [])
      .filter((result): result is { url: string; title?: string; content?: string } => Boolean(result.url))
      .map((result) => ({
        url: result.url,
        title: result.title ?? null,
        snippet: result.content?.slice(0, 500) ?? null,
        provider: "tavily" as const,
      }));
  }

  throw new SearchNotConfigured();
}

/**
 * One entry point for callers that only need "a web search". Without an
 * explicit `provider` it keeps the historical preference (Brave, then Tavily);
 * with one it always calls that API.
 */
export async function webSearch(query: string, options: WebSearchOptions = {}): Promise<SearchResult[]> {
  if (options.provider === "brave") return braveSearch(query, { count: options.count, fetchImpl: options.fetchImpl });
  if (options.provider === "tavily") return tavilySearch(query, { count: options.count, fetchImpl: options.fetchImpl });
  if (process.env.BRAVE_SEARCH_API_KEY) return braveSearch(query, { count: options.count, fetchImpl: options.fetchImpl });
  if (process.env.TAVILY_API_KEY) return tavilySearch(query, { count: options.count, fetchImpl: options.fetchImpl });
  throw new SearchNotConfigured();
}

/* ---------------------------------------------------------------- health */

export type HealthState = {
  ok: boolean;
  status: "ok" | "not_configured" | "invalid_key" | "rate_limited" | "quota_exhausted" | "network" | "error";
  message: string;
  latencyMs?: number;
  model?: string;
  provider?: string;
};

function classifyStatus(status: number): HealthState["status"] {
  if (status === 401 || status === 403) return "invalid_key";
  if (status === 429) return "rate_limited";
  if (status === 402 || status === 400) return "quota_exhausted";
  return "error";
}

export function providerError(label: string, status: number): Error {
  const state = classifyStatus(status);
  const advice =
    state === "invalid_key"
      ? "the API key was rejected"
      : state === "rate_limited"
        ? "the provider is rate-limiting requests"
        : state === "quota_exhausted"
          ? "the account has no remaining quota"
          : "the provider returned an error";
  return new Error(`${label} failed: HTTP ${status} — ${advice}.`);
}

/** Removes anything that looks like a bearer key before a message is stored. */
export function redactSecrets(message: string): string {
  const key = process.env.AI_API_KEY;
  let out = message;
  if (key && key.length > 6) out = out.split(key).join("***");
  for (const envKey of ["BRAVE_SEARCH_API_KEY", "TAVILY_API_KEY"]) {
    const value = process.env[envKey];
    if (value && value.length > 6) out = out.split(value).join("***");
  }
  return out.replace(/\b(sk|AIza|tvly)-[A-Za-z0-9_\-]{8,}/g, "***");
}

export async function checkAiHealth(options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<HealthState> {
  const endpoint = resolveAiEndpoint();
  if (!endpoint.configured) {
    return { ok: false, status: "not_configured", message: `Set ${endpoint.preset.keyEnv} to enable the AI agent.`, provider: endpoint.preset.id };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const started = Date.now();
  try {
    const response = await fetchImpl(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${endpoint.apiKey}` },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
        max_tokens: 5,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      let status = classifyStatus(response.status);
      // Gemini answers with 400 (not 401) for a bad key, which the generic
      // mapping would report as "no quota" — the wrong advice entirely.
      if (status === "quota_exhausted" && /valid api key|api[_ ]?key[^\n]{0,40}(not valid|invalid)|invalid[_ ]api[_ ]key|API_KEY_INVALID/i.test(detail)) {
        status = "invalid_key";
      }
      const advice =
        status === "invalid_key"
          ? "the API key was rejected"
          : status === "rate_limited"
            ? "the provider is rate-limiting requests"
            : status === "quota_exhausted"
              ? "the account has no remaining quota"
              : "the provider returned an error";
      return {
        ok: false,
        status,
        message: redactSecrets(`HTTP ${response.status} from ${endpoint.endpointHost}: ${advice}.`),
        latencyMs,
        model: endpoint.model,
        provider: endpoint.preset.id,
      };
    }
    return { ok: true, status: "ok", message: "Provider responded.", latencyMs, model: endpoint.model, provider: endpoint.preset.id };
  } catch (error) {
    return {
      ok: false,
      status: "network",
      message: redactSecrets(error instanceof Error ? error.message : "The provider could not be reached."),
      model: endpoint.model,
      provider: endpoint.preset.id,
    };
  }
}

export async function checkSearchHealth(options: { fetchImpl?: FetchLike } = {}): Promise<HealthState> {
  const info = searchProviderInfo();
  const started = Date.now();
  if (!info.configured) {
    return { ok: false, status: "not_configured", message: `Set ${info.keyVariable} to enable live source research.` };
  }
  try {
    const results = await webSearch("AKTU B.Tech syllabus", { count: 1, fetchImpl: options.fetchImpl });
    return {
      ok: true,
      status: "ok",
      message: `Search responded (${results.length} result).`,
      latencyMs: Date.now() - started,
      provider: info.provider ?? undefined,
    };
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Search failed.");
    return {
      ok: false,
      status: /HTTP 401|HTTP 403/.test(message) ? "invalid_key" : /HTTP 429/.test(message) ? "rate_limited" : "error",
      message,
      latencyMs: Date.now() - started,
      provider: info.provider ?? undefined,
    };
  }
}
