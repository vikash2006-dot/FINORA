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
import { correctSelection, overlapClarification, periodOf, proposalRequest, unsupportedReason } from "./companion-domain.ts";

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
  // Credit scoring and instructions to act are declined before anything else.
  // A what-if that could count one payment twice is answered with a question.
  // A plainly worded change becomes a proposal card the person must confirm.
  const proposal = proposalRequest(text);
  if (proposal) return { topic: undefined, selection: undefined, canInterpret: false, declined: undefined, proposal };
  const declined = unsupportedReason(text) ?? overlapClarification(text) ?? undefined;
  if (declined)
    return { topic: undefined, selection: undefined, canInterpret: false, declined, proposal: undefined };
  const topic = educationTopic(text, state.lastTopic);
  let selection = topic
    ? undefined
    : (explainExpenseComparison(text, state.context) ??
      compareExpenseContext(text, state.context, state.earlier) ??
      financialQuestion(text, state.context, options));
  // The same domain compatibility rules the API applies to the local model:
  // a pattern match from another domain is replaced by the question's own tool.
  if (selection && !topic) {
    const checked = correctSelection(text, selection.intent, state.context?.intent);
    if (checked.status === "corrected" && checked.corrected) {
      const { entity: _entity, ...rest } = selection as typeof selection & { entity?: string };
      void _entity;
      selection = { ...rest, intent: checked.corrected };
    }
  }
  const interpretable = Boolean(
    !topic &&
    options.localReasoning &&
    text.length <= 220 &&
    companionDateRange(text.toLowerCase(), options.now, options.timezone) ===
      undefined,
  );
  // Without the local model, a question whose domain is clear still gets that
  // domain's deterministic tool rather than no answer.
  if (!selection && !topic && !interpretable) {
    const checked = correctSelection(text, null, state.context?.intent);
    if (checked.corrected) selection = { intent: checked.corrected, period: periodOf(text) } as NonNullable<typeof selection>;
  }
  const canInterpret = interpretable && !selection;
  return { topic, selection, canInterpret, declined: undefined as string | undefined, proposal: undefined };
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
