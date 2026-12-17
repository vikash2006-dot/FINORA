import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { addMonths } from "../finance/planning";
import { IntelligenceStore, money, monthWindow } from "./common";
import { InsightService } from "./insights";
import { fixed, savingsDecomposition } from "./math";
import { PulseService } from "./pulse";
import { RecurringService } from "./recurring";
import { ReportService, resolvePeriod } from "./reports";

type Tx = Prisma.TransactionClient;
type Metric = { label: string; value: string; unit?: "percent" | "percentage_points" | "months" | "score" | "count" };
export type IntelSource = "FINORA Pulse" | "FINORA recurring payments" | "FINORA insights" | "FINORA reports" | "FINORA posted ledger";

/** Phase 7 Companion tools: read-only or simulation-only, never writes. */
export const intelligenceToolContracts = {
  wellness: { purpose: "FINORA Pulse status, score and coverage (an informational indicator, not a credit score)", maxMetrics: 3 },
  wellnessComponents: { purpose: "Each FINORA Pulse component score and its weight", maxMetrics: 10 },
  wellnessHistory: { purpose: "Saved FINORA Pulse snapshots over time", maxMetrics: 12 },
  recurringSummary: { purpose: "Confirmed subscriptions and recurring bills as monthly and annual equivalents", maxMetrics: 8 },
  recurringDetails: { purpose: "Each confirmed recurring payment with its monthly equivalent", maxMetrics: 20 },
  renewals: { purpose: "Estimated recurring payments due in the next 30 days", maxMetrics: 12 },
  recurringChanges: { purpose: "Observed price changes of confirmed recurring payments", maxMetrics: 12 },
  recurringReduction: { purpose: "Hypothetical saving from stopping all confirmed subscriptions (simulation only)", maxMetrics: 3 },
  insights: { purpose: "Active FINORA insights with their main figure", maxMetrics: 10 },
  anomalies: { purpose: "Payments in the last 30 days well above their category's usual amount", maxMetrics: 5 },
  trends: { purpose: "Monthly recorded income and net expenses for the last six completed months", maxMetrics: 12 },
  report: { purpose: "Last completed month: income, net expenses, savings, savings rate and budget use", maxMetrics: 6 },
  reportComparison: { purpose: "Last completed month compared with the month before", maxMetrics: 8 },
  savingsChange: { purpose: "Change in recorded savings split into income and expense changes", maxMetrics: 4 },
} as const;
export type IntelligenceTool = keyof typeof intelligenceToolContracts;
export const intelligenceTools = Object.keys(intelligenceToolContracts) as IntelligenceTool[];
export const isIntelligenceTool = (tool: string): tool is IntelligenceTool => tool in intelligenceToolContracts;

const two = (value: string | number | bigint) => (typeof value === "bigint" ? money(value) : Number(value).toFixed(2));
const metric = (label: string, value: string, unit?: Metric["unit"]): Metric => ({ label: label.slice(0, 180), value, ...(unit ? { unit } : {}) });

@Injectable()
export class IntelligenceCompanionTools {
  constructor(
    private readonly store: IntelligenceStore,
    private readonly pulse: PulseService,
    private readonly recurring: RecurringService,
    private readonly insights: InsightService,
    private readonly reports: ReportService,
  ) {}

  async read(tx: Tx, owner: string, tool: IntelligenceTool) {
    const today = await this.store.today(tx, owner);
    const window = monthWindow(today);
    let metrics: Metric[] = [];
    let title = "";
    let source: IntelSource = "FINORA posted ledger";
    let chart: "bar" | "line" | null = null;
    let period = { from: today, to: today };
    let limitation = "";
    let availability: "recorded" | "limited" = "recorded";

    if (tool === "wellness" || tool === "wellnessComponents" || tool === "wellnessHistory") {
      source = "FINORA Pulse";
      title = "FINORA Pulse";
      const preferences = await this.store.preferences(tx, owner);
      if (!preferences.pulseInCompanion) {
        limitation = "You excluded FINORA Pulse from the Companion in Pulse settings.";
        availability = "limited";
      } else if (tool === "wellnessHistory") {
        chart = "line";
        const history = (await this.pulse.history(tx, owner)).filter((item) => item.score).slice(0, 12).reverse();
        metrics = history.map((item) => metric(`Pulse ${item.createdAt.slice(0, 10)}${item.status === "provisional" ? " (provisional)" : ""}`, two(item.score!), "score"));
        if (history.length) period = { from: history[0].createdAt.slice(0, 10), to: history.at(-1)!.createdAt.slice(0, 10) };
        limitation = history.length ? "Saved snapshots only. Scores from different coverage levels are not directly comparable." : "No saved Pulse snapshots. Save one from the Health Score page.";
      } else {
        const inputs = await this.pulse.inputs(tx, owner);
        const view = this.pulse.view(inputs, this.pulse.score(inputs));
        period = { from: view.period.from, to: view.period.to };
        if (tool === "wellness") {
          metrics = [
            ...(view.score ? [metric(`FINORA Pulse (${view.status}, out of 100)`, two(view.score), "score")] : []),
            metric("Weight of available components", two(view.coverage), "percent"),
          ];
          limitation =
            (view.status === "insufficient" ? `Not enough information for a composite score: missing ${view.missing.map((m) => m.label.toLowerCase()).join(", ")}. ` : view.band ? `Band: ${view.band}. ` : "") +
            (view.status === "provisional" ? `Provisional; missing ${view.missing.map((m) => m.label.toLowerCase()).join(", ")}. ` : "") +
            "An informational planning indicator from your own records, not a credit score.";
        } else {
          chart = "bar";
          metrics = view.components.flatMap((item) => (item.score ? [metric(`${item.label} (weight ${item.weight})`, two(item.score), "score")] : []));
          const missing = view.components.filter((item) => !item.score).map((item) => item.label.toLowerCase());
          limitation = (missing.length ? `Unavailable: ${missing.join(", ")}. ` : "") + "Scores use versioned rules (pulse-v1); weights are product heuristics.";
        }
      }
    } else if (tool.startsWith("recurring") || tool === "renewals") {
      source = "FINORA recurring payments";
      title = "Recurring payments";
      const list = await this.recurring.list(tx, owner);
      const confirmed = list.items.filter((item) => item.status === "confirmed");
      if (tool === "recurringSummary") {
        metrics = [
          metric("Subscriptions · monthly equivalent", list.summary.subscriptions.monthly),
          metric("Subscriptions · annual equivalent", list.summary.subscriptions.annual),
          metric("Recurring bills · monthly equivalent", list.summary.bills.monthly),
          metric("Recurring bills · annual equivalent", list.summary.bills.annual),
          metric("Loan repayments · monthly equivalent", list.summary.repayments.monthly),
        ];
        limitation = `${list.summary.subscriptions.count} confirmed subscriptions and ${list.summary.bills.count} bills. ${list.summary.candidates ? `${list.summary.candidates} detected payments await your review and are not counted. ` : ""}Transfers are never counted as subscription spending.`;
      } else if (tool === "recurringDetails") {
        chart = "bar";
        metrics = confirmed.slice(0, 20).map((item) => metric(`${item.displayName} · ${item.interval} · monthly equivalent`, item.monthlyEquivalent));
        limitation = confirmed.length ? "Confirmed recurring payments only, normalized to a monthly equivalent." : "No confirmed recurring payments yet. Review detected payments in Insights.";
      } else if (tool === "renewals") {
        metrics = list.renewals.slice(0, 12).map((item) => metric(`${item.displayName} · around ${item.date}`, item.amount));
        period = { from: today, to: list.renewals.at(-1)?.date ?? today };
        limitation = "Dates are estimated from past payment intervals unless you entered them; they are not confirmed billing dates.";
      } else if (tool === "recurringChanges") {
        const changed = confirmed.filter((item) => item.priceChange && item.priceChange.direction !== "none");
        metrics = changed.slice(0, 4).flatMap((item) => [
          metric(`${item.displayName} · previous`, item.priceChange!.previous),
          metric(`${item.displayName} · latest`, item.priceChange!.latest),
          metric(`${item.displayName} · annual impact`, item.priceChange!.annualImpact),
        ]);
        limitation = changed.length ? "Observed between recorded payments; FINORA does not know the provider's reason." : "No price changes observed in confirmed recurring payments.";
      } else {
        const subscriptions = confirmed.filter((item) => item.group === "subscription");
        if (subscriptions.length) {
          const result = await this.recurring.simulate(tx, owner, { ids: subscriptions.slice(0, 50).map((item) => item.id) });
          metrics = [metric("Hypothetical monthly saving", result.monthlyReduction), metric("Hypothetical annual saving", result.annualReduction), metric("Subscriptions included", two(result.items.length), "count")];
          limitation = "Simulation only: nothing is cancelled. Actual savings depend on cancelling with each provider and any notice periods.";
        } else limitation = "No confirmed subscriptions to simulate.";
      }
    } else if (tool === "insights" || tool === "anomalies") {
      source = "FINORA insights";
      title = tool === "insights" ? "Insights" : "Unusual payments";
      if (tool === "insights") {
        const list = await this.insights.list(tx, owner, { state: "active" });
        metrics = list.items.flatMap((item) => {
          const first = (item.evidence as { metrics?: Metric[] }).metrics?.find((m) => /^-?\d+\.\d{2}$/.test(m.value));
          return first ? [metric(`${item.priority === "important" ? "Important · " : item.priority === "attention" ? "Attention · " : ""}${item.title} · ${first.label}`, first.value, first.unit)] : [];
        }).slice(0, 10);
        limitation = list.items.length ? "Deterministic observations from your records; no fraud, behaviour or cause is inferred." : "No active insights. Generate insights from the Insights page.";
      } else {
        const { candidates } = await this.insights.candidates(tx, owner);
        const unusual = candidates.filter((item) => item.rule === "spending.unusual_amount").slice(0, 5);
        metrics = unusual.map((item) => metric(`${item.title} on ${item.period.from}`, item.evidence.metrics[0].value));
        period = { from: addMonths(window.current, -1), to: today };
        limitation = unusual.length ? "Compared with at least 8 earlier payments in the same category (median and median absolute deviation). A statistical comparison, not a fraud signal." : "No payment in the last 30 days was well above its category's usual amount, or there is not enough history (8 payments).";
      }
    } else if (tool === "trends") {
      chart = "line";
      title = "Monthly income and expenses";
      for (let offset = 6; offset >= 1; offset--) {
        const from = addMonths(window.current, -offset);
        const totals = await this.store.totals(tx, owner, from, addMonths(from, 1));
        metrics.push(metric(`${from.slice(0, 7)} · income`, money(totals.income)), metric(`${from.slice(0, 7)} · net expenses`, money(totals.expenses)));
      }
      period = { from: addMonths(window.current, -6), to: addMonths(window.current, 0) };
      limitation = "Completed calendar months from posted transactions; months before your first record show zero.";
    } else if (tool === "savingsChange") {
      title = "Savings change";
      const [a, b] = await Promise.all([this.store.totals(tx, owner, addMonths(window.lastCompleted, -1), window.lastCompleted), this.store.totals(tx, owner, window.lastCompleted, window.current)]);
      const result = savingsDecomposition({ income: a.income, expenses: a.expenses }, { income: b.income, expenses: b.expenses });
      metrics = [
        metric("Savings change", money(result.savingsChange)),
        metric("Income change", money(result.incomeChange)),
        metric("Net expense change", money(result.expenseChange)),
        ...(result.rateChangePoints ? [metric("Savings rate change", fixed(result.rateChangePoints, 2), "percentage_points")] : []),
      ];
      period = { from: window.lastCompleted, to: addMonths(window.current, 0) };
      limitation = "Last completed month against the month before. Savings change = income change − net expense change; FINORA does not infer causes.";
    } else {
      source = "FINORA reports";
      title = tool === "report" ? "Monthly report" : "Month comparison";
      const coverage = await this.store.coverage(tx, owner);
      const resolved = resolvePeriod({ kind: "monthly" }, today, coverage.firstActivity);
      const sections = await this.reports.build(tx, owner, resolved);
      period = { from: resolved.from, to: resolved.to };
      const s = sections.summary;
      if (tool === "report") {
        const budget = sections.budget as { utilization: string | null; remaining: string } | null;
        metrics = [
          metric("Recorded income", s.income),
          metric("Net expenses", s.expenses),
          metric("Savings", s.savings),
          ...(s.savingsRate ? [metric("Savings rate", s.savingsRate, "percent")] : []),
          ...(budget?.utilization ? [metric("Budget used", budget.utilization, "percent"), metric("Budget remaining", budget.remaining)] : []),
        ];
        limitation = "Generated deterministically from posted records (not saved). " + sections.dataQuality.note;
      } else {
        const c = s.comparison;
        if (!c.income.available) {
          availability = "limited";
          limitation = "No records for the previous month, so there is nothing to compare with.";
        } else {
          metrics = [
            metric("Income change", c.income.difference),
            ...(c.income.percent ? [metric("Income change", c.income.percent, "percent")] : []),
            metric("Net expense change", c.expenses.available ? c.expenses.difference : "0.00"),
            ...(c.expenses.available && c.expenses.percent ? [metric("Net expense change", c.expenses.percent, "percent")] : []),
            metric("Savings change", c.savings.available ? c.savings.difference : "0.00"),
            ...(c.savingsRatePoints ? [metric("Savings rate change", c.savingsRatePoints, "percentage_points")] : []),
          ];
          limitation = `${resolved.label} compared with ${resolved.previous.label}. Rupee changes in percent; the savings rate change is in percentage points.`;
        }
      }
    }
    return {
      owner,
      report: {
        title,
        chart,
        period,
        metrics: metrics.slice(0, intelligenceToolContracts[tool].maxMetrics),
        dataAvailability: metrics.length ? availability : ("limited" as const),
        source,
        limitation: limitation.trim() || "From your FINORA records.",
      },
    };
  }
}
