// Maps a financial reply to the card the workspace renders. Shared with the
// end-to-end evaluation so the rendering contract is checked against it.
type Reply = {
  evidence?: { tool?: string }[];
  rows?: unknown;
  chart?: string | null;
};

export type CardKind =
  | "summary"
  | "netWorth"
  | "accounts"
  | "breakdown"
  | "merchants"
  | "comparison"
  | "change"
  | "liabilities"
  | "utilization"
  | "savings"
  | "quality"
  | "history"
  | "budget"
  | "budgetCategories"
  | "goals"
  | "metrics";

const kinds: Record<string, CardKind> = {
  summary: "summary",
  netWorth: "netWorth",
  accounts: "accounts",
  accountEntity: "accounts",
  categories: "breakdown",
  spendingEntity: "breakdown",
  merchants: "merchants",
  comparison: "comparison",
  spendingChange: "change",
  liabilities: "liabilities",
  creditUtilization: "utilization",
  savings: "savings",
  quality: "quality",
  netWorthHistory: "history",
  accountHistory: "history",
  savingsHistory: "history",
  budgetStatus: "budget",
  budgetCategories: "budgetCategories",
  goalProgress: "goals",
  goalFunding: "goals",
  goalPlan: "goals",
  emergencyFund: "goals",
};

export function cardKind(reply: Reply): CardKind {
  const tool = reply.evidence?.find((item) => item.tool)?.tool;
  if (tool && kinds[tool]) return kinds[tool];
  if (reply.rows) return "quality";
  if (reply.chart === "comparison") return "comparison";
  if (reply.chart === "line") return "history";
  return "metrics";
}
