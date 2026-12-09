import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  AI_PRESETS,
  checkAiHealth,
  redactSecrets,
  resolveAiEndpoint,
  searchProviderInfo,
  webSearch,
} from "../../lib/acquisition/providers";

const ORIGINAL = { ...process.env };

afterEach(() => {
  for (const key of ["AI_PROVIDER", "AI_BASE_URL", "AI_MODEL", "AI_API_KEY", "BRAVE_SEARCH_API_KEY", "TAVILY_API_KEY"]) {
    if (ORIGINAL[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL[key];
  }
});

function fakeFetch(status: number, body: unknown = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

test("presets resolve their base URL and default model", () => {
  delete process.env.AI_PROVIDER;
  delete process.env.AI_BASE_URL;
  delete process.env.AI_MODEL;
  process.env.AI_API_KEY = "test-key-value";
  const openai = resolveAiEndpoint();
  assert.equal(openai.preset.id, "openai");
  assert.equal(openai.model, AI_PRESETS.openai.defaultModel);
  assert.equal(openai.configured, true);

  process.env.AI_PROVIDER = "gemini";
  const gemini = resolveAiEndpoint();
  assert.equal(gemini.baseUrl, AI_PRESETS.gemini.baseUrl);
  assert.equal(gemini.model, AI_PRESETS.gemini.defaultModel);
});

test("explicit AI_BASE_URL and AI_MODEL override the preset", () => {
  process.env.AI_PROVIDER = "custom";
  process.env.AI_BASE_URL = "https://gateway.example.test/v1";
  process.env.AI_MODEL = "my-model";
  process.env.AI_API_KEY = "k";
  const endpoint = resolveAiEndpoint();
  assert.equal(endpoint.baseUrl, "https://gateway.example.test/v1");
  assert.equal(endpoint.model, "my-model");
  assert.equal(endpoint.endpointHost, "gateway.example.test");
});

test("health check reports not_configured without a key", async () => {
  delete process.env.AI_API_KEY;
  const state = await checkAiHealth({ fetchImpl: fakeFetch(200).impl });
  assert.equal(state.ok, false);
  assert.equal(state.status, "not_configured");
});

test("health check classifies provider failures", async () => {
  process.env.AI_API_KEY = "secret-key-value";
  const invalid = await checkAiHealth({ fetchImpl: fakeFetch(401).impl });
  assert.equal(invalid.status, "invalid_key");

  const limited = await checkAiHealth({ fetchImpl: fakeFetch(429).impl });
  assert.equal(limited.status, "rate_limited");

  const exhausted = await checkAiHealth({ fetchImpl: fakeFetch(402).impl });
  assert.equal(exhausted.status, "quota_exhausted");

  const ok = await checkAiHealth({ fetchImpl: fakeFetch(200, { choices: [{ message: { content: "ok" } }] }).impl });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "ok");
});

test("network failures are reported without throwing", async () => {
  process.env.AI_API_KEY = "secret-key-value";
  const impl = (async () => {
    throw new Error("connect ECONNREFUSED");
  }) as unknown as typeof fetch;
  const state = await checkAiHealth({ fetchImpl: impl });
  assert.equal(state.ok, false);
  assert.equal(state.status, "network");
});

test("secret redaction removes keys from messages", () => {
  process.env.AI_API_KEY = "super-secret-key-123";
  const message = redactSecrets("upstream rejected super-secret-key-123 because bad");
  assert.equal(message.includes("super-secret-key-123"), false);
  assert.match(message, /\*\*\*/);
});

test("search reports the configured provider and searches through it", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-key-123456";
  assert.equal(searchProviderInfo().provider, "brave");
  const { impl, calls } = fakeFetch(200, {
    web: { results: [{ url: "https://aktu.ac.in/a.pdf", title: "A", description: "d" }] },
  });
  const results = await webSearch("AKTU data structures", { count: 1, fetchImpl: impl });
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, "brave");
  assert.match(calls[0].url, /api\.search\.brave\.com/);

  delete process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.TAVILY_API_KEY;
  await assert.rejects(async () => await webSearch("anything", { fetchImpl: impl }), /No web-search provider is configured/);
});

test("an explicit provider is honoured even when both keys are set", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-key-123456";
  process.env.TAVILY_API_KEY = "tavily-key-123456";
  const { impl, calls } = fakeFetch(200, { results: [{ url: "https://aktu.ac.in/b.pdf" }] });

  await webSearch("q", { fetchImpl: impl, provider: "tavily" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.tavily\.com/);

  calls.length = 0;
  await webSearch("q", { fetchImpl: impl, provider: "brave" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.search\.brave\.com/);

  // Without an explicit provider the historical preference still applies.
  calls.length = 0;
  await webSearch("q", { fetchImpl: impl });
  assert.match(calls[0].url, /api\.search\.brave\.com/);
});

test("two configured providers issue exactly one Brave call per query", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-key-123456";
  process.env.TAVILY_API_KEY = "tavily-key-123456";
  const { impl, calls } = fakeFetch(200, { web: { results: [] }, results: [] });

  // This is what executeDiscoveryRun does: each provider searches once.
  await webSearch("q", { fetchImpl: impl, provider: "brave" });
  await webSearch("q", { fetchImpl: impl, provider: "tavily" });

  const braveCalls = calls.filter((call) => /api\.search\.brave\.com/.test(call.url)).length;
  const tavilyCalls = calls.filter((call) => /api\.tavily\.com/.test(call.url)).length;
  assert.equal(braveCalls, 1);
  assert.equal(tavilyCalls, 1);
});

test("search failures surface the HTTP status", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-key-123456";
  const { impl } = fakeFetch(429, {});
  await assert.rejects(async () => await webSearch("x", { fetchImpl: impl }), /429/);
});
