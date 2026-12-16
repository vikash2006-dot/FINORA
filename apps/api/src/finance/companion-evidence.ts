import {
  companionToolContracts,
  type CompanionQuery,
  type CompanionReport,
} from "./companion-tools";

export function financialEvidence(
  binding: {
    requestId: string;
    capabilityId: string;
    owner: string;
    retrievedAt: string;
    evidenceIds: string[];
  },
  query: CompanionQuery,
  report: CompanionReport,
) {
  const period = "period" in report ? report.period : undefined;
  const comparisonPeriod =
    "comparisonPeriod" in report ? report.comparisonPeriod : undefined;
  if ("rows" in report && report.rows) {
    const counts = [
      {
        metric: "Approved unposted rows",
        value: report.rows.approvedUnposted,
        unit: "rows",
      },
      { metric: "Posted rows", value: report.rows.posted, unit: "rows" },
      ...report.imports.map(({ state, count }) => ({
        metric: `Statement imports in state ${state}`,
        value: count,
        unit: "imports",
      })),
    ];
    return {
      owner: binding.owner,
      records: counts.map(({ metric, value, unit }, index) => ({
        id: `${binding.capabilityId}:coverage:${index}`,
        requestId: binding.requestId,
        capabilityId: binding.capabilityId,
        tool: query.intent,
        metric,
        value: String(value),
        unit,
        filters: {},
        calculation: companionToolContracts[query.intent].purpose,
        retrievedAt: binding.retrievedAt,
        availability: "recorded" as const,
        source: report.source,
      })),
    };
  }
  const records = report.metrics.map((metric, index) => ({
    id: binding.evidenceIds[index],
    requestId: binding.requestId,
    capabilityId: binding.capabilityId,
    tool: query.intent,
    metric: metric.label,
    value: metric.value,
    unit: metric.unit ?? "INR",
    period:
      query.intent === "comparison" && index === 1 ? comparisonPeriod : period,
    baselinePeriod:
      query.intent === "spendingChange" ||
      (query.intent === "comparison" && index > 1)
        ? comparisonPeriod
        : undefined,
    filters: {
      period: query.period,
      ...(query.entity ? { entity: query.entity } : {}),
    },
    calculation: companionToolContracts[query.intent].purpose,
    retrievedAt: binding.retrievedAt,
    availability:
      "dataAvailability" in report ? report.dataAvailability : "recorded",
    source: report.source,
  }));
  return { owner: binding.owner, records };
}

/**
 * Removes request and capability (grant) bindings from a stored or returned
 * Companion result before it leaves the API boundary in an export or a saved
 * conversation. Evidence identifiers are replaced by positional identifiers
 * that still link presentation blocks to their evidence.
 */
export function publicResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const source = result as Record<string, unknown>;
  const ids = new Map<string, string>();
  const local = (id: unknown) => {
    if (typeof id !== "string") return id;
    if (!ids.has(id)) ids.set(id, `e${ids.size + 1}`);
    return ids.get(id);
  };
  const evidence = Array.isArray(source.evidence)
    ? source.evidence.map((item: Record<string, unknown>) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { requestId, capabilityId, id, ...rest } = item;
        return { id: local(id), ...rest };
      })
    : undefined;
  const presentation =
    source.presentation && typeof source.presentation === "object"
      ? (() => {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { requestId, renderedBy, ...rest } =
            source.presentation as Record<string, unknown>;
          const blocks = Array.isArray(rest.blocks)
            ? rest.blocks.map((block: Record<string, unknown>) => ({
                ...block,
                ...(block.evidenceId !== undefined
                  ? { evidenceId: local(block.evidenceId) }
                  : {}),
                ...(Array.isArray(block.evidenceIds)
                  ? { evidenceIds: block.evidenceIds.map(local) }
                  : {}),
              }))
            : rest.blocks;
          return {
            ...rest,
            ...(Array.isArray(rest.evidenceIds)
              ? { evidenceIds: rest.evidenceIds.map(local) }
              : {}),
            ...(rest.focusEvidenceId !== undefined
              ? { focusEvidenceId: local(rest.focusEvidenceId) }
              : {}),
            ...(blocks !== undefined ? { blocks } : {}),
          };
        })()
      : undefined;
  return {
    ...source,
    ...(evidence ? { evidence } : {}),
    ...(presentation ? { presentation } : {}),
  };
}
