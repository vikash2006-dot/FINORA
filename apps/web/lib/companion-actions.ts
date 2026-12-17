"use server";

import { api } from "./api";
import { browserReply } from "./companion-reply";

type Metric = {
  label: string;
  value: string;
  unit?: "percent" | "percentage_points" | "months" | "score" | "count";
};
export type FinancialEvidence = {
  id: string;
  tool?: string;
  metric: string;
  value: string;
  unit: string;
  period?: { from: string; to: string };
  baselinePeriod?: { from: string; to: string };
  filters: { entity?: string; period?: string };
  calculation: string;
  retrievedAt: string;
  availability: "recorded" | "limited";
  source: string;
};

export type FinancialReply = {
  evidence?: FinancialEvidence[];
  comparisonPeriod?: { from: string; to: string };
  seriesLabel?: string;
  clarification?: { message: string; choices: string[] };
  title: string;
  period?: { from: string; to: string };
  metrics: Metric[];
  rows?: { approvedUnposted: number; posted: number };
  dataAvailability?: "recorded" | "limited";
  imports?: { state: string; count: number }[];
  source: string;
  limitation: string;
  conversationId?: string;
  turnId?: string;
  parentTurnId?: string;
  chart?: "line" | "bar" | "comparison" | null;
  presentation?: {
    evidenceIds: string[];
    engine: "deterministic";
    mode?: "ollama" | "deterministic";
    focusEvidenceId?: string;
    followUp?: "expenses" | "savings" | "netWorth";
  };
};
export type SavedConversation = {
  id: string;
  title: string;
  updatedAt: string;
};

export async function listCompanionHistory() {
  return api<SavedConversation[]>("/companion/conversations");
}

export async function openCompanionHistory(id: string, offset = 0) {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("Invalid conversation");
  const saved = await api<{
    nextOffset: number | null;
    turns: {
      id: string;
      intent: string;
      parentTurnId?: string;
      createdAt: string;
      period: string;
      result: FinancialReply;
    }[];
  }>(`/companion/conversations/${id}?offset=${offset}&limit=20`);
  return {
    ...saved,
    turns: saved.turns.map((turn) => ({
      ...turn,
      result: browserReply(turn.result),
    })),
  };
}

export async function createCompanionHistory() {
  return api<SavedConversation>("/companion/conversations", "POST");
}

export async function renameCompanionHistory(id: string, title: string) {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("Invalid conversation");
  return api<{ id: string; title: string }>(
    "/companion/conversations/" + id,
    "PATCH",
    { title },
  );
}

export async function deleteCompanionHistory(id: string) {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("Invalid conversation");
  await api("/companion/conversations/" + id, "DELETE");
}
