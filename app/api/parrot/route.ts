import { NextResponse } from "next/server";

import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";
import { aiConfig, completeChat } from "@/lib/acquisition/ai";

export const runtime = "nodejs";

type Mode = "explain" | "quiz" | "plan";

type TutorPayload = {
  session_id?: string;
  message?: string;
  mode?: Mode;
  focus_topic?: string | null;
  asked_question_ids?: string[];
  question_id?: string;
  answer?: string;
  question?: { id?: string; type?: string; stem?: string; options?: string[] } | null;
};

type ApiReply = {
  text?: string;
  demo_mode?: boolean;
  question?: { id: string; type: "multiple_choice" | "short_answer"; stem: string; options: string[] } | null;
  plan?: { items?: { title: string; detail: string }[] } | null;
  explanation?: string;
  correct?: boolean;
};

function configured(): boolean {
  return aiConfig().configured;
}

function demoReply(message: string): ApiReply {
  return { text: message, demo_mode: true };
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
    const mode: Mode = payload.mode === "quiz" || payload.mode === "plan" ? payload.mode : "explain";
    const topic = typeof payload.focus_topic === "string" ? payload.focus_topic.trim() : "";

    if (!configured()) {
      return NextResponse.json(
        demoReply(
          "Parrot AI is not configured on this server yet. Set AI_API_KEY (and AI_PROVIDER/AI_MODEL) to enable live answers.",
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      if (mode === "explain") {
        const result = await completeChat({
          temperature: 0.3,
          messages: [
            {
              role: "system",
              content:
                "You are Parrot AI, a friendly study tutor for university students. Explain concepts clearly, concisely and accurately. " +
                (topic ? `The student is currently studying: ${topic}. ` : "") +
                "Use plain language, short paragraphs, and, when helpful, a few bullet points. Do not invent facts.",
            },
            { role: "user", content: message },
          ],
        });
        return NextResponse.json(
          { text: result.content || "I could not find an answer for that.", demo_mode: false } as ApiReply,
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      if (mode === "quiz") {
        const result = await completeChat({
          json: true,
          temperature: 0.4,
          messages: [
            {
              role: "system",
              content:
                "You are Parrot AI, a study tutor. Generate ONE multiple-choice quiz question. " +
                (topic ? `Topic: ${topic}. ` : "") +
                'Return JSON only: {"text": short intro, "question": {"id": unique string, "type": "multiple_choice", "stem": question text, "options": [4 option strings]}}. ' +
                "Do not reveal the correct answer in the text.",
            },
            { role: "user", content: message },
          ],
        });
        let parsed: { text?: string; question?: ApiReply["question"] } = {};
        try {
          parsed = JSON.parse(result.content) as typeof parsed;
        } catch {
          parsed = {};
        }
        const question = parsed.question && parsed.question.stem && Array.isArray(parsed.question.options)
          ? {
              id: parsed.question.id || `q-${Date.now()}`,
              type: "multiple_choice" as const,
              stem: parsed.question.stem,
              options: parsed.question.options.slice(0, 6),
            }
          : null;
        return NextResponse.json(
          {
            text: parsed.text || result.content || "Here is a question for you.",
            demo_mode: false,
            question,
          } as ApiReply,
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      // plan
      const result = await completeChat({
        json: true,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "You are Parrot AI, a study tutor. Create a short revision plan. " +
              (topic ? `Topic: ${topic}. ` : "") +
              'Return JSON only: {"text": short intro, "plan": {"items": [{"title": string, "detail": string}, ...]}} with 3-5 items.',
          },
          { role: "user", content: message },
        ],
      });
      let parsed: { text?: string; plan?: { items?: { title: string; detail: string }[] } } = {};
      try {
        parsed = JSON.parse(result.content) as typeof parsed;
      } catch {
        parsed = {};
      }
      return NextResponse.json(
        {
          text: parsed.text || result.content || "Here is a revision plan.",
          demo_mode: false,
          plan: parsed.plan ?? null,
        } as ApiReply,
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
      return NextResponse.json(
        { correct: false, explanation: "Parrot AI is not configured on this server.", demo: true } as ApiReply,
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const q = payload.question;
    try {
      const result = await completeChat({
        json: true,
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "You are a grader. Given a quiz question, its options, and the student's answer, decide if it is correct. " +
              'Return JSON only: {"correct": boolean, "explanation": string}. Be concise and encouraging.',
          },
          {
            role: "user",
            content: [
              `Question: ${q?.stem ?? "(unknown)"}`,
              `Options: ${(q?.options ?? []).join(" | ")}`,
              `Student answer: ${value}`,
            ].join("\n"),
          },
        ],
      });
      let parsed: { correct?: boolean; explanation?: string } = {};
      try {
        parsed = JSON.parse(result.content) as typeof parsed;
      } catch {
        parsed = {};
      }
      return NextResponse.json(
        { correct: parsed.correct === true, explanation: parsed.explanation ?? result.content } as ApiReply,
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Parrot AI failed.", 502);
    }
  }

  return fail("Unknown Parrot action.", 400);
}
