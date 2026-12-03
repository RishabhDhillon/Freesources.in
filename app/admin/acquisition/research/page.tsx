import Link from "next/link";
import { AlertTriangle, CheckCircle2, Globe, Search, Sparkles } from "lucide-react";

import ConfirmForm from "@/components/admin/confirm-form";
import { aiProviderInfo, searchProviderInfo } from "@/lib/acquisition/providers";
import { listRecommendations } from "@/lib/acquisition/research";
import { KIND_LABELS, listSubjects } from "@/lib/acquisition/commands";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

function parseList(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export default async function ResearchPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const { ok, error } = await searchParams;
  const ai = aiProviderInfo();
  const search = searchProviderInfo();
  const pending = await listRecommendations("pending");
  const approved = await listRecommendations("approved");
  const subjects = await listSubjects();

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">AI acquisition</p>
        <h1 className="mt-1 text-2xl">Source research &amp; approval</h1>
        <p className="mt-1 text-sm text-muted">
          The agent searches the web, probes each source and proposes a collection plan. Nothing is downloaded until you
          approve a source, and nothing is published without a second review of the document itself.
        </p>
      </div>

      {(ok || error) && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            error ? "border-red-300/60 bg-red-50 text-red-800" : "border-primary/30 bg-mint text-primary"
          }`}
        >
          {error ?? ok}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <section className="card p-4">
          <div className="flex items-start gap-2">
            {ai.configured ? (
              <CheckCircle2 size={16} className="mt-0.5 text-primary" />
            ) : (
              <AlertTriangle size={16} className="mt-0.5 text-accent" />
            )}
            <div className="text-xs">
              <p className="font-semibold">AI provider</p>
              <p className="text-muted">
                {ai.configured ? `${ai.providerLabel} · ${ai.model}` : `Not configured — set ${ai.keyVariable}.`}
              </p>
              {ai.configured && <p className="mt-1 text-[0.65rem] text-muted">Endpoint: {ai.endpointHost}</p>}
              <Link href="/api/admin/acquisition/health?probe=1" className="mt-1 inline-block text-[0.68rem] text-primary hover:underline">
                Live health check
              </Link>
            </div>
          </div>
        </section>
        <section className="card p-4">
          <div className="flex items-start gap-2">
            {search.configured ? (
              <CheckCircle2 size={16} className="mt-0.5 text-primary" />
            ) : (
              <AlertTriangle size={16} className="mt-0.5 text-accent" />
            )}
            <div className="text-xs">
              <p className="font-semibold">Web search</p>
              <p className="text-muted">
                {search.configured ? `Provider: ${search.provider}` : `Not configured — set ${search.keyVariable}.`}
              </p>
              <p className="mt-1 text-[0.65rem] text-muted">
                Research requires a search provider. Without one the agent reports “not configured” instead of guessing
                sources.
              </p>
            </div>
          </div>
        </section>
      </div>

      <section className="card p-5">
        <h2 className="text-sm font-semibold">Ask the agent</h2>
        <p className="mt-1 text-xs text-muted">
          Examples: “Find the best sources for AKTU B.Tech CSE semester 3 Data Structures notes, PYQs and solved papers.”
          · “Search for missing DSTL resources and propose a collection plan.”
        </p>
        <ConfirmForm className="mt-3 space-y-3">
          <input type="hidden" name="action" value="run_research" />
          <textarea
            name="command"
            required
            rows={3}
            className="input w-full"
            placeholder="Find official sources for COA notes and recommend which sources to collect from."
          />
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div>
              <label htmlFor="subjectId" className="label">
                Subject (optional — helps the agent)
              </label>
              <select id="subjectId" name="subjectId" className="input">
                <option value="">Detect from the command</option>
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.semester ? `S${subject.semester} · ` : ""}
                    {subject.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="limit" className="label">
                Sources to recommend
              </label>
              <input id="limit" name="limit" type="number" min={1} max={10} defaultValue={6} className="input" />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              <Sparkles size={14} /> Run research
            </button>
          </div>
        </ConfirmForm>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Pending recommendations ({pending.length})</h2>
          {pending.length > 0 && (
            <ConfirmForm className="inline" message="Approve every pending non-duplicate source?">
              <input type="hidden" name="action" value="approve_all_sources" />
              <button type="submit" className="btn btn-secondary btn-sm">
                Approve all
              </button>
            </ConfirmForm>
          )}
        </div>
        {pending.length === 0 ? (
          <p className="mt-3 text-xs text-muted">
            No pending sources. {search.configured ? "Run a research command above." : "Configure a search provider first."}
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {pending.map((source) => (
              <article key={source.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">
                      {source.name}{" "}
                      <span className="ml-1 rounded-full bg-paper px-2 py-0.5 text-[0.6rem] uppercase tracking-wide text-muted">
                        {source.category}
                      </span>
                      {source.duplicate_of && (
                        <span className="ml-1 rounded-full bg-accent-soft px-2 py-0.5 text-[0.6rem] text-accent">
                          already known
                        </span>
                      )}
                    </p>
                    <a href={source.url} target="_blank" rel="noreferrer noopener" className="text-[0.7rem] text-primary hover:underline">
                      <Globe size={11} className="mr-1 inline" />
                      {source.domain}
                    </a>
                  </div>
                  <span className="text-[0.62rem] text-muted">{formatDate(source.created_at)}</span>
                </div>
                <p className="mt-2 text-[0.72rem] text-muted">{source.rationale}</p>
                <div className="mt-2 grid gap-2 text-[0.68rem] text-muted sm:grid-cols-2">
                  <p>
                    <strong className="text-ink">Types:</strong> {parseList(source.document_types).join(", ") || "—"}
                  </p>
                  <p>
                    <strong className="text-ink">Coverage:</strong> {source.coverage || "—"}
                  </p>
                  <p>
                    <strong className="text-ink">Quality:</strong> {source.quality || "—"}
                  </p>
                  <p>
                    <strong className="text-ink">Method:</strong> {source.collection_method || "—"}
                  </p>
                  <p>
                    <strong className="text-ink">Direct download:</strong> {source.direct_download ? "appears possible" : "no"}
                  </p>
                  <p>
                    <strong className="text-ink">robots.txt:</strong>{" "}
                    {source.robots_allowed === null ? "unknown" : source.robots_allowed ? "allows reading" : "disallows crawling"}
                  </p>
                </div>
                {parseList(source.limitations).length > 0 && (
                  <p className="mt-1 text-[0.68rem] text-accent">Risks: {parseList(source.limitations).join("; ")}</p>
                )}
                <div className="mt-2 flex gap-3">
                  <ConfirmForm className="inline">
                    <input type="hidden" name="action" value="approve_source" />
                    <input type="hidden" name="sourceId" value={source.id} />
                    <button type="submit" className="text-[0.7rem] text-primary hover:underline">
                      Approve source
                    </button>
                  </ConfirmForm>
                  <ConfirmForm className="inline" message="Reject this source?">
                    <input type="hidden" name="action" value="reject_source" />
                    <input type="hidden" name="sourceId" value={source.id} />
                    <button type="submit" className="text-[0.7rem] text-red-700 hover:underline">
                      Reject
                    </button>
                  </ConfirmForm>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card p-5">
        <h2 className="text-sm font-semibold">Start a collection job</h2>
        <p className="mt-1 text-xs text-muted">
          Collection reads only approved sources for the chosen subject. {approved.length} approved source(s) are available.
          Files stop in the review queue.
        </p>
        <ConfirmForm className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
          <input type="hidden" name="action" value="start_collection" />
          <div className="sm:col-span-2">
            <label htmlFor="collection-subject" className="label">
              Subject
            </label>
            <select id="collection-subject" name="subjectId" required className="input">
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  S{subject.semester} · {subject.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="yearFrom" className="label">
              From year
            </label>
            <input id="yearFrom" name="yearFrom" type="number" min={2010} max={2030} className="input" />
          </div>
          <div>
            <label htmlFor="yearTo" className="label">
              To year
            </label>
            <input id="yearTo" name="yearTo" type="number" min={2010} max={2030} className="input" />
          </div>
          <fieldset className="sm:col-span-4">
            <legend className="label">Resource types</legend>
            <div className="flex flex-wrap gap-3 text-xs">
              {Object.entries(KIND_LABELS).map(([kind, label]) => (
                <label key={kind} className="flex items-center gap-1.5">
                  <input type="checkbox" name="kinds" value={kind} defaultChecked={kind !== "syllabus"} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="sm:col-span-3">
            <label htmlFor="sourceDomains" className="label">
              Domains (optional, comma separated — defaults to approved sources)
            </label>
            <input id="sourceDomains" name="sourceDomains" className="input" placeholder="aktu.ac.in, fms.aktu.ac.in" />
          </div>
          <button type="submit" className="btn btn-primary btn-sm">
            <Search size={14} /> Queue collection
          </button>
        </ConfirmForm>
      </section>
    </div>
  );
}
