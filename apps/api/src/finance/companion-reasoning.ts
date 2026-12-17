// Deterministic reasoning layer around the local model. The model may suggest
// a read tool; this layer classifies the question's financial domain and
// accepts the suggestion only when the tool belongs to that domain, recording
// the raw and corrected selections separately. Workflows are fixed allowlists
// of read or simulation tools (at most 8 per request); nothing here writes.
import { z } from "zod";
import type { CompanionQuery } from "./companion-tools";

import { classifyDomain, unsupportedReason, type Domain, type Language } from "./companion-domain";
export { classifyDomain, correctSelection, isCompatible, languageOf, overlapClarification, periodOf, unsupportedReason, domains } from "./companion-domain";
export type { Domain, Language, Selection } from "./companion-domain";
type Tool = CompanionQuery["intent"];
export const MAX_WORKFLOW_TOOLS = 8;

/** Specialized analysts as fixed, bounded workflows of read or simulation tools. */
export const workflows = {
  spending: { analyst: "Spending analyst", tools: ["expenses", "categories", "merchants", "spendingChange", "anomalies"] },
  budget: { analyst: "Budget analyst", tools: ["budgetStatus", "budgetCategories", "categories"] },
  savings: { analyst: "Savings analyst", tools: ["savings", "savingsChange", "savingsHistory", "cashFlow"] },
  goal: { analyst: "Goal analyst", tools: ["goalProgress", "goalPlan", "goalFunding", "emergencyFund"] },
  debt: { analyst: "Debt analyst", tools: ["liabilities", "interestPaid", "creditUtilization", "netWorth"] },
  wellness: { analyst: "Wellness analyst", tools: ["wellness", "wellnessComponents", "wellnessHistory", "savingsChange"] },
  subscription: { analyst: "Subscription analyst", tools: ["recurringSummary", "recurringDetails", "renewals", "recurringChanges", "recurringReduction"] },
  insight: { analyst: "Insight analyst", tools: ["insights", "anomalies", "trends", "savingsChange"] },
  report: { analyst: "Report generator", tools: ["report", "reportComparison", "categories", "merchants", "recurringSummary", "wellness", "insights", "goalProgress"] },
} as const satisfies Record<Domain, { analyst: string; tools: readonly Tool[] }>;
export type WorkflowName = keyof typeof workflows;

export const companionWorkflow = z
  .strictObject({
    workflow: z.enum(Object.keys(workflows) as [WorkflowName, ...WorkflowName[]]).optional(),
    question: z.string().trim().min(5).max(220).regex(/^[\p{L}\p{M}\p{N}\s?.,'’₹%-]+$/u).optional(),
    period: z.enum(["current", "previous", "three", "six", "year"]).default("current"),
  })
  .refine((value) => Boolean(value.workflow) !== Boolean(value.question), { message: "Give either a workflow or a question." });

export function planWorkflow(input: z.infer<typeof companionWorkflow>) {
  if (input.question) {
    const unsupported = unsupportedReason(input.question);
    if (unsupported) return { error: unsupported } as const;
    const { primary, language } = classifyDomain(input.question);
    if (!primary) return { error: "Ask about spending, budgets, savings, goals, debt, your health score, subscriptions, insights or reports." } as const;
    return { name: primary, language, classified: true, ...workflows[primary] } as const;
  }
  return { name: input.workflow!, language: "en" as Language, classified: false, ...workflows[input.workflow!] } as const;
}
