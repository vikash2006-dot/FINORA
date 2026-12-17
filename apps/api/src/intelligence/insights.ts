import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { id } from "../finance/domain";
import { BudgetService } from "../finance/budgets";
import { GoalService } from "../finance/goals";
import { addMonths } from "../finance/planning";
import type { Tx } from "../finance/service";
import { asDate, IntelligenceStore, insightKinds, money, monthWindow, toMinor } from "./common";
import { addDays, change, fixed, isoDay, savingsDecomposition, share, significantIncrease, unusualAmount } from "./math";
import { PulseService } from "./pulse";
import { RecurringService } from "./recurring";

export const insightUpdate = z.strictObject({ state: z.enum(["read", "unread", "dismissed"]) });
export const insightQuery = z.strictObject({
  state: z.enum(["active", "unread", "dismissed", "all"]).default("active"),
  kind: z.enum(insightKinds).optional(),
});
export const insightBulk = z.strictObject({ ids: z.array(id).min(1).max(100), state: z.enum(["read", "dismissed"]) });

type Kind = (typeof insightKinds)[number];
type Priority = "informational" | "positive" | "attention" | "important";
type Candidate = {
  kind: Kind;
  rule: string;
  ruleVersion: number;
  subject: string;
  period: { from: string; to: string };
  priority: Priority;
  title: string;
  body: string;
  evidence: { metrics: { label: string; value: string; unit?: string }[]; source: string; method: string; references?: { type: string; id: string }[] };
  action?: { label: string; href: string } | null;
};

const monthName = (month: string) => new Date(month + "T00:00:00Z").toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
/** Indian digit grouping from an exact paise value (display only). */
export function inr(paise: bigint) {
  const negative = paise < 0n;
  const text = money(negative ? -paise : paise);
  const [rupees, fraction] = text.split(".");
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return (negative ? "−" : "") + "₹" + (rest ? rest + "," + last3 : last3) + (fraction === "00" ? "" : "." + fraction);
}
const rank: Record<Priority, number> = { important: 0, attention: 1, positive: 2, informational: 3 };
const RULES = {
  categoryIncrease: { rule: "spending.category_increase", version: 1 },
  newCategory: { rule: "spending.new_category", version: 1 },
  concentration: { rule: "spending.merchant_concentration", version: 1 },
  unusual: { rule: "spending.unusual_amount", version: 1 },
  savings: { rule: "savings.rate_change", version: 1 },
  budget: { rule: "budget.alert", version: 1 },
  goalMilestone: { rule: "goal.milestone", version: 1 },
  goalPace: { rule: "goal.behind_schedule", version: 1 },
  priceChange: { rule: "recurring.price_change", version: 1 },
  review: { rule: "recurring.review", version: 1 },
  renewal: { rule: "recurring.renewal", version: 1 },
  afterCancel: { rule: "recurring.after_cancellation", version: 1 },
  wellness: { rule: "wellness.component", version: 1 },
  imports: { rule: "data_quality.imports", version: 1 },
};

@Injectable()
export class InsightService {
  constructor(
    private readonly store: IntelligenceStore,
    private readonly budgets: BudgetService,
    private readonly goals: GoalService,
    private readonly pulse: PulseService,
    private readonly recurring: RecurringService,
  ) {}

  /** Deterministic candidates from the versioned rules. Read-only. */
  async candidates(tx: Tx, owner: string) {
    const preferences = await this.store.preferences(tx, owner);
    const minimum = toMinor(preferences.insightMinAmount);
    const percent = preferences.insightMinPercent;
    const today = await this.store.today(tx, owner);
    const window = monthWindow(today);
    const current = window.lastCompleted;
    const previous = addMonths(current, -1);
    const out: Candidate[] = [];
    const coverage = await this.store.coverage(tx, owner);
    // Comparable periods: two completed calendar months, both after recorded history began.
    const comparable = Boolean(coverage.firstActivity && coverage.firstActivity <= previous);
    const [a, b] = comparable
      ? await Promise.all([this.store.totals(tx, owner, previous, current), this.store.totals(tx, owner, current, window.current)])
      : [null, null];

    if (a && b) {
      const before = new Map(a.categories.map((item) => [item.key, item]));
      for (const item of b.categories) {
        const prior = before.get(item.key)?.amount ?? 0n;
        const delta = change(prior, item.amount);
        if (prior > 0n && significantIncrease(prior, item.amount, minimum, percent))
          out.push({
            kind: "spending",
            ...{ rule: RULES.categoryIncrease.rule, ruleVersion: RULES.categoryIncrease.version },
            subject: item.key,
            period: { from: current, to: addDays(window.current, -1) },
            priority: "attention",
            title: `${item.name} spending increased`,
            body: `${item.name} spending was ${inr(item.amount)} in ${monthName(current)}, ${inr(delta.absolute)} (${fixed(delta.relative!, 2)}%) more than ${inr(prior)} in ${monthName(previous)}.`,
            evidence: {
              metrics: [
                { label: monthName(previous), value: money(prior) },
                { label: monthName(current), value: money(item.amount) },
                { label: "Change", value: money(delta.absolute) },
                { label: "Change", value: fixed(delta.relative!, 2), unit: "percent" },
              ],
              source: "FINORA posted ledger",
              method: `Net expenses in the category for two completed calendar months. Shown when the increase is at least ${inr(minimum)} and at least ${percent}%.`,
            },
            action: { label: "Review transactions", href: `/dashboard/transactions?category=${item.categoryId ?? ""}` },
          });
        else if (prior === 0n && item.amount >= minimum && !before.has(item.key))
          out.push({
            kind: "spending",
            rule: RULES.newCategory.rule,
            ruleVersion: RULES.newCategory.version,
            subject: item.key,
            period: { from: current, to: addDays(window.current, -1) },
            priority: "informational",
            title: `New spending in ${item.name}`,
            body: `${inr(item.amount)} was recorded in ${item.name} in ${monthName(current)}, with nothing recorded there in ${monthName(previous)}. A percentage change is not available from a zero baseline.`,
            evidence: {
              metrics: [
                { label: monthName(previous), value: "0.00" },
                { label: monthName(current), value: money(item.amount) },
                { label: "Change", value: money(delta.absolute) },
              ],
              source: "FINORA posted ledger",
              method: "Zero-baseline categories report the amount only; percentage change is unavailable.",
            },
            action: { label: "Review transactions", href: `/dashboard/transactions?category=${item.categoryId ?? ""}` },
          });
      }
      // Savings decomposition (percentage points for rate change).
      if (a.income > 0n && b.income > 0n) {
        const result = savingsDecomposition({ income: a.income, expenses: a.expenses }, { income: b.income, expenses: b.expenses });
        const points = result.rateChangePoints!;
        if (points.n * 100n >= 5n * 100n * points.d || points.n * 100n <= -5n * 100n * points.d) {
          const better = points.n > 0n;
          const drivers = [
            result.incomeChange !== 0n ? `income ${result.incomeChange > 0n ? "rose" : "fell"} by ${inr(result.incomeChange > 0n ? result.incomeChange : -result.incomeChange)}` : null,
            result.expenseChange !== 0n ? `net expenses ${result.expenseChange > 0n ? "rose" : "fell"} by ${inr(result.expenseChange > 0n ? result.expenseChange : -result.expenseChange)}` : null,
          ].filter(Boolean);
          out.push({
            kind: "savings",
            rule: RULES.savings.rule,
            ruleVersion: RULES.savings.version,
            subject: "overall",
            period: { from: current, to: addDays(window.current, -1) },
            priority: better ? "positive" : "attention",
            title: better ? "Savings rate improved" : "Savings rate decreased",
            body: `Your recorded savings rate was ${fixed(result.currentRate!, 2)}% in ${monthName(current)}, ${fixed(points, 2).replace("-", "−")} percentage points ${better ? "higher" : "lower"} than ${fixed(result.previousRate!, 2)}% in ${monthName(previous)}. Recorded savings changed by ${inr(result.savingsChange)}${drivers.length ? ": " + drivers.join(" and ") : ""}.`,
            evidence: {
              metrics: [
                { label: "Savings change", value: money(result.savingsChange) },
                { label: "Income change", value: money(result.incomeChange) },
                { label: "Net expense change", value: money(result.expenseChange) },
                { label: "Savings rate change", value: fixed(points, 2), unit: "percentage_points" },
              ],
              source: "FINORA posted ledger",
              method: "Savings change = income change − net expense change. Rate change in percentage points. Shown at 5 points or more.",
            },
            action: { label: "Open analytics", href: "/dashboard/analytics" },
          });
        }
      }
      // Merchant concentration in the last completed month.
      if (b.expenses > 0n) {
        const [top] = await this.store.merchants(tx, owner, current, window.current, 1);
        const portion = top ? share(top.amount, b.expenses) : null;
        if (top && portion && top.amount >= minimum && portion.n >= 40n * portion.d)
          out.push({
            kind: "spending",
            rule: RULES.concentration.rule,
            ruleVersion: RULES.concentration.version,
            subject: top.merchant.toLowerCase().slice(0, 60),
            period: { from: current, to: addDays(window.current, -1) },
            priority: "informational",
            title: `${top.merchant} was ${fixed(portion, 0)}% of spending`,
            body: `${inr(top.amount)} of ${inr(b.expenses)} recorded net expenses in ${monthName(current)} were with ${top.merchant} (${fixed(portion, 2)}%).`,
            evidence: { metrics: [{ label: top.merchant, value: money(top.amount) }, { label: "Net expenses", value: money(b.expenses) }, { label: "Share", value: fixed(portion, 2), unit: "percent" }], source: "FINORA posted ledger", method: "A single merchant's share of net expenses in a completed month, shown at 40% or more." },
            action: { label: "Open analytics", href: "/dashboard/analytics" },
          });
      }
    }

    // Unusual amounts in the last 30 days compared with the same category's history (≥ 8 earlier payments).
    const rows = await tx.$queryRaw<{ id: string; date: Date; category: string; name: string; amount: Prisma.Decimal; merchant: string | null }[]>`
      SELECT j.id::text, j.effective_date AS date, coalesce(c.id, a.id)::text AS category, coalesce(c.name, a.name) AS name, x.amount, j.merchant
      FROM journal_transactions j
      CROSS JOIN LATERAL (
        SELECT le.ledger_account_id, le.amount FROM ledger_entries le
        WHERE le.journal_id = j.id AND le.user_id = j.user_id AND le.direction = 'debit' OFFSET 0
      ) x
      JOIN ledger_accounts a ON a.id = x.ledger_account_id AND a.user_id = ${owner}::uuid AND a.classification = 'expense'
      LEFT JOIN transaction_categories c ON c.user_id = ${owner}::uuid AND c.ledger_account_id = a.id
      WHERE j.user_id = ${owner}::uuid AND j.kind IN ('expense', 'card_purchase')
        AND j.effective_date > ${addDays(today, -365)}::date AND j.effective_date <= ${today}::date
        AND j.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_transactions r WHERE r.user_id = j.user_id AND r.reversal_of_id = j.id)
      ORDER BY j.effective_date, j.id
      LIMIT 20000`;
    const byCategory = new Map<string, { id: string; date: string; amount: bigint; name: string; merchant: string | null }[]>();
    for (const row of rows) {
      const list = byCategory.get(row.category) ?? [];
      list.push({ id: row.id, date: isoDay(row.date), amount: toMinor(row.amount), name: row.name, merchant: row.merchant });
      byCategory.set(row.category, list);
    }
    const recent = addDays(today, -30);
    const unusual: Candidate[] = [];
    for (const list of byCategory.values())
      for (const item of list.filter((entry) => entry.date > recent)) {
        const history = list.filter((entry) => entry.id !== item.id && entry.date <= item.date).map((entry) => entry.amount);
        const result = unusualAmount(item.amount, history, minimum > 0n ? minimum : 100000n);
        if (!result?.unusual) continue;
        unusual.push({
          kind: "spending",
          rule: RULES.unusual.rule,
          ruleVersion: RULES.unusual.version,
          subject: item.id,
          period: { from: item.date, to: item.date },
          priority: "informational",
          title: `Larger than usual ${item.name} payment`,
          body: `A ${inr(item.amount)} ${item.name} payment${item.merchant ? ` at ${item.merchant}` : ""} on ${item.date} is well above the typical ${inr(result.median)} for this category across ${history.length} earlier payments. This is a statistical comparison only.`,
          evidence: {
            metrics: [{ label: "Payment", value: money(item.amount) }, { label: "Typical (median)", value: money(result.median) }, { label: "Earlier payments compared", value: String(history.length) }],
            source: "FINORA posted ledger",
            method: "Robust comparison with the median and median absolute deviation of at least 8 earlier payments in the same category, excluding the payment itself.",
            references: [{ type: "transaction", id: item.id }],
          },
          action: { label: "View transaction", href: `/dashboard/transactions?id=${item.id}` },
        });
      }
    out.push(...unusual.sort((x, y) => y.period.from.localeCompare(x.period.from)).slice(0, 5));

    // Budget alerts for the current month (reused from Phase 6, not re-derived).
    const alerts = await this.budgets.alerts(tx, owner, { month: window.current });
    for (const alert of alerts.filter((item) => !item.dismissed).slice(0, 10))
      out.push({
        kind: "budget",
        rule: RULES.budget.rule,
        ruleVersion: RULES.budget.version,
        subject: alert.id,
        period: { from: alert.month, to: today },
        priority: alert.kind === "over" ? "important" : "attention",
        title: alert.kind === "over" ? `${alert.scope} is over budget` : alert.kind === "projected" ? `${alert.scope} may exceed its limit` : `${alert.scope} reached ${alert.threshold}%`,
        body: alert.message,
        evidence: { metrics: [], source: "FINORA budgets", method: "Budget alert recorded by the budget engine.", references: [{ type: "budget_alert", id: alert.id }] },
        action: { label: "Open budget", href: `/dashboard/budgets?plan=${alert.planId}` },
      });

    // Goals: recent milestones and scheduled goals needing more.
    const goals = await this.goals.list(tx, owner);
    for (const goal of goals.goals) {
      const latest = goal.milestones.at(-1);
      if (latest && latest.achievedAt.slice(0, 10) > addDays(today, -30))
        out.push({
          kind: "goal",
          rule: RULES.goalMilestone.rule,
          ruleVersion: RULES.goalMilestone.version,
          subject: `${goal.id}:${latest.threshold}`,
          period: { from: latest.achievedAt.slice(0, 10), to: latest.achievedAt.slice(0, 10) },
          priority: "positive",
          title: `${goal.name} reached ${latest.threshold}%`,
          body: `${inr(toMinor(goal.allocated))} of ${inr(toMinor(goal.target))} is reserved for ${goal.name}.`,
          evidence: { metrics: [{ label: "Reserved", value: goal.allocated }, { label: "Target", value: goal.target }, { label: "Progress", value: goal.progress ?? "0.00", unit: "percent" }], source: "FINORA goals", method: "Goal milestone recorded by the goal engine.", references: [{ type: "goal", id: goal.id }] },
          action: { label: "Open goal", href: `/dashboard/goals?goal=${goal.id}` },
        });
      if (goal.status === "active" && goal.plan.targetDateStatus === "needs_more" && goal.plan.requiredMonthly)
        out.push({
          kind: "goal",
          rule: RULES.goalPace.rule,
          ruleVersion: RULES.goalPace.version,
          subject: goal.id,
          period: { from: window.current, to: today },
          priority: "attention",
          title: `${goal.name} needs more each month`,
          body: `Reaching ${inr(toMinor(goal.target))} by ${goal.targetDate} needs about ${inr(toMinor(goal.plan.requiredMonthly))} a month${goal.monthlyContribution ? `, ${inr(toMinor(goal.plan.additionalMonthlyNeeded))} more than the ${inr(toMinor(goal.monthlyContribution))} planned` : ""}.`,
          evidence: { metrics: [{ label: "Remaining", value: goal.remaining }, { label: "Required monthly", value: goal.plan.requiredMonthly }, { label: "Contribution dates left", value: String(goal.plan.contributionOpportunities ?? 0) }], source: "FINORA goals", method: "Goal plan from the goal engine.", references: [{ type: "goal", id: goal.id }] },
          action: { label: "Adjust goal", href: `/dashboard/goals?goal=${goal.id}` },
        });
    }

    // Recurring payments.
    const recurring = await this.recurring.list(tx, owner);
    for (const item of recurring.items) {
      if (item.status === "confirmed" && item.priceChange?.direction === "increase")
        out.push({
          kind: "recurring",
          rule: RULES.priceChange.rule,
          ruleVersion: RULES.priceChange.version,
          subject: `${item.id}:${item.priceChange.latest}`,
          period: { from: item.lastObserved ?? today, to: item.lastObserved ?? today },
          priority: "attention",
          title: `${item.displayName} costs more`,
          body: `${item.displayName} changed from ${inr(toMinor(item.priceChange.previous))} to ${inr(toMinor(item.priceChange.latest))}: ${inr(toMinor(item.priceChange.difference))}${item.priceChange.percent ? ` (${item.priceChange.percent}%)` : ""} more, about ${inr(toMinor(item.priceChange.annualImpact))} a year.`,
          evidence: { metrics: [{ label: "Previous", value: item.priceChange.previous }, { label: "Latest", value: item.priceChange.latest }, { label: "Annual impact", value: item.priceChange.annualImpact }], source: "FINORA posted ledger", method: "Observed change between recorded payments of a confirmed recurring payment.", references: [{ type: "recurring", id: item.id }] },
          action: { label: "Review payment", href: `/dashboard/insights?tab=recurring&id=${item.id}` },
        });
      if (item.status === "cancelled" && item.paymentAfterCancellation)
        out.push({
          kind: "recurring",
          rule: RULES.afterCancel.rule,
          ruleVersion: RULES.afterCancel.version,
          subject: `${item.id}:${item.lastObserved}`,
          period: { from: item.lastObserved ?? today, to: item.lastObserved ?? today },
          priority: "important",
          title: `Payment recorded after you marked ${item.displayName} cancelled`,
          body: `A ${item.displayName} payment on ${item.lastObserved} was recorded after you marked it cancelled. Check with the provider if this was unexpected.`,
          evidence: { metrics: [{ label: "Last payment", value: item.amount }], source: "FINORA posted ledger", method: "Recorded payment matched to a recurring payment marked cancelled.", references: [{ type: "recurring", id: item.id }] },
          action: { label: "Review payment", href: `/dashboard/insights?tab=recurring&id=${item.id}` },
        });
    }
    const pending = recurring.items.filter((item) => item.status === "detected" || item.status === "needs_review");
    if (pending.length)
      out.push({
        kind: "recurring",
        rule: RULES.review.rule,
        ruleVersion: RULES.review.version,
        subject: "candidates",
        period: { from: today, to: today },
        priority: "informational",
        title: `${pending.length} possible recurring payment${pending.length === 1 ? "" : "s"} to review`,
        body: `FINORA found repeating payments such as ${pending.slice(0, 3).map((item) => item.displayName).join(", ")}. Confirm or dismiss them to keep subscription totals accurate.`,
        evidence: { metrics: [{ label: "Candidates", value: String(pending.length) }], source: "FINORA posted ledger", method: "Recurring payment detection (recurring-v1)." },
        action: { label: "Review", href: "/dashboard/insights?tab=recurring" },
      });
    for (const renewal of recurring.renewals.filter((item) => item.date! <= addDays(today, 7)))
      out.push({
        kind: "recurring",
        rule: RULES.renewal.rule,
        ruleVersion: RULES.renewal.version,
        subject: `${renewal.id}:${renewal.date}`,
        period: { from: renewal.date!, to: renewal.date! },
        priority: "informational",
        title: `${renewal.displayName} expected around ${renewal.date}`,
        body: `${renewal.amountKind === "variable" ? "About " : ""}${inr(toMinor(renewal.amount))} — ${renewal.label?.toLowerCase()}.`,
        evidence: { metrics: [{ label: "Amount", value: renewal.amount }], source: "FINORA posted ledger", method: "Next date estimated from the payment interval.", references: [{ type: "recurring", id: renewal.id }] },
        action: { label: "View", href: `/dashboard/insights?tab=recurring&id=${renewal.id}` },
      });

    // Pulse components that need attention (never presented as a credit score).
    const assessment = this.pulse.view(...((inputs) => [inputs, this.pulse.score(inputs)] as const)(await this.pulse.inputs(tx, owner)));
    const emergency = assessment.components.find((item) => item.component === "emergency");
    if (emergency?.score && Number(emergency.score) < 50)
      out.push({
        kind: "wellness",
        rule: RULES.wellness.rule,
        ruleVersion: RULES.wellness.version,
        subject: "emergency",
        period: { from: assessment.period.from, to: assessment.period.to },
        priority: "attention",
        title: "Emergency fund is less than half funded",
        body: `Emergency preparedness is ${emergency.score} of 100 in FINORA Pulse: the backed reservation covers less than half of the target.`,
        evidence: { metrics: emergency.metrics, source: "FINORA goals", method: emergency.method },
        action: { label: "Open Pulse", href: "/dashboard/health-score" },
      });

    // Data quality.
    if (coverage.pendingRows || coverage.failedImports || coverage.importsInReview)
      out.push({
        kind: "data_quality",
        rule: RULES.imports.rule,
        ruleVersion: RULES.imports.version,
        subject: `${coverage.importsInReview}:${coverage.failedImports}:${coverage.pendingRows}`,
        period: { from: today, to: today },
        priority: "attention",
        title: "Some statement imports are incomplete",
        body: [
          coverage.importsInReview ? `${coverage.importsInReview} import${coverage.importsInReview === 1 ? " is" : "s are"} waiting for review` : null,
          coverage.failedImports ? `${coverage.failedImports} failed` : null,
          coverage.pendingRows ? `${coverage.pendingRows} approved row${coverage.pendingRows === 1 ? " is" : "s are"} not yet posted` : null,
        ]
          .filter(Boolean)
          .join("; ") + ". Insights and Pulse use posted transactions only.",
        evidence: { metrics: [], source: "FINORA posted ledger", method: "Statement import status." },
        action: { label: "Open imports", href: "/dashboard/imports" },
      });

    const enabled = new Set(preferences.insightKinds);
    return { candidates: out.filter((item) => enabled.has(item.kind)), evaluatedRules: new Set(out.map((item) => item.rule)), comparable };
  }

  private dedupe(candidate: Candidate) {
    return [candidate.rule, `v${candidate.ruleVersion}`, candidate.subject, candidate.period.from].join(":").slice(0, 300);
  }

  /**
   * Idempotent generation. One record per rule/subject/period (dedupe key);
   * dismissed insights stay dismissed; a newer period supersedes an older
   * active insight for the same rule and subject; an active insight whose
   * condition no longer holds for the same period becomes resolved.
   */
  async generate(tx: Tx, owner: string, force = false) {
    const revision = await this.store.revision(tx, owner);
    const state = await this.store.scanState(tx, owner);
    await this.expire(tx, owner);
    if (!force && state.insights === revision) return { generated: false, reason: "Nothing changed since the last generation.", created: 0, updated: 0, resolved: 0, superseded: 0 };
    await this.recurring.detect(tx, owner);
    const { candidates } = await this.candidates(tx, owner);
    const preferences = await this.store.preferences(tx, owner);
    const expiresAt = new Date(Date.now() + preferences.insightRetentionDays * 86_400_000);
    const keys = candidates.map((item) => this.dedupe(item));
    const existing = await tx.financialInsight.findMany({ where: { userId: owner, dedupeKey: { in: keys } } });
    const byKey = new Map(existing.map((item) => [item.dedupeKey, item]));
    let created = 0;
    let updated = 0;
    for (const [index, candidate] of candidates.entries()) {
      const key = keys[index];
      const prior = byKey.get(key);
      const data = {
        priority: candidate.priority,
        title: candidate.title.slice(0, 160),
        body: candidate.body.slice(0, 600),
        evidence: candidate.evidence as Prisma.InputJsonValue,
        action: (candidate.action ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        financialRevision: revision,
      };
      if (!prior) {
        const inserted = await tx.financialInsight.createMany({
          data: [{ userId: owner, kind: candidate.kind, rule: candidate.rule, ruleVersion: candidate.ruleVersion, periodFrom: asDate(candidate.period.from), periodTo: asDate(candidate.period.to), dedupeKey: key, expiresAt, ...data }],
          skipDuplicates: true,
        });
        created += inserted.count;
      } else if (prior.body !== data.body || prior.priority !== data.priority) {
        // Content refresh keeps the user's read/dismissed state; resolved ones reopen.
        await tx.financialInsight.update({ where: { id: prior.id }, data: { ...data, ...(prior.state === "resolved" ? { state: "unread" } : {}) } });
        updated += 1;
      } else if (prior.state === "resolved") {
        await tx.financialInsight.update({ where: { id: prior.id }, data: { state: "unread" } });
        updated += 1;
      }
    }
    // Supersede older periods of the same rule and subject.
    let superseded = 0;
    for (const candidate of candidates) {
      const prefix = [candidate.rule, `v${candidate.ruleVersion}`, candidate.subject, ""].join(":");
      const result = await tx.financialInsight.updateMany({
        where: { userId: owner, dedupeKey: { startsWith: prefix, not: this.dedupe(candidate) }, periodFrom: { lt: asDate(candidate.period.from) }, state: { in: ["unread", "read"] } },
        data: { state: "superseded" },
      });
      superseded += result.count;
    }
    // Resolve active insights whose condition no longer holds for the current comparison periods.
    const window = monthWindow(await this.store.today(tx, owner));
    const resolved = await tx.financialInsight.updateMany({
      where: {
        userId: owner,
        state: { in: ["unread", "read"] },
        dedupeKey: { notIn: keys },
        OR: [
          { kind: { in: ["spending", "savings"] }, periodFrom: { gte: asDate(window.lastCompleted) }, rule: { not: RULES.unusual.rule } },
          { rule: { in: [RULES.budget.rule, RULES.goalPace.rule, RULES.review.rule, RULES.imports.rule, RULES.wellness.rule] } },
        ],
      },
      data: { state: "resolved" },
    });
    await this.store.saveScanState(tx, owner, "insights", revision);
    return { generated: true, created, updated, resolved: resolved.count, superseded, candidates: candidates.length };
  }

  private async expire(tx: Tx, owner: string) {
    await tx.financialInsight.updateMany({ where: { userId: owner, expiresAt: { lt: new Date() }, state: { not: "expired" } }, data: { state: "expired" } });
  }

  view(record: Prisma.FinancialInsightGetPayload<object>) {
    return {
      id: record.id,
      kind: record.kind,
      rule: record.rule,
      ruleVersion: record.ruleVersion,
      priority: record.priority,
      title: record.title,
      body: record.body,
      evidence: record.evidence,
      action: record.action,
      period: { from: isoDay(record.periodFrom), to: isoDay(record.periodTo) },
      state: record.state,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async list(tx: Tx, owner: string, query: z.infer<typeof insightQuery>) {
    await this.expire(tx, owner);
    // Expired insights are kept briefly only so the same observation is not
    // re-created; they are never shown, changed or exported.
    const where: Prisma.FinancialInsightWhereInput = {
      userId: owner,
      ...(query.kind ? { kind: query.kind } : {}),
      state: query.state === "active" ? { in: ["unread", "read"] } : query.state === "unread" ? "unread" : query.state === "dismissed" ? "dismissed" : { not: "expired" },
    };
    const records = await tx.financialInsight.findMany({ where, orderBy: [{ createdAt: "desc" }], take: 200 });
    const items = records.map((record) => this.view(record)).sort((a, b) => rank[a.priority as Priority] - rank[b.priority as Priority] || b.createdAt.localeCompare(a.createdAt));
    const counts = await tx.financialInsight.groupBy({ by: ["state"], where: { userId: owner, state: { not: "expired" } }, _count: true });
    return {
      items,
      counts: Object.fromEntries(counts.map((item) => [item.state, item._count])),
      notice: "Insights are deterministic observations from your records. They do not identify fraud, judge behaviour or claim causes.",
    };
  }

  async update(tx: Tx, owner: string, insightId: string, input: z.infer<typeof insightUpdate>) {
    const record = await tx.financialInsight.findFirst({ where: { userId: owner, id: insightId, state: { not: "expired" }, expiresAt: { gt: new Date() } } });
    if (!record) throw new NotFoundException();
    if (["superseded", "expired"].includes(record.state) && input.state !== "dismissed") throw new BadRequestException("This insight is no longer current.");
    const next = await tx.financialInsight.update({
      where: { id: record.id },
      data: { state: input.state, ...(input.state === "read" ? { readAt: new Date() } : {}), ...(input.state === "dismissed" ? { dismissedAt: new Date() } : {}) },
    });
    return this.view(next);
  }

  async bulk(tx: Tx, owner: string, input: z.infer<typeof insightBulk>) {
    const result = await tx.financialInsight.updateMany({
      where: { userId: owner, id: { in: input.ids }, state: { in: ["unread", "read"] } },
      data: { state: input.state, ...(input.state === "read" ? { readAt: new Date() } : { dismissedAt: new Date() }) },
    });
    return { updated: result.count };
  }
}
