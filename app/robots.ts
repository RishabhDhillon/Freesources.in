import type { MetadataRoute } from "next";

import { SITE } from "@/lib/site";

/**
 * Private or interactive surfaces: nothing to index, and every crawl of them
 * costs database work.
 */
const PRIVATE_PATHS = [
  "/admin",
  "/api/",
  "/dashboard",
  "/learner",
  "/my-learning",
  "/profile",
  "/login",
  "/read/",
  "/search",
  "/support",
  "/request",
  "/contribute",
  "/send",
];

/**
 * AI crawlers that repeatedly fetched the same pages with no traffic in return.
 * robots.txt is a request, not a wall: the Worker refuses these agents before
 * any database work happens (see `workers/web-entry.js`).
 */
const AI_CRAWLERS = [
  "Reflectionbot",
  "ClaudeBot",
  "Claude-Web",
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "CCBot",
  "Bytespider",
  "PerplexityBot",
  "Amazonbot",
  "Applebot-Extended",
  "meta-externalagent",
  "Google-Extended",
  "cohere-ai",
  "Diffbot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    // Googlebot and Bingbot follow the "*" group, so public academic pages stay
    // open to the search engines that bring students here.
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
      { userAgent: AI_CRAWLERS, disallow: "/" },
    ],
    sitemap: new URL("/sitemap.xml", SITE.url).toString(),
  };
}
