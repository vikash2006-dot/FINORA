"use client";

import { PrivateValue } from "@/components/workspace/privacy";
import { inr } from "@/lib/finance";

export type Rollover = "none" | "positive" | "signed";
export type BudgetCategory = {
  categoryId: string;
  name: string;
  archived: boolean;
  base: string;
  carryover: string;
  effective: string;
  available: string;
  deficit: string;
  spent: string;
  remaining: string;
  utilization: string | null;
  overspent: string;
  rollover: Rollover;
  thresholds: number[];
  status: "within" | "approaching" | "over";
  carriedFrom: { month: string; remaining: string; policy: Rollover } | null;
};
export type BudgetPeriod = {
  plan: { id: string; name: string; status: string; recurrence: string; revision: number };
  month: string;
  period: { start: string; end: string; endInclusive: string };
  state: "future" | "current" | "complete";
  configuration: { revision: number; effectiveMonth: string; savedAt: string; edited: boolean; original: { revision: number; overall: string } };
  overall: { limit: string; spent: string; remaining: string; utilization: string | null; overspent: string; thresholds: number[] };
  allocation: { categoryLimits: string; unallocated: string; overallocated: string; allowOverallocation: boolean };
  categories: BudgetCategory[];
  unbudgeted: { categoryId: string | null; name: string; spent: string }[];
  pace: {
    state: string;
    days: number;
    elapsed: number;
    remainingDays: number;
    expectedToDate: string;
    paceRatio: string | null;
    projected: string | null;
    projectedOverspend: string | null;
    projectionNote: string | null;
    dailyAllowance: string | null;
    allowanceNote: string;
  };
  alerts?: BudgetAlert[];
};
export type BudgetAlert = {
  id: string;
  planId: string;
  planName: string;
  month: string;
  scope: string;
  kind: "threshold" | "over" | "projected";
  threshold: number | null;
  createdAt: string;
  read: boolean;
  dismissed: boolean;
  message: string;
};
export type BudgetPlan = {
  id: string;
  name: string;
  recurrence: "monthly" | "once";
  status: "active" | "paused" | "archived";
  revision: number;
  startMonth: string;
  endMonth: string | null;
  coversCurrentMonth?: boolean;
  revisions: {
    revision: number;
    effectiveMonth: string;
    createdAt: string;
    overall: string;
    allowOverallocation: boolean;
    overallThresholds: number[];
    categories: { categoryId: string; limit: string; rollover: Rollover; thresholds: number[] }[];
  }[];
};
export type GoalView = {
  id: string;
  name: string;
  category: string;
  priority: "high" | "medium" | "low";
  status: "active" | "paused" | "completed" | "archived" | "cancelled";
  revision: number;
  target: string;
  targetDate: string | null;
  allocated: string;
  remaining: string;
  progress: string | null;
  reached: boolean;
  monthlyContribution: string | null;
  milestones: { threshold: number; achievedAt: string }[];
  accounts: { accountId: string; name: string | null; allocated: string }[];
  fundingShortfall: boolean;
  plan: {
    contributionsNeeded: number | null;
    estimatedCompletion: string | null;
    estimateNote: string;
    contributionOpportunities: number | null;
    requiredMonthly: string | null;
    additionalMonthlyNeeded: string;
    targetDateStatus: "no_target_date" | "reached" | "no_contribution_opportunities" | "on_track" | "needs_more";
  };
  emergency?: {
    essentialMonthly: string;
    coverageMonths: number;
    source: string;
    coverage: string | null;
    backedCoverage: string | null;
    fullyBacked: boolean;
  };
};
export type Funding = {
  asOf: string;
  accounts: { id: string; name: string; kind: string; balance: string; allocated: string; unallocated: string; shortfall: string }[];
  totals: { balance: string; allocated: string; unallocated: string; shortfall: string };
  note: string;
};

export const moneyPattern = /^\d{1,14}(\.\d{1,2})?$/;
export function paise(value: string) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -amount : amount;
}
export function rupees(value: bigint) {
  const sign = value < 0n ? "-" : "";
  const magnitude = value < 0n ? -value : value;
  return `${sign}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, "0")}`;
}
export const key = () => crypto.randomUUID();
export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month.slice(0, 7) + "-01T00:00:00Z"));

export function Money({ value }: { value: string }) {
  return <PrivateValue>{inr(value)}</PrivateValue>;
}

/** Accessible progress meter; values above 100% are shown capped with the true figure in text. */
export function Meter({
  value,
  label,
  tone,
}: {
  value: string | null;
  label: string;
  tone?: "within" | "approaching" | "over";
}) {
  const number = value === null ? 0 : Math.max(0, Math.min(100, Number(value)));
  return (
    <div
      className="plan-meter"
      data-tone={tone ?? "within"}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={number}
      aria-valuetext={value === null ? "Not available" : `${value}%`}
    >
      <span style={{ inlineSize: `${number}%` }} />
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" | "error" | "ok" }) {
  return (
    <p className="plan-notice" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}
