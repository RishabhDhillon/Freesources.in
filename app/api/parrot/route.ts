import { NextResponse } from "next/server";

import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";
import { aiConfig, completeChat } from "@/lib/acquisition/ai";
import { webSearch } from "@/lib/acquisition/providers";
import { storePdfBuffer } from "@/lib/storage";
import { buildParrotPdf } from "@/lib/parrot-pdf";

export const runtime = "nodejs";

type Mode = "explain" | "quiz" | "plan" | "notes" | "revision" | "pyq" | "formula";

type TutorPayload = {
  session_id?: string;
  message?: string;
  mode?: Mode;
  focus_topic?: string | null;
  asked_question_ids?: string[];
  question_id?: string;
  answer?: string;
  question?: { id?: string; type?: string; stem?: string; options?: string[] } | null;
  university?: string | null;
  course?: string | null;
  branch?: string | null;
  semester?: string | null;
};

type ApiReply = {
  text?: string;
  demo_mode?: boolean;
  question?: { id: string; type: "multiple_choice" | "short_answer"; stem: string; options: string[] } | null;
  plan?: { items?: { title: string; detail: string }[] } | null;
  explanation?: string;
  correct?: boolean;
  pdfKey?: string | null;
  videos?: { title: string; url: string; videoId: string | null; thumbnail: string | null; snippet: string | null }[];
  intent?: string;
};

function configured(): boolean {
  return aiConfig().configured;
}

function demoReply(message: string): ApiReply {
  return { text: message, demo_mode: true };
}

const TUTOR_SYSTEM = `You are Parrot AI, an exam-focused university tutor for Indian engineering students (primarily AKTU B.Tech).

Behaviour rules:
- Be direct, academic, and useful. No greetings like "Squawk!", no emojis, no motivational filler.
- Identify university, course, branch, semester and subject from the student's message and any provided context. If a critical detail is genuinely missing, ask one concise clarification question; otherwise proceed.
- Ground answers in the real syllabus. Do not invent unit numbers, topics, PYQs, or exam trends. If you are unsure of an exact syllabus version, say so and use the commonly accepted structure.
- When asked for notes, produce structured, unit-wise notes with: verified syllabus identification, unit-wise study structure, detailed but concise notes, key definitions and terminology, algorithms and pseudocode where relevant, diagram descriptions where useful, worked examples, complexity tables where applicable, important exam concepts, likely question formats (clearly labelled as practice, not actual PYQs), a summary, and a revision checklist.
- Distinguish clearly between actual PYQs, repeated questions, adapted practice questions, and AI-generated practice questions. Never label generated content as an actual PYQ.
- Keep mathematical expressions in plain text that renders cleanly (use ^ for powers, sqrt() etc.) and avoid broken symbols.
- Prefer concise, high-density academic prose over long generic summaries.`;

function contextLine(p: TutorPayload): string {
  const parts: string[] = [];
  if (p.university) parts.push(`University: ${p.university}`);
  if (p.course) parts.push(`Course: ${p.course}`);
  if (p.branch) parts.push(`Branch: ${p.branch}`);
  if (p.semester) parts.push(`Semester: ${p.semester}`);
  if (p.focus_topic) parts.push(`Focus topic: ${p.focus_topic}`);
  return parts.length ? `Student context: ${parts.join(" | ")}.` : "";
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

  const serialized = JSON.stringify(payload);
  if (serialized.length > 20_000) return fail("That message is too long.", 413);

  if (action === "message") {
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    if (!message) return fail("A message is required.", 400);
    const mode: Mode = (payload.mode as Mode) || "explain";
    const topic = typeof payload.focus_topic === "string" ? payload.focus_topic.trim() : "";

    if (!configured()) {
      return NextResponse.json(
        demoReply("Parrot AI is not configured on this server yet. Set AI_API_KEY to enable live answers."),
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      if (mode === "quiz") {
        const result = await completeChat({
          json: true,
          temperature: 0.4,
          messages: [
            { role: "system", content: `${TUTOR_SYSTEM}\n\nGenerate ONE multiple-choice quiz question aligned to the student's syllabus. Return JSON only: {"text": short intro, "question": {"id": unique string, "type": "multiple_choice", "stem": question text, "options": [4 option strings]}}. Do not reveal the correct answer.` },
            { role: "user", content: `${contextLine(payload)}\n${message}` },
          ],
        });
        let parsed: { text?: string; question?: ApiReply["question"] } = {};
        try { parsed = JSON.parse(result.content) as typeof parsed; } catch { parsed = {}; }
        const question = parsed.question && parsed.question.stem && Array.isArray(parsed.question.options)
          ? { id: parsed.question.id || `q-${Date.now()}`, type: "multiple_choice" as const, stem: parsed.question.stem, options: parsed.question.options.slice(0, 6) }
          : null;
        return NextResponse.json({ text: parsed.text || result.content || "Here is a question for you.", demo_mode: false, question } as ApiReply, { headers: { "Cache-Control": "no-store" } });
      }

      if (mode === "plan" || mode === "revision") {
        const result = await completeChat({
          json: true,
          temperature: 0.3,
          messages: [
            { role: "system", content: `${TUTOR_SYSTEM}\n\nCreate a focused revision/study plan. Return JSON only: {"text": short intro, "plan": {"items": [{"title": string, "detail": string}, ...]}} with 4-7 items.` },
            { role: "user", content: `${contextLine(payload)}\n${message}` },
          ],
        });
        let parsed: { text?: string; plan?: { items?: { title: string; detail: string }[] } } = {};
        try { parsed = JSON.parse(result.content) as typeof parsed; } catch { parsed = {}; }
        return NextResponse.json({ text: parsed.text || result.content || "Here is a revision plan.", demo_mode: false, plan: parsed.plan ?? null } as ApiReply, { headers: { "Cache-Control": "no-store" } });
      }

      // Default: explain / notes / formula / pyq
      const intent = mode;
      const result = await completeChat({
        temperature: 0.3,
        messages: [
          { role: "system", content: `${TUTOR_SYSTEM}\n\nThe student's request type: ${intent}. Produce a thorough, syllabus-aligned response in clean Markdown with headings. For notes requests include all required sections (syllabus id, unit-wise structure, definitions, algorithms/pseudocode, examples, complexity tables, exam concepts, likely question formats labelled as practice, summary, revision checklist). For formula requests produce a formula sheet. For PYQ practice, distinguish actual vs generated. Keep it dense and exam-focused.` },
          { role: "user", content: `${contextLine(payload)}\n${message}` },
        ],
      });
      const text = result.content || "I could not find an answer for that.";

      // Immediate PDF generation
      let pdfKey: string | null = null;
      try {
        const pdfBytes = await buildParrotPdf({
          title: topic ? `${topic} — Study Notes` : "Study Notes",
          subtitle: contextLine(payload) || undefined,
          body: text,
        });
        const stored = await storePdfBuffer(Buffer.from(pdfBytes), "parrot-notes.pdf");
        pdfKey = stored.storageKey;
      } catch (e) {
        console.warn("[parrot] pdf generation failed:", e instanceof Error ? e.message : e);
      }

      return NextResponse.json({ text, demo_mode: false, pdfKey, intent } as ApiReply, { headers: { "Cache-Control": "no-store" } });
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
      const results = await webSearch(`site:youtube.com ${message}`, { count: 8 });
      const videos = results
        .map((r) => {
          const url = r.url;
          const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
          const videoId = m ? m[1] : null;
          return {
            title: r.title || "YouTube video",
            url,
            videoId,
            thumbnail: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null,
            snippet: r.snippet,
          };
        })
        .filter((v) => v.videoId);
      return NextResponse.json({ videos, demo_mode: false } as ApiReply, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Video search failed.", 502);
    }
  }

  return fail("Unknown Parrot action.", 400);
}