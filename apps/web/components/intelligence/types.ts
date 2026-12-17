// Response shapes of the Phase 7 API (apps/api/src/intelligence). Money is a
// decimal string in rupees; it is formatted, never computed with, here.
export type Metric = { label: string; value: string; unit?: "percent" | "percentage_points" | "months" | "score" | "count" };
export type PulseStatus = "complete" | "provisional" | "insufficient";
export type PulseComponent = {
  component: "savings" | "debt" | "emergency" | "spending" | "goals";
  label: string;
  weight: number;
  status: "available" | "provisional" | "unavailable";
  score: string | null;
  contribution?: string | null;
  metrics: Metric[];
  method: string;
  limitations: string;
  actions?: { label: string; href: string }[];
};
export type PulseView = {
  methodology: string;
  period: { from: string; to: string; months?: number };
  status: PulseStatus;
  score: string | null;
  displayScore: string | null;
  band: string | null;
  coverage: number;
  missing: { component: string; label: string; reason: string }[];
  components: PulseComponent[];
  notice: string;
  revision: string;
  latestSaved: { id: string; createdAt: string; status: PulseStatus; score: string | null; current: boolean } | null;
};
export type PulseSnapshot = Omit<PulseView, "notice" | "revision" | "latestSaved" | "band" | "missing"> & {
  id: string;
  outdated: boolean;
  createdAt: string;
};
export type Methodology = {
  version: string;
  notice: string;
  components: { component: string; label: string; weight: number; method: string }[];
  coverage: string;
  bands: { range: string; label: string }[];
};
export type PulseSimulation = {
  hypothetical: true;
  assumptions: string[];
  current: { status: PulseStatus; score: string | null; displayScore: string | null; coverage: number };
  scenario: { status: PulseStatus; score: string | null; displayScore: string | null; coverage: number };
  difference: string | null;
  components: { component: string; label: string; status: string; current: string | null; scenario: string | null; changed: boolean }[];
  note: string;
};
export type PulseComparison = {
  from: { id: string; createdAt: string; score: string | null; status: PulseStatus };
  to: { id: string; createdAt: string; score: string | null; status: PulseStatus };
  comparable: boolean;
  reasons: string[];
  change: string | null;
  components: { component: string; label: string; from: string | null; to: string | null; change: string | null }[];
};
export type Preferences = {
  revision: number;
  pulseHistory: boolean;
  pulseInCompanion: boolean;
  noDebtConfirmedAt: string | null;
  insightKinds: string[];
  insightMinAmount: string;
  insightMinPercent: number;
  insightRetentionDays: number;
  reportHistory: boolean;
  reportRetentionDays: number;
  aiExplanations: boolean;
  weeklyReports: boolean;
  monthlyReports: boolean;
  nextWeeklyAt: string | null;
  nextMonthlyAt: string | null;
};

export type Recurring = {
  id: string;
  displayName: string;
  classification: string;
  group: "subscription" | "bill" | "repayment" | "transfer";
  flow: string;
  source: "detected" | "manual";
  status: "detected" | "needs_review" | "confirmed" | "dismissed" | "paused" | "cancelled" | "archived";
  interval: string;
  intervalDays: number | null;
  amount: string;
  amountKind: "fixed" | "variable";
  monthlyEquivalent: string;
  annualEquivalent: string;
  categoryId: string | null;
  lastObserved: string | null;
  nextEstimate: string | null;
  nextEstimateLabel: string;
  overdue: boolean;
  occurrenceCount: number;
  confidence: number | null;
  confidenceLabel: string | null;
  reasons: string[];
  priceChange: { previous: string; latest: string; difference: string; percent: string; annualImpact: string; direction: "increase" | "decrease" } | null;
  paymentAfterCancellation: boolean;
  revision: number;
  updatedAt: string;
};
export type RecurringDetail = Recurring & {
  occurrences: { transactionId: string; date: string; amount: string; source: string }[];
  events: { kind: string; revision: number; at: string }[];
  notice: string;
};
type Totals = { count: number; monthly: string; annual: string };
export type RecurringList = {
  asOf: string;
  methodology: string;
  summary: { subscriptions: Totals; bills: Totals; repayments: Totals; transfers: Totals; candidates: number; priceChanges: number; note: string };
  renewals: { id: string; displayName: string; date: string; amount: string; amountKind: string; label: string }[];
  items: Recurring[];
};
export type RecurringSimulation = {
  hypothetical: true;
  items: { id: string; displayName: string; monthly: string; annual: string; amountKind: string }[];
  excluded: { id: string; reason: string }[];
  monthlyReduction: string;
  annualReduction: string;
  variable: boolean;
  note: string;
};

export type Insight = {
  id: string;
  kind: string;
  rule: string;
  priority: "informational" | "positive" | "attention" | "important";
  title: string;
  body: string;
  evidence: { method: string; source: string; metrics: Metric[]; references?: { id: string; type: string }[] };
  action: { href: string; label: string } | null;
  period: { from: string; to: string };
  state: "unread" | "read" | "dismissed" | "superseded" | "expired" | "resolved";
  createdAt: string;
};
export type InsightList = { items: Insight[]; counts: Record<string, number>; notice: string };

export type ReportSummary = {
  id: string;
  kind: "weekly" | "monthly" | "month_to_date" | "custom";
  period: { from: string; to: string };
  partial: boolean;
  status: string;
  source: "manual" | "scheduled";
  createdAt: string;
  expiresAt: string | null;
  outdated?: boolean;
};
export type ReportList = {
  items: ReportSummary[];
  schedule: { weekly: boolean; monthly: boolean; nextWeeklyAt: string | null; nextMonthlyAt: string | null };
  retentionDays: number;
};
type Change = { previous: string; difference: string; percent: string | null; available: boolean };
export type ReportDetail = ReportSummary & {
  schemaVersion: number;
  sections: {
    period: { label: string; partial: boolean; previous: { label: string } };
    summary: {
      income: string;
      expenses: string;
      savings: string;
      savingsRate: string | null;
      comparison: { label: string; note: string; income: Change; expenses: Change; savings: Change; savingsRatePoints: string | null } | null;
    };
    highlights: string[];
    spending: {
      categories: { name: string; amount: string; share: string; previous: string; difference: string; percent: string | null }[];
      merchants: { merchant: string; amount: string; share: string }[];
    };
    budget: { plan: string; limit: string; spent: string; remaining: string; utilization: string | null; overspent: string; overCategories: { name: string; spent: string; limit: string }[] } | null;
    goals: { reserved: string; released: string; net: string; goals: { name: string; progress: string | null }[] };
    recurring: { subscriptions: Totals; bills: Totals; candidates: number; priceIncreases: { name: string; previous: string; latest: string }[] };
    pulse: { score?: string | null; status?: string; band?: string | null; coverage?: number; hidden?: boolean; note: string } | null;
    insights: { title: string; priority: string }[];
    dataQuality: { note: string; partial: boolean; importsInReview: number; pendingImportRows: number; failedImports: number; previousPeriodAvailable: boolean };
  };
  methodology: { notes: string[] };
  coverage?: unknown;
  explanation?: string | null;
};
