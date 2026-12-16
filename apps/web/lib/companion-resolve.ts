// The Companion's question resolution, shared by the browser workspace and
// the end-to-end evaluation (scripts/evaluate-companion-e2e.mjs) so both
// exercise the same code.
import {
  companionDateRange,
  compareExpenseContext,
  educationTopic,
  explainExpenseComparison,
  financialQuestion,
  type FinancialContext,
  type Topic,
} from "./companion-education.ts";

export type ResolutionState = {
  lastTopic?: Topic;
  context?: FinancialContext;
  earlier?: FinancialContext;
};

export function resolveQuestion(
  text: string,
  state: ResolutionState,
  options: { now: Date; timezone: string; localReasoning?: boolean },
) {
  const topic = educationTopic(text, state.lastTopic);
  const selection = topic
    ? undefined
    : (explainExpenseComparison(text, state.context) ??
      compareExpenseContext(text, state.context, state.earlier) ??
      financialQuestion(text, state.context, options));
  const canInterpret = Boolean(
    !topic &&
    options.localReasoning &&
    text.length <= 220 &&
    companionDateRange(text.toLowerCase(), options.now, options.timezone) ===
      undefined,
  );
  return { topic, selection, canInterpret };
}

/** The context the next question builds on after a financial reply. */
export function nextContext(
  resolved: { intent: string; period: string; entity?: string } | undefined,
  reply: {
    period?: { from: string; to: string };
    comparisonPeriod?: { from: string; to: string };
  },
): FinancialContext | undefined {
  return resolved
    ? {
        ...resolved,
        ...reply.period,
        compareFrom: reply.comparisonPeriod?.from,
        compareTo: reply.comparisonPeriod?.to,
      }
    : undefined;
}
