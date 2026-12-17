import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  companionPeriod,
  companionTool,
  type CompanionQuery,
  type CompanionReport,
} from "./companion-tools";

const presentation = z.strictObject({
  requestId: z.uuid(),
  engine: z.literal("deterministic"),
  evidenceIds: z.array(z.string()).max(25),
});

export async function presentEvidence(
  owner: string,
  report: { metrics: unknown[]; period?: unknown; imports?: unknown },
  signal?: AbortSignal,
  requestId = randomUUID(),
) {
  const evidenceIds = report.metrics.map((_, index) => `${requestId}:${index}`);
  const fallback = {
    requestId,
    engine: "deterministic" as const,
    evidenceIds,
    renderedBy: "api" as const,
  };
  const result = presentation.safeParse(
    await callCompanion(
      "evidence",
      {
        owner,
        request_id: requestId,
        scope: "present_financial_evidence",
        metrics: report.metrics,
        period: report.period,
        imports: report.imports,
      },
      1500,
      signal,
    ),
  );
  if (
    result.success &&
    result.data.requestId === requestId &&
    result.data.evidenceIds.length === evidenceIds.length &&
    result.data.evidenceIds.every((id, index) => id === evidenceIds[index])
  )
    return { ...result.data, renderedBy: "private_service" as const };
  return fallback;
}

export async function callCompanion(
  route:
    | "evidence"
    | "education"
    | "orchestrate"
    | "orchestrate-batch"
    | "plan"
    | "interpret",
  payload: object,
  deadline: number,
  signal?: AbortSignal,
): Promise<unknown> {
  if (process.env.FINORA_RESTRICTED_PREVIEW === "1") return undefined;
  const secret = process.env.FINORA_COMPANION_INTERNAL_KEY ?? "";
  if (!/^[a-f0-9]{64}$/i.test(secret)) return undefined;
  try {
    const origin = new URL(
      process.env.AI_SERVICE_URL ?? "http://127.0.0.1:8000",
    );
    if (
      !["http:", "https:"].includes(origin.protocol) ||
      !["localhost", "127.0.0.1", "ai"].includes(origin.hostname) ||
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== "/"
    )
      return undefined;
    const path = "/internal/companion/" + route;
    const stamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", Buffer.from(secret, "hex"))
      .update(`finora-api\nfinora-ai\nPOST\n${path}\n${stamp}\n`)
      .update(body)
      .digest("hex");
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      body,
      redirect: "error",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(deadline)])
        : AbortSignal.timeout(deadline),
      headers: {
        "content-type": "application/json",
        "x-finora-time": stamp,
        "x-finora-signature": signature,
      },
    });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}

const educationPresentation = z.strictObject({
  provider: z.enum(["deterministic", "gemini", "ollama"]),
  presentation: z.enum(["definition", "walkthrough"]),
});
export async function presentEducation(topic: string, signal?: AbortSignal) {
  const result = educationPresentation.safeParse(
    await callCompanion(
      "education",
      {
        request_id: randomUUID(),
        scope: "present_public_education",
        topic,
      },
      10_000,
      signal,
    ),
  );
  return result.success
    ? result.data
    : {
        provider: "deterministic" as const,
        presentation: "definition" as const,
      };
}

const financialPlan = z.strictObject({
  requestId: z.uuid(),
  focus: z.number().int().nonnegative(),
  follow_up: z.enum(["expenses", "savings", "netWorth"]).optional(),
});

export async function planFinancialPresentation(
  intent: CompanionQuery["intent"],
  report: CompanionReport,
  evidence: { requestId: string; evidenceIds: string[] },
  signal: AbortSignal,
) {
  if (!report.metrics.length || report.metrics.length > 25) return undefined;
  const requestId = randomUUID();
  const result = financialPlan.safeParse(
    await callCompanion(
      "plan",
      {
        request_id: requestId,
        tool: intent,
        signals: report.metrics.map((metric) => ({
          unit: metric.unit ?? "INR",
          direction: metric.value.startsWith("-")
            ? "negative"
            : metric.value === "0.00"
              ? "zero"
              : "positive",
        })),
      },
      3500,
      signal,
    ),
  );
  if (!result.success || result.data.requestId !== requestId) return undefined;
  const evidenceId = evidence.evidenceIds[result.data.focus];
  if (!evidenceId) return undefined;
  return {
    evidenceId,
    followUp:
      result.data.follow_up === intent ? undefined : result.data.follow_up,
  };
}

const interpretedTool = companionTool.exclude([
  "accountEntity",
  "accountHistory",
  "recentExpenses",
  "savingsHistory",
  "interestPaid",
  "spendingChange",
  "spendingEntity",
]);

const interpretation = z.strictObject({
  requestId: z.uuid(),
  intent: interpretedTool,
  period: companionPeriod,
});

export async function interpretFinancialQuestion(
  question: string,
  signal: AbortSignal,
) {
  const requestId = randomUUID();
  const result = interpretation.safeParse(
    await callCompanion(
      "interpret",
      { request_id: requestId, question },
      5000,
      signal,
    ),
  );
  if (!result.success || result.data.requestId !== requestId) return undefined;
  const period =
    /\b(?:last|previous) month\b|pichle (?:mahine|month)|पिछले महीने/i.test(
      question,
    )
      ? "previous"
      : /\bthis year\b/i.test(question)
        ? "year"
        : /\blast (?:three|3) months\b/i.test(question)
          ? "three"
          : /\blast (?:six|6) months\b/i.test(question)
            ? "six"
            : "current";
  return { intent: result.data.intent, period };
}

export function financialResponseBlocks(
  tool: CompanionQuery["intent"],
  report: CompanionReport,
  evidenceIds: string[],
  assistance?: {
    evidenceId: string;
    followUp?: "expenses" | "savings" | "netWorth";
  },
  coverageIds: string[] = [],
) {
  const blocks: (
    | { type: "metric"; evidenceId: string; featured: boolean }
    | {
        type: "comparison" | "categoryContribution" | "chart";
        evidenceIds: string[];
        variant?: "line" | "comparison" | "bar";
      }
    | {
        type: "explanation";
        evidenceIds: string[];
        template: "recorded_category_changes";
      }
    | { type: "dataQuality"; source: "report"; evidenceIds: string[] }
    | { type: "clarification"; source: "report" }
    | { type: "followUp"; topic: "expenses" | "savings" | "netWorth" }
  )[] = evidenceIds.map((evidenceId) => ({
    type: "metric",
    evidenceId,
    featured: assistance?.evidenceId === evidenceId,
  }));
  if ("chart" in report && report.chart && evidenceIds.length > 1)
    blocks.push({ type: "chart", variant: report.chart, evidenceIds });
  if (
    tool === "comparison" &&
    "comparisonPeriod" in report &&
    report.comparisonPeriod &&
    evidenceIds.length > 1
  )
    blocks.push({ type: "comparison", evidenceIds: evidenceIds.slice(0, 2) });
  if (tool === "spendingChange" && evidenceIds.length) {
    blocks.push({ type: "categoryContribution", evidenceIds });
    blocks.push({
      type: "explanation",
      template: "recorded_category_changes",
      evidenceIds,
    });
  }
  if (tool === "quality")
    blocks.push({
      type: "dataQuality",
      source: "report",
      evidenceIds: coverageIds,
    });
  if ("clarification" in report && report.clarification)
    blocks.push({ type: "clarification", source: "report" });
  if (assistance?.followUp)
    blocks.push({ type: "followUp", topic: assistance.followUp });
  return blocks;
}
