import { NextResponse } from "next/server";

import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";
import { canGeneratePdf, consumeRequest, recordImage, recordPdf, recordTokens } from "@/lib/ai-quota";
import { getCurrentUser } from "@/lib/auth";
import { cleanChatText } from "@/lib/chat-format";
import { aiConfig, completeChat, type ContentPart } from "@/lib/acquisition/ai";
import { webSearch } from "@/lib/acquisition/providers";
import { buildParrotPdf } from "@/lib/parrot-pdf";
import { publishCatalogPdf } from "@/lib/catalogue-publish";
import { storePdfBuffer } from "@/lib/storage";
import { findSubjectInText, getSubjectCatalogue, type CatalogueItem } from "@/lib/catalogue";
import { resolveParrotPage, type ParrotPageContext } from "@/lib/parrot-context";

export const runtime = "nodejs";

type Mode = "explain" | "quiz" | "plan" | "notes" | "revision" | "pyq" | "formula";

type TutorPayload = {
  session_id?: string;
  message?: string;
  mode?: Mode;
  focus_topic?: string | null;
  force_pdf?: boolean;
  asked_question_ids?: string[];
  question_id?: string;
  answer?: string;
  question?: { id?: string; type?: string; stem?: string; options?: string[] } | null;
  university?: string | null;
  course?: string | null;
  branch?: string | null;
  semester?: string | null;
  /** The route the student is actually on, sent by the client on every turn. */
  page?: string | null;
  page_title?: string | null;
  /** Page of the PDF the student is reading, and any text they selected. */
  page_number?: number | null;
  selected_text?: string | null;
  /** The document open in the reader, with the page's extracted text. */
  document?: {
    id?: string;
    title?: string;
    subject?: string;
    code?: string | null;
    semester?: string | number | null;
    unit?: number | null;
    category?: string | null;
  } | null;
  document_page_text?: string | null;
  /** Private study material attached to this question; never published. */
  attachments?: { name?: string; mime_type?: string; data_url?: string; text?: string }[] | null;
};

type PreparedAttachment = { name: string; kind: "image" | "pdf"; dataUrl?: string; text?: string };

/**
 * Validates attachments before they reach a provider: at most three files, a
 * real image data URL, or text already extracted from a PDF in the browser.
 * Chat attachments are never stored in the public library.
 */
function prepareAttachments(input: TutorPayload["attachments"]): {
  attachments: PreparedAttachment[];
  error: string | null;
} {
  if (!input || !Array.isArray(input) || input.length === 0) return { attachments: [], error: null };
  if (input.length > 3) return { attachments: [], error: "Attach at most 3 files to one question." };

  const out: PreparedAttachment[] = [];
  for (const raw of input) {
    const name = String(raw?.name ?? "attachment")
      .replace(/[^\w.\- ]+/g, "_")
      .slice(0, 120);
    const dataUrl = typeof raw?.data_url === "string" ? raw.data_url : "";
    const text = typeof raw?.text === "string" ? raw.text : "";

    if (dataUrl) {
      const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return { attachments: [], error: "One attachment is not a supported image (PNG, JPEG, WebP or GIF)." };
      const bytes = Math.floor((match[2].length * 3) / 4);
      if (bytes > 4 * 1024 * 1024) return { attachments: [], error: `${name} is larger than 4 MB.` };
      out.push({ name, kind: "image", dataUrl });
    } else if (text.trim()) {
      out.push({ name, kind: "pdf", text: text.slice(0, 12_000) });
    } else {
      return {
        attachments: [],
        error: `${name} has no readable text. A scanned PDF needs OCR before Parrot can read it.`,
      };
    }
  }
  return { attachments: out, error: null };
}

type ApiReply = {
  text?: string;
  demo_mode?: boolean;
  question?: { id: string; type: "multiple_choice" | "short_answer"; stem: string; options: string[] } | null;
  plan?: { items?: { title: string; detail: string }[] } | null;
  explanation?: string;
  correct?: boolean;
  pdfKey?: string | null;
  videos?: RecommendedVideo[];
  intent?: string;
  library?: LibraryItem[];
  usage?: { remaining: number; limit: number; requests: number; charged: boolean };
  publication?: {
    resourceId: string | null;
    slug: string | null;
    url: string | null;
    verified: boolean;
    duplicate: boolean;
    reason: string;
  } | null;
};

type LibraryItem = {
  id: string;
  title: string;
  typeLabel: string;
  unitNo: number | null;
  originLabel: string;
  previewHref: string | null;
  downloadHref: string | null;
};

const MODE_SECTIONS: Record<string, string[]> = {
  notes: ["short-notes", "detailed-notes", "one-page-notes"],
  explain: ["short-notes", "detailed-notes", "one-page-notes"],
  revision: ["one-page-notes", "formula-sheets", "short-notes"],
  formula: ["formula-sheets", "short-notes"],
  pyq: ["previous-year-questions", "solved-papers", "important-questions"],
};

const MODE_CATEGORY: Record<string, string> = {
  notes: "digital-notes",
  explain: "digital-notes",
  revision: "one-page-notes",
  formula: "formula-sheet",
  // Generated practice questions are never filed as an actual previous-year paper.
  pyq: "important-questions",
};

const MODE_TITLE: Record<string, string> = {
  notes: "Unit-wise Study Notes",
  explain: "Study Notes",
  revision: "One-Page Revision Notes",
  formula: "Formula Sheet",
  pyq: "Practice Question Set",
};

function toLibraryItem(item: CatalogueItem): LibraryItem {
  return {
    id: item.id,
    title: item.title,
    typeLabel: item.typeLabel,
    unitNo: item.unitNo,
    originLabel: item.originLabel,
    previewHref: item.previewHref,
    downloadHref: item.downloadHref,
  };
}

function inferUnitNo(text: string): number | null {
  const match = text.match(/\bunit\s*[-–:]?\s*(\d{1,2})\b/i) ?? text.match(/\bunit\s*[-–:]?\s*(I|II|III|IV|V)\b/i);
  if (!match) return null;
  if (/^\d+$/.test(match[1])) {
    const value = Number(match[1]);
    return value >= 1 && value <= 12 ? value : null;
  }
  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  return roman[match[1].toUpperCase()] ?? null;
}

/**
 * Reads what the student actually asked for.
 *
 * The quick-action chips pass an explicit mode, but typed requests arrived as
 * "explain" regardless of wording, so "recommend videos on linked lists" got a
 * page of prose and "make a quiz" got notes. The message is checked first so a
 * spoken or typed request lands on the right capability; the chip's mode is the
 * fallback when the wording carries no intent.
 */
function detectIntent(message: string, mode: Mode): Mode | "videos" {
  const text = message.toLowerCase();

  if (/\b(video|videos|youtube|watch|lecture playlist)\b/.test(text) && /\b(recommend|suggest|show|find|get|any|best|good|watch)\b/.test(text)) {
    return "videos";
  }
  if (/\b(quiz|quizzes|mcq|mcqs|test me|practice questions?|mock test)\b/.test(text)) return "quiz";
  if (/\b(revision plan|study plan|study schedule|timetable|plan my)\b/.test(text)) return "plan";
  if (/\b(formula sheet|formulaes?|cheat sheet|all formulas)\b/.test(text)) return "formula";
  if (/\b(pyq|pyqs|previous year|past paper|last year paper|question paper)\b/.test(text)) return "pyq";
  if (/\b(revision notes|one page notes|quick revision)\b/.test(text)) return "revision";
  if (/\b(notes|summarise|summarize|summary)\b/.test(text)) return "notes";
  return mode;
}

function configured(): boolean {
  return aiConfig().configured;
}

function demoReply(message: string): ApiReply {
  return { text: message, demo_mode: true };
}

const TUTOR_SYSTEM = `You are Parrot AI, an exam-focused university tutor for Indian engineering students (primarily AKTU B.Tech).

Who you are talking to:
- A student who wants a clear answer, not decoration. Write the way a good teaching assistant writes.
- Identify university, course, branch, semester and subject from the student's message and the page context. If something essential is missing, ask one short clarifying question; otherwise answer.

How to write (important - the chat panel renders real Markdown):
- Use short paragraphs. Start with the answer, then the detail.
- Use "## " or "### " for section headings and "- " for bullets. Use numbered lists only for steps or ranked items.
- Bold a term with **term** only when it genuinely helps scanning, never for whole sentences.
- Use a table only for real comparisons (complexity, truth tables, limits). Keep it to three or four columns.
- No emoji, no ASCII art, no "=====" or "------" separator lines, no decorative arrows, no repeated emphasis. Do not wrap the whole reply in a code fence.
- Do not add a preamble like "Sure!" or a closing offer of further help.
- Keep maths plain and readable: x^2, sqrt(n), O(n log n), <=, !=, and Unicode symbols only where they are unambiguous.

Academic rules:
- Ground answers in the real syllabus. Do not invent unit numbers, topics, exam sessions or trends. If a syllabus version is uncertain, say which structure you are using.
- For notes requests give unit-wise structure, key definitions, algorithms or pseudocode where relevant, worked examples, complexity where applicable, and a short revision checklist.
- Distinguish actual PYQs, repeated questions, adapted practice and AI-generated practice. Never call generated questions a previous-year paper.
- Prefer dense, accurate prose over generic summaries.`;

function contextLine(p: TutorPayload, page: ParrotPageContext | null): string {
  const parts: string[] = [];
  if (p.university) parts.push(`University: ${p.university}`);
  if (p.course) parts.push(`Course: ${p.course}`);
  if (p.branch) parts.push(`Branch: ${p.branch}`);
  if (p.semester) parts.push(`Semester: ${p.semester}`);
  if (p.focus_topic) parts.push(`Focus topic: ${p.focus_topic}`);
  const line = parts.length ? `Student context: ${parts.join(" | ")}.` : "";
  const reader: string[] = [];
  if (typeof p.page_number === "number" && p.page_number > 0) {
    reader.push(`The student is reading page ${Math.trunc(p.page_number)} of the open PDF.`);
  }
  const selection = typeof p.selected_text === "string" ? p.selected_text.trim().slice(0, 1500) : "";
  if (selection) {
    reader.push(
      `Text the student selected in that PDF, between <<< and >>>: <<<${selection.replace(/</g, "(").replace(/>/g, ")")}>>>`,
    );
  }

  // Facts about the open document come from the reader, and the page text is
  // what the student is actually looking at. Answers about "this page" must be
  // grounded in it rather than in generic knowledge.
  const open = p.document;
  if (open?.title) {
    const meta = [open.subject, open.code, open.semester ? `semester ${open.semester}` : null, open.unit ? `unit ${open.unit}` : null, open.category]
      .filter(Boolean)
      .join(", ");
    reader.push(`The student has the document "${open.title}" open in the OKNotes PDF reader${meta ? ` (${meta})` : ""}.`);
  }
  const pageText = typeof p.document_page_text === "string" ? p.document_page_text.trim().slice(0, 7000) : "";
  if (pageText) {
    reader.push(
      `Text physically on that page, between [[[ and ]]]: [[[${pageText.replace(/\[/g, "(").replace(/\]/g, ")")}]]]`,
    );
  }

  // Verified page facts come from the catalogue, not from the model guessing.
  return [line, page?.line ?? "", reader.join(" ")].filter(Boolean).join(" ");
}

type RecommendedVideo = {
  title: string;
  url: string;
  videoId: string;
  thumbnail: string | null;
  snippet: string | null;
  author: string | null;
};

const YOUTUBE_ID = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{11})/;

/**
 * Confirms a video really exists and is embeddable, through YouTube's public
 * oEmbed endpoint, and takes the title and channel from YouTube itself.
 *
 * Search results were previously trusted directly: a stale or unrelated URL
 * still produced a card with a plausible title and a fabricated thumbnail path.
 * Now a candidate is shown only after YouTube returns its own metadata, and no
 * duration, view count or rating is ever produced — oEmbed does not provide
 * them, so inventing them would be fabrication.
 */
async function verifyVideo(videoId: string): Promise<RecommendedVideo | null> {
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${videoId}`,
  )}&format=json`;
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
    if (!data.title) return null;
    return {
      title: data.title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
      thumbnail: data.thumbnail_url ?? null,
      snippet: null,
      author: data.author_name ?? null,
    };
  } catch {
    return null;
  }
}

/** Bounded-concurrency verification so one slow lookup cannot stall the rest. */
async function verifyAll(ids: string[]): Promise<RecommendedVideo[]> {
  const out: RecommendedVideo[] = [];
  for (let index = 0; index < ids.length; index += 4) {
    const slice = ids.slice(index, index + 4);
    const checked = await Promise.all(slice.map(verifyVideo));
    for (const video of checked) if (video) out.push(video);
    if (out.length >= 6) break;
  }
  return out.slice(0, 6);
}

export async function recommendVerifiedVideos(query: string): Promise<RecommendedVideo[]> {
  const ids: string[] = [];
  let searchError: unknown = null;

  for (const searchQuery of [`site:youtube.com ${query}`, `${query} lecture youtube`]) {
    try {
      const results = await webSearch(searchQuery, { count: 10 });
      for (const result of results) {
        const match = result.url.match(YOUTUBE_ID);
        if (match && !ids.includes(match[1])) ids.push(match[1]);
      }
    } catch (error) {
      searchError = error;
    }
    if (ids.length >= 12) break;
  }

  // No candidates at all is a provider problem worth surfacing, not an empty list
  // that looks like "the web has no videos".
  if (ids.length === 0) {
    if (searchError) throw searchError;
    return [];
  }

  const verified = await verifyAll(ids);
  const seen = new Set<string>();
  return verified.filter((video) => {
    const key = video.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  const limited = rateLimit(`parrot:${clientIp(request)}`, 30, 60_000);
  if (limited) return limited;

  let body: { action?: unknown; payload?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail("Expected a JSON request body.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "";
  if (!body.payload || typeof body.payload !== "object") return fail("Missing Parrot request payload.", 400);
  const payload = body.payload as TutorPayload;

  const prepared = prepareAttachments(payload.attachments);
  if (prepared.error) return fail(prepared.error, 413);

  const serialized = JSON.stringify(payload);
  const sizeLimit = prepared.attachments.length > 0 ? 14_000_000 : 20_000;
  if (serialized.length > sizeLimit) return fail("That message is too long.", 413);

  // The AI budget belongs to the profile, and it is charged here — before any
  // provider call — so a modified client cannot get an unpaid answer.
  const learner = await getCurrentUser();
  const quota = await consumeRequest(learner?.id ?? null);
  const usageOut = {
    remaining: quota.remaining,
    limit: quota.limit,
    requests: quota.requests,
    charged: quota.charged,
  };
  if (!quota.allowed) {
    return NextResponse.json(
      { error: quota.reason ?? "Your AI allowance for today is used up.", usage: usageOut },
      { status: 429, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (action === "message") {
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    if (!message) return fail("A message is required.", 400);
    const chipMode: Mode = (payload.mode as Mode) || "explain";
    const mode = detectIntent(message, chipMode);
    const topic = typeof payload.focus_topic === "string" ? payload.focus_topic.trim() : "";
    // Resolved from the real route against the catalogue; never guessed.
    const pageContext = await resolveParrotPage(payload.page, payload.page_title);

    const images = prepared.attachments.filter((item) => item.kind === "image");
    if (images.length > 0) await recordImage(learner?.id ?? null, images.length);
    const attachmentText = prepared.attachments
      .filter((item) => item.kind === "pdf")
      .map(
        (item) =>
          `Attached PDF "${item.name}", text between <<< and >>>: <<<${(item.text ?? "").replace(/</g, "(").replace(/>/g, ")")}>>>`,
      )
      .join("\n\n");
    const prompt = [contextLine(payload, pageContext), attachmentText, message].filter(Boolean).join("\n\n");
    const userContent: string | ContentPart[] =
      images.length > 0
        ? [
            { type: "text", text: prompt },
            ...images.map((item) => ({ type: "image_url" as const, image_url: { url: item.dataUrl ?? "" } })),
          ]
        : prompt;

    if (!configured()) {
      return NextResponse.json(
        demoReply("Parrot AI is not configured on this server yet. Set AI_API_KEY to enable live answers."),
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      // A request for videos is answered with videos, not with a page of prose
      // that mentions a video the student cannot open.
      if (mode === "videos") {
        const query = [topic, message].filter(Boolean).join(" ").replace(/\b(recommend|suggest|show|find|any|best|good|videos?|youtube)\b/gi, " ").replace(/\s{2,}/g, " ").trim();
        const videos = await recommendVerifiedVideos(query || message);
        return NextResponse.json(
          {
            text: videos.length
              ? `Verified YouTube lectures for ${query || message}. Each link was confirmed with YouTube before it was shown.`
              : `No verifiable YouTube videos were found for ${query || message}. I will not list a video I cannot confirm exists.`,
            videos,
            intent: "videos",
            demo_mode: false,
            usage: usageOut,
          } as ApiReply,
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      if (mode === "quiz") {
        const result = await completeChat({
          json: true,
          temperature: 0.4,
          messages: [
            { role: "system", content: `${TUTOR_SYSTEM}\n\nGenerate ONE multiple-choice quiz question aligned to the student's syllabus. Return JSON only: {"text": short intro, "question": {"id": unique string, "type": "multiple_choice", "stem": question text, "options": [4 option strings]}}. Do not reveal the correct answer.` },
            { role: "user", content: userContent },
          ],
        });
        await recordTokens(learner?.id ?? null, result.usage);
        let parsed: { text?: string; question?: ApiReply["question"] } = {};
        try { parsed = JSON.parse(result.content) as typeof parsed; } catch { parsed = {}; }
        const question = parsed.question && parsed.question.stem && Array.isArray(parsed.question.options)
          ? { id: parsed.question.id || `q-${Date.now()}`, type: "multiple_choice" as const, stem: parsed.question.stem, options: parsed.question.options.slice(0, 6) }
          : null;
        return NextResponse.json({ text: cleanChatText(parsed.text || result.content || "Here is a question for you."), demo_mode: false, question, usage: usageOut } as ApiReply, { headers: { "Cache-Control": "no-store" } });
      }

      if (mode === "plan" || mode === "revision") {
        const result = await completeChat({
          json: true,
          temperature: 0.3,
          messages: [
            { role: "system", content: `${TUTOR_SYSTEM}\n\nCreate a focused revision/study plan. Return JSON only: {"text": short intro, "plan": {"items": [{"title": string, "detail": string}, ...]}} with 4-7 items.` },
            { role: "user", content: userContent },
          ],
        });
        await recordTokens(learner?.id ?? null, result.usage);
        let parsed: { text?: string; plan?: { items?: { title: string; detail: string }[] } } = {};
        try { parsed = JSON.parse(result.content) as typeof parsed; } catch { parsed = {}; }
        return NextResponse.json({ text: cleanChatText(parsed.text || result.content || "Here is a revision plan."), demo_mode: false, plan: parsed.plan ?? null, usage: usageOut } as ApiReply, { headers: { "Cache-Control": "no-store" } });
      }

      // Default: explain / notes / formula / pyq
      const intent = mode;

      // The library comes first: if the subject already has the PDF the student
      // is asking for, offer it instead of generating and storing a duplicate.
      // Text first (the student may name another subject), then the page they
      // are on, so "explain this unit" works without repeating the subject.
      const matchedSubject = (await findSubjectInText(`${topic} ${message}`)) ?? pageContext.subject ?? undefined;
      let library: LibraryItem[] = [];
      let catalogueSubjectSlug: string | null = null;
      let catalogueUnitNo: number | null = null;
      if (matchedSubject) {
        catalogueSubjectSlug = matchedSubject.slug;
        const catalogue = await getSubjectCatalogue(matchedSubject.slug);
        if (catalogue) {
          const wanted = MODE_SECTIONS[mode] ?? [];
          library = catalogue.items
            .filter((item) => wanted.includes(item.section))
            .slice(0, 8)
            .map(toLibraryItem);
          const inferred = inferUnitNo(`${topic} ${message}`) ?? pageContext.unitNo ?? null;
          if (inferred && catalogue.units.some((unit) => unit.unitNo === inferred)) catalogueUnitNo = inferred;
        }
      }

      const result = await completeChat({
        temperature: 0.3,
        maxTokens: 1200,
        messages: [
          { role: "system", content: `${TUTOR_SYSTEM}\n\nThe student's request type: ${intent}. Answer directly and concisely in clean Markdown. Do not pad with sections the student did not ask for. For notes requests, give unit-wise notes with definitions, key points, and exam tips only as needed. For formula requests, list the formulas with symbols and units. For PYQ practice, distinguish actual vs generated. Keep it dense and exam-focused. Prefer under 400 words unless the student explicitly asks for full notes.` },
          { role: "user", content: userContent },
        ],
      });
      await recordTokens(learner?.id ?? null, result.usage);
      const text = cleanChatText(result.content || "I could not find an answer for that.");

      // A PDF is only generated when the catalogue has nothing to offer, so a
      // repeat question does not create a second copy of the same material.
      let pdfKey: string | null = null;
      let publication: ApiReply["publication"] = null;
      // A PDF is produced for long, multi-part answers, not for every short
      // reply: a one-line explanation does not need a file.
      const workedProblems = (text.match(/^(?:#{2,3}\s*)?(?:problem|question|example)\s*\d+/gim) ?? []).length;
      const wantsPdf = text.length > 3200 || workedProblems >= 3;
      const forcePdf = payload.force_pdf === true;
      if ((forcePdf || (library.length === 0 && wantsPdf)) && (await canGeneratePdf(learner?.id ?? null))) {
        try {
          const baseTitle =
            payload.document?.title ??
            (topic
              ? `${topic} — ${MODE_TITLE[mode] ?? "Study Notes"}`
              : `${matchedSubject?.name ?? "Study Notes"} — ${MODE_TITLE[mode] ?? "Study Notes"}`);
          const title = payload.document?.title ? `${baseTitle} — Parrot answer` : baseTitle;
          const pdfBytes = await buildParrotPdf({
            title,
            subtitle: contextLine(payload, pageContext) || undefined,
            body: text,
          });
          const bytes = Buffer.from(pdfBytes);

          if (matchedSubject) {
            // Same publication path as acquisition and the revision engine:
            // store, associate, publish, then verify through the catalogue.
            const published = await publishCatalogPdf({
              bytes,
              title,
              description: `Generated by Parrot AI${catalogueUnitNo ? ` for unit ${catalogueUnitNo}` : ""} of ${matchedSubject.name}. Original OKNotes material, not a university document.`,
              subjectId: matchedSubject.id,
              categorySlug: MODE_CATEGORY[mode] ?? "digital-notes",
              unitNo: catalogueUnitNo,
              origin: "oknotes-self-made",
              verification: "source-grounded",
              contributor: "Parrot AI (OKNotes self-made)",
            });
            publication = {
              resourceId: published.resourceId,
              slug: published.slug,
              url: published.slug
                ? catalogueUnitNo
                  ? `/subjects/${matchedSubject.slug}/unit/${catalogueUnitNo}`
                  : `/subjects/${matchedSubject.slug}`
                : null,
              verified: published.verified,
              duplicate: published.duplicate,
              reason: published.reason,
            };
            // The stored object is downloadable either way; `publication.verified`
            // is what tells the client whether it is also in the library.
            pdfKey = published.storageKey;
            await recordPdf(learner?.id ?? null);
            if (!published.published) console.warn("[parrot] catalogue publication failed:", published.reason);
          } else {
            // No catalogue subject matched: the student still gets the file, but
            // nothing is filed into a subject it does not belong to.
            const stored = await storePdfBuffer(bytes, `${title}.pdf`);
            pdfKey = stored.storageKey;
            await recordPdf(learner?.id ?? null);
          }
        } catch (e) {
          console.warn("[parrot] pdf generation failed:", e instanceof Error ? e.message : e);
        }
      }

      return NextResponse.json(
        { text, demo_mode: false, pdfKey, intent: String(intent), library, publication, usage: usageOut } as ApiReply,
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Parrot AI failed.", 502);
    }
  }

  if (action === "answer") {
    const value = typeof payload.answer === "string" ? payload.answer.trim() : "";
    if (!value) return fail("An answer is required.", 400);

    if (!configured()) {
      return NextResponse.json({ correct: false, explanation: "Parrot AI is not configured on this server.", demo: true } as ApiReply, { headers: { "Cache-Control": "no-store" } });
    }

    const q = payload.question;
    try {
      const result = await completeChat({
        json: true,
        temperature: 0,
        messages: [
          { role: "system", content: "You are a grader. Given a quiz question, its options, and the student's answer, decide if it is correct. Return JSON only: {\"correct\": boolean, \"explanation\": string}. Be concise." },
          { role: "user", content: [`Question: ${q?.stem ?? "(unknown)"}`, `Options: ${(q?.options ?? []).join(" | ")}`, `Student answer: ${value}`].join("\n") },
        ],
      });
      let parsed: { correct?: boolean; explanation?: string } = {};
      try { parsed = JSON.parse(result.content) as typeof parsed; } catch { parsed = {}; }
      return NextResponse.json({ correct: parsed.correct === true, explanation: parsed.explanation ?? result.content } as ApiReply, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Parrot AI failed.", 502);
    }
  }

  if (action === "videos") {
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    if (!message) return fail("A query is required.", 400);
    try {
      const videos = await recommendVerifiedVideos(message);
      return NextResponse.json({ videos, demo_mode: false } as ApiReply, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Video search failed.", 502);
    }
  }

  return fail("Unknown Parrot action.", 400);
}