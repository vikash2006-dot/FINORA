import type { FinancialReply } from "./companion-actions";

type Period = { from: string; to: string };

const period = (value: unknown): Period | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const { from, to } = value as Record<string, unknown>;
  return typeof from === "string" && typeof to === "string"
    ? { from, to }
    : undefined;
};

/**
 * Reduces a financial reply to the fields the browser renders.
 *
 * Evidence records carry the request and capability (grant) identifiers that
 * bind them inside the API. The browser does not need them, so they are
 * removed, and every evidence identifier is replaced by a positional one that
 * still links blocks, focus and evidence together.
 */
export function browserReply(reply: FinancialReply): FinancialReply {
  const ids = new Map<string, string>();
  const local = (id: unknown) => {
    if (typeof id !== "string") return undefined;
    if (!ids.has(id)) ids.set(id, `e${ids.size + 1}`);
    return ids.get(id);
  };
  const evidence = reply.evidence?.map((item) => {
    const scope = item.filters?.entity;
    return {
      id: local(item.id)!,
      tool: item.tool,
      metric: item.metric,
      value: item.value,
      unit: item.unit,
      ...(period(item.period) ? { period: period(item.period) } : {}),
      ...(period(item.baselinePeriod)
        ? { baselinePeriod: period(item.baselinePeriod) }
        : {}),
      filters: typeof scope === "string" ? { entity: scope } : {},
      calculation: item.calculation,
      retrievedAt: item.retrievedAt,
      availability: item.availability,
      source: item.source,
    };
  });
  const presentation = reply.presentation
    ? {
        engine: reply.presentation.engine,
        mode: reply.presentation.mode,
        evidenceIds: reply.presentation.evidenceIds.map((id) => local(id)!),
        ...(reply.presentation.focusEvidenceId
          ? { focusEvidenceId: local(reply.presentation.focusEvidenceId) }
          : {}),
        ...(reply.presentation.followUp
          ? { followUp: reply.presentation.followUp }
          : {}),
      }
    : undefined;
  return {
    title: reply.title,
    metrics: reply.metrics,
    source: reply.source,
    limitation: reply.limitation,
    ...(reply.chart !== undefined ? { chart: reply.chart } : {}),
    ...(period(reply.period) ? { period: period(reply.period) } : {}),
    ...(period(reply.comparisonPeriod)
      ? { comparisonPeriod: period(reply.comparisonPeriod) }
      : {}),
    ...(reply.seriesLabel ? { seriesLabel: reply.seriesLabel } : {}),
    ...(reply.clarification ? { clarification: reply.clarification } : {}),
    ...(reply.rows ? { rows: reply.rows } : {}),
    ...(reply.imports ? { imports: reply.imports } : {}),
    ...(reply.dataAvailability
      ? { dataAvailability: reply.dataAvailability }
      : {}),
    ...(reply.conversationId ? { conversationId: reply.conversationId } : {}),
    ...(reply.turnId ? { turnId: reply.turnId } : {}),
    ...(reply.parentTurnId ? { parentTurnId: reply.parentTurnId } : {}),
    ...(evidence ? { evidence } : {}),
    ...(presentation ? { presentation } : {}),
  };
}
