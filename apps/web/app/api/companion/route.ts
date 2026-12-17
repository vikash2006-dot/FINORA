import { z } from "zod";
import { api, ApiError } from "@/lib/api";
import type { FinancialReply } from "@/lib/companion-actions";
import { browserReply } from "@/lib/companion-reply";

const interpretationInput = z.strictObject({
  question: z.string().max(220),
  previousIntent: z.string().regex(/^[a-zA-Z]{2,32}$/).optional(),
  runId: z.uuid(),
  requestKey: z.uuid().optional(),
  conversationId: z.uuid().optional(),
  parentTurnId: z.uuid().optional(),
});

const regenerationInput = z.strictObject({
  conversationId: z.uuid(),
  regenerateTurnId: z.uuid(),
  requestKey: z.uuid(),
  runId: z.uuid(),
});

const educationInput = z.strictObject({
  educationTopic: z.enum([
    "emergency",
    "budgeting",
    "interest",
    "savings",
    "cash",
    "wealth",
    "credit",
    "inflation",
    "diversification",
    "fraud",
  ]),
  runId: z.uuid(),
});

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const expected =
    process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  if (origin !== expected) return new Response(null, { status: 403 });
  if (!request.body) return new Response(null, { status: 400 });
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.length;
    if (bytes > 4096) {
      await reader.cancel();
      return new Response(null, { status: 413 });
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  let query: unknown;
  try {
    query = JSON.parse(text + decoder.decode());
  } catch {
    return new Response(null, { status: 400 });
  }

  const cancel = new AbortController();
  const signal = AbortSignal.any([request.signal, cancel.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      if (signal.aborted) {
        controller.close();
        return;
      }
      const send = (event: unknown) =>
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      try {
        send({ type: "progress", stage: "accepted" });
        if (
          query &&
          typeof query === "object" &&
          Object.hasOwn(query, "educationTopic")
        ) {
          const parsed = educationInput.safeParse(query);
          if (!parsed.success) {
            send({
              type: "error",
              message: "FINORA could not load that topic.",
            });
            return;
          }
          send({ type: "progress", stage: "education" });
          const education = await api(
            "/companion/education",
            "POST",
            { topic: parsed.data.educationTopic },
            undefined,
            signal,
          );
          if (!signal.aborted) send({ type: "result", education });
          return;
        }
        let interpretation:
          | { intent: string; period: string; selection?: unknown }
          | undefined;
        if (
          query &&
          typeof query === "object" &&
          Object.hasOwn(query, "question")
        ) {
          const parsed = interpretationInput.safeParse(query);
          if (!parsed.success) {
            send({
              type: "error",
              message: "FINORA could not interpret this question.",
            });
            return;
          }
          const { question, previousIntent, ...ids } = parsed.data;
          send({ type: "progress", stage: "interpreting" });
          const suggested = await api<{
            choice: { intent: string; period: string } | null;
            selection?: {
              raw: string | null;
              corrected: string | null;
              status: string;
              domain: string | null;
              language: string;
              reason?: string;
            };
          }>("/companion/interpret", "POST", { question, ...(previousIntent ? { previousIntent } : {}) }, undefined, signal);
          if (signal.aborted) return;
          if (!suggested.choice) {
            send({
              type: "error",
              message:
                suggested.selection?.reason ??
                "Try asking about your income, spending, savings, budgets, goals, subscriptions or health score.",
              selection: suggested.selection,
            });
            return;
          }
          interpretation = { ...suggested.choice, selection: suggested.selection };
          query = { ...ids, ...suggested.choice };
        }
        let readPath = "/companion/read";
        if (
          query &&
          typeof query === "object" &&
          Object.hasOwn(query, "regenerateTurnId")
        ) {
          const parsed = regenerationInput.safeParse(query);
          if (!parsed.success) {
            send({
              type: "error",
              message: "FINORA could not reopen that saved request.",
            });
            return;
          }
          const { conversationId, regenerateTurnId, ...attempt } = parsed.data;
          readPath = `/companion/conversations/${conversationId}/turns/${regenerateTurnId}/regenerate`;
          query = attempt;
        }
        send({ type: "progress", stage: "reading" });
        const reply = await api<FinancialReply>(
          readPath,
          "POST",
          query,
          undefined,
          signal,
        );
        if (!signal.aborted)
          send({ type: "result", reply: browserReply(reply), interpretation });
      } catch (error) {
        if (!signal.aborted)
          send({
            type: "error",
            message:
              error instanceof ApiError && [401, 403].includes(error.status)
                ? "Personalized access is unavailable. Review your Companion permissions."
                : "FINORA could not load the report. Try again in a moment.",
          });
      } finally {
        if (!cancel.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancel.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function DELETE(request: Request) {
  const expected =
    process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  if (request.headers.get("origin") !== expected)
    return new Response(null, { status: 403 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
    return new Response(null, { status: 400 });
  try {
    const result = await api<{ cancelled: boolean; state?: "completed" }>(
      `/companion/requests/${id}/cancel`,
      "POST",
    );
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return new Response(null, {
      status: error instanceof ApiError ? error.status : 502,
    });
  }
}
