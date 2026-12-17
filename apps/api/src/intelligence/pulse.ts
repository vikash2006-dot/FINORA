import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { amount as amountField, id } from "../finance/domain";
import { BudgetService } from "../finance/budgets";
import { GoalService } from "../finance/goals";
import { addMonths, opportunitiesUntil } from "../finance/planning";
import { FinanceService, type Tx } from "../finance/service";
import { asDate, IntelligenceStore, lastDayOf, metric, money, monthWindow, toMinor, type Metric } from "./common";
import {
  composite,
  debtManagement,
  emergencyPreparedness,
  fixed,
  goalPace,
  PULSE_METHODOLOGY,
  pulseBand,
  pulseComponents,
  pulseWeights,
  rational,
  savingsHealth,
  spendingDiscipline,
  daysBetween,
  type PulseComponent,
  type Rational,
} from "./math";

export const pulseSimulation = z
  .strictObject({
    monthlyExpenseReduction: amountField,
    monthlyIncomeIncrease: amountField,
    emergencyReservation: amountField,
    monthlyDebtServicingReduction: amountField,
    goalReservation: amountField,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export const pulseCompare = z.strictObject({ from: id, to: id });

type Status = "available" | "provisional" | "unavailable";
type Inputs = {
  window: { from: string; to: string; months: number };
  savings: { income: bigint; expenses: bigint; months: number } | { reason: string };
  debt: { servicing: bigint; income: bigint; basis: "recorded" | "confirmed_none"; months: number; cardBalance: bigint } | { reason: string };
  emergency: { target: bigint; reserved: bigint; backed: bigint; essential: bigint; uncertain: boolean; goal: string } | { reason: string };
  spending: { spent: bigint; limit: bigint; periods: number; current: { spent: string; limit: string; utilization: string | null } | null } | { reason: string; current?: { spent: string; limit: string; utilization: string | null } | null };
  goals: { items: { name: string; funded: bigint; expected: bigint; uncertain: boolean }[]; unscheduled: { name: string; progress: string | null }[] } | { reason: string; unscheduled?: { name: string; progress: string | null }[] };
};
type ComponentView = {
  component: PulseComponent;
  label: string;
  weight: number;
  status: Status;
  score: Rational | null;
  metrics: Metric[];
  method: string;
  limitations: string;
  actions: { label: string; href: string }[];
};
const labels: Record<PulseComponent, string> = {
  savings: "Savings health",
  debt: "Debt management",
  emergency: "Emergency preparedness",
  spending: "Spending discipline",
  goals: "Goal progress",
};
const methods: Record<PulseComponent, string> = {
  savings:
    "Savings rate = (recorded income − recorded net expenses) ÷ recorded income × 100 over the latest completed calendar months (up to three). Scored by linear interpolation: 0% → 0, 5% → 25, 10% → 50, 20% → 80, 30% or more → 100.",
  debt:
    "Debt servicing burden = recorded loan repayments (principal, interest and fees) ÷ recorded income × 100 over the same months. Ordinary credit card settlement is not counted. Scored: 0% → 100, 10% → 90, 20% → 75, 30% → 50, 40% → 25, 50% or more → 0.",
  emergency:
    "Fully backed emergency reservation ÷ emergency fund target × 100, capped at 100. Where an account holding the reservation has a funding shortfall, the conservative lower bound (reservation minus the account's whole shortfall) is used.",
  spending:
    "Budget utilization = net expenses ÷ effective overall budget across completed months covered by a budget (up to three). Scored: 100% or below → 100, 110% → 80, 125% → 50, 150% or more → 0. The current month is shown but not scored.",
  goals:
    "For each open goal (except the emergency fund) with a schedule: backed reservation ÷ expected progress to date × 100, capped at 100. Expected progress uses the planned monthly contribution since the goal was created, otherwise a straight line to the target date. Goals are weighted equally.",
};

const percent = (value: Rational) => fixed(value, 2);

@Injectable()
export class PulseService {
  constructor(
    private readonly store: IntelligenceStore,
    private readonly finance: FinanceService,
    private readonly budgets: BudgetService,
    private readonly goals: GoalService,
  ) {}

  methodology() {
    return {
      version: PULSE_METHODOLOGY,
      notice:
        "FINORA Pulse is an informational planning indicator built from your own records. It is not a credit score and must not be used for lending, employment, insurance or other eligibility decisions. Weights are product heuristics, not scientifically or regulatorily validated.",
      components: pulseComponents.map((component) => ({ component, label: labels[component], weight: pulseWeights[component], method: methods[component] })),
      coverage:
        "Complete: all five components available. Provisional: at least 80% of weight and four components available; the score is the weighted average of available components. Otherwise no composite score is shown. Missing information is never treated as zero.",
      bands: [
        { range: "90–100", label: "Strong across measured dimensions" },
        { range: "75–89", label: "Generally strong" },
        { range: "50–74", label: "Developing" },
        { range: "0–49", label: "Areas requiring attention" },
      ],
    };
  }

  /** Raw inputs from the ledger, budgets and goals (read-only). */
  async inputs(tx: Tx, owner: string): Promise<Inputs> {
    const today = await this.store.today(tx, owner);
    const window = monthWindow(today);
    const coverage = await this.store.coverage(tx, owner);
    const firstMonth = coverage.firstActivity ? coverage.firstActivity.slice(0, 7) + "-01" : null;
    // Completed months fully inside the recorded history (the month of the first activity is partial unless it started on day 1).
    const months: string[] = [];
    for (let offset = 3; offset >= 1; offset--) {
      const month = addMonths(window.current, -offset);
      if (!firstMonth) continue;
      if (month > firstMonth || (month === firstMonth && coverage.firstActivity === month)) months.push(month);
    }
    const from = months[0] ?? window.lastCompleted;
    const until = window.current;
    const totals = months.length ? await this.store.totals(tx, owner, from, until) : { income: 0n, expenses: 0n };

    const savings: Inputs["savings"] = !months.length
      ? { reason: "No completed calendar month of recorded history yet." }
      : totals.income <= 0n
        ? { reason: "No recorded income in the assessment months, so a savings rate cannot be calculated." }
        : { income: totals.income, expenses: totals.expenses, months: months.length };

    // Debt servicing: recorded loan repayments (cash paid) in the window.
    const [servicingRow] = months.length
      ? await tx.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
          SELECT sum(e.amount) AS amount FROM journal_transactions j
          CROSS JOIN LATERAL (SELECT le.amount, le.direction, le.ledger_account_id FROM ledger_entries le
            WHERE le.journal_id = j.id AND le.user_id = j.user_id OFFSET 0) e
          JOIN ledger_accounts a ON a.id = e.ledger_account_id AND a.user_id = ${owner}::uuid AND a.classification = 'asset'
          WHERE j.user_id = ${owner}::uuid AND j.kind = 'loan_repayment' AND e.direction = 'credit'
            AND j.effective_date >= ${from}::date AND j.effective_date < ${until}::date
            AND NOT EXISTS (SELECT 1 FROM journal_transactions r WHERE r.user_id = j.user_id AND r.reversal_of_id = j.id)`
      : [{ amount: null }];
    const servicing = servicingRow?.amount ? toMinor(servicingRow.amount) : 0n;
    const liabilities = await tx.ledgerAccount.findMany({
      where: { userId: owner, classification: "liability", archivedAt: null },
      select: { id: true, kind: true },
    });
    const balances = await this.finance.balances(tx, owner, asDate(today));
    const loanBalance = liabilities.filter((item) => item.kind !== "credit_card").reduce((sum, item) => sum + (balances.get(item.id) ?? 0n), 0n);
    const cardBalance = liabilities.filter((item) => item.kind === "credit_card").reduce((sum, item) => sum + (balances.get(item.id) ?? 0n), 0n);
    const preferences = await this.store.preferences(tx, owner);
    const profile = await tx.financialProfile.findUnique({ where: { userId: owner }, select: { estimatedOutstandingDebt: true } });
    const confirmedNone = Boolean(preferences.noDebtConfirmedAt) || (profile?.estimatedOutstandingDebt !== null && profile?.estimatedOutstandingDebt !== undefined && toMinor(profile.estimatedOutstandingDebt) === 0n);
    let debt: Inputs["debt"];
    if ("reason" in savings) debt = { reason: "Debt burden is measured against recorded income, which is not available." };
    else if (loanBalance > 0n && servicing === 0n)
      debt = { reason: "Loan balances are recorded but no loan repayments were recorded in the assessment months, so the repayment burden cannot be established." };
    else if (servicing > 0n) debt = { servicing, income: savings.income, basis: "recorded", months: savings.months, cardBalance };
    else if (confirmedNone) debt = { servicing: 0n, income: savings.income, basis: "confirmed_none", months: savings.months, cardBalance };
    else debt = { reason: "No loans are recorded. FINORA does not assume you have no debt; confirm it in Pulse settings if that is the case." };

    // Emergency preparedness from the emergency fund goal and account backing.
    const funding = await this.goals.funding(tx, owner);
    const goals = await tx.goal.findMany({
      where: { userId: owner, status: { in: ["active", "paused", "completed"] } },
      include: { allocations: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const reservedOn = (goal: (typeof goals)[number]) => {
      const byAccount = new Map<string, bigint>();
      for (const event of goal.allocations)
        byAccount.set(event.accountId, (byAccount.get(event.accountId) ?? 0n) + (event.kind === "allocate" ? 1n : -1n) * toMinor(event.amount));
      let reserved = 0n;
      let backed = 0n;
      let uncertain = false;
      for (const [accountId, value] of byAccount) {
        if (value <= 0n) continue;
        reserved += value;
        const shortfall = funding.items.find((item) => item.id === accountId)?.shortfall ?? 0n;
        if (shortfall > 0n) uncertain = true;
        backed += value > shortfall ? value - shortfall : 0n;
      }
      return { reserved, backed, uncertain };
    };
    const fund = goals.find((goal) => goal.category === "emergency" && goal.status !== "completed") ?? goals.find((goal) => goal.category === "emergency");
    const plan = (fund?.plan ?? {}) as { essentialMonthly?: string };
    let emergency: Inputs["emergency"];
    if (!fund) emergency = { reason: "No emergency fund goal. Create one in Goals with your essential monthly expenses and coverage target." };
    else if (!plan.essentialMonthly) emergency = { reason: "The emergency fund has no essential monthly expense figure." };
    else {
      const backing = reservedOn(fund);
      emergency = { target: toMinor(fund.targetAmount), reserved: backing.reserved, backed: backing.backed, essential: toMinor(plan.essentialMonthly), uncertain: backing.uncertain, goal: fund.name };
    }

    // Spending discipline from completed budget months.
    let spent = 0n;
    let limit = 0n;
    let periods = 0;
    for (const month of months) {
      const chosen = (await this.budgets.current(tx, owner, month)).find((item) => item.plan.status !== "archived" && toMinor(item.overall.limit) > 0n);
      if (!chosen) continue;
      spent += toMinor(chosen.overall.spent);
      limit += toMinor(chosen.overall.limit);
      periods += 1;
    }
    const currentPeriod = (await this.budgets.current(tx, owner, window.current)).find((item) => item.plan.status === "active");
    const current = currentPeriod
      ? { spent: currentPeriod.overall.spent, limit: currentPeriod.overall.limit, utilization: currentPeriod.overall.utilization }
      : null;
    const spending: Inputs["spending"] = periods
      ? { spent, limit, periods, current }
      : { reason: "No budget with a positive overall limit covered a completed month. Not having a budget does not lower your Pulse; this component is simply unavailable.", current };

    // Goal pace for scheduled open goals other than the emergency fund.
    const items: { name: string; funded: bigint; expected: bigint; uncertain: boolean }[] = [];
    const unscheduled: { name: string; progress: string | null }[] = [];
    for (const goal of goals) {
      if (goal.category === "emergency" || goal.status !== "active") continue;
      const target = toMinor(goal.targetAmount);
      const backing = reservedOn(goal);
      const created = goal.createdAt.toISOString().slice(0, 10);
      const monthly = goal.monthlyContribution ? toMinor(goal.monthlyContribution) : 0n;
      let expected = 0n;
      if (monthly > 0n) {
        const opportunities = BigInt(opportunitiesUntil(created, today));
        expected = monthly * opportunities > target ? target : monthly * opportunities;
      } else if (goal.targetDate) {
        const end = goal.targetDate.toISOString().slice(0, 10);
        const total = daysBetween(created, end);
        const elapsed = Math.min(daysBetween(created, today), total);
        expected = total > 0 && elapsed >= 30 ? (target * BigInt(elapsed)) / BigInt(total) : 0n;
      }
      if (expected > 0n) items.push({ name: goal.name, funded: backing.backed, expected, uncertain: backing.uncertain });
      else unscheduled.push({ name: goal.name, progress: target > 0n ? fixed(rational(backing.reserved * 100n, target), 2) : null });
    }
    const goalInputs: Inputs["goals"] = items.length
      ? { items, unscheduled }
      : { reason: "No open goal has a schedule old enough to assess (a planned monthly contribution with at least one contribution date passed, or a target date at least 30 days after creation). New long-term goals are not penalized.", unscheduled };

    return {
      window: { from, to: lastDayOf(addMonths(until, -1)), months: months.length },
      savings,
      debt,
      emergency,
      spending,
      goals: goalInputs,
    };
  }

  /** Scores every component from inputs with the versioned rules. */
  score(inputs: Inputs) {
    const views: ComponentView[] = [];
    const push = (component: PulseComponent, status: Status, score: Rational | null, metrics: Metric[], limitations: string, actions: ComponentView["actions"] = []) =>
      views.push({ component, label: labels[component], weight: pulseWeights[component], status, score, metrics, method: methods[component], limitations, actions });

    const s = inputs.savings;
    if ("reason" in s) push("savings", "unavailable", null, [], s.reason, [{ label: "Record income and expenses", href: "/dashboard/transactions" }]);
    else {
      const result = savingsHealth(s.income, s.expenses)!;
      push(
        "savings",
        s.months >= 3 ? "available" : "provisional",
        result.score,
        [metric("Recorded income", money(s.income)), metric("Recorded net expenses", money(s.expenses)), metric("Recorded savings", money(s.income - s.expenses)), metric("Savings rate", percent(result.rate), "percent")],
        `Covers ${s.months} completed month${s.months === 1 ? "" : "s"}${s.months < 3 ? " (fewer than three, so provisional)" : ""}. These thresholds are planning heuristics, not universal savings targets.`,
      );
    }
    const d = inputs.debt;
    if ("reason" in d) push("debt", "unavailable", null, [], d.reason, [{ label: "Review liabilities", href: "/dashboard/liabilities" }, { label: "Confirm no other debt", href: "/dashboard/health-score#settings" }]);
    else {
      const result = debtManagement(d.servicing, d.income)!;
      push(
        "debt",
        "available",
        result.score,
        [metric("Recorded loan repayments", money(d.servicing)), metric("Recorded income", money(d.income)), metric("Repayment burden", percent(result.burden), "percent")],
        (d.basis === "confirmed_none" ? "No loan repayments recorded and you confirmed you have no other debt. " : "Uses recorded loan repayments only; minimum payments or schedules are never assumed. ") +
          (d.cardBalance > 0n ? "Credit card balances are treated as ordinary settlement, not as revolving debt service." : ""),
      );
    }
    const e = inputs.emergency;
    if ("reason" in e) push("emergency", "unavailable", null, [], e.reason, [{ label: "Plan an emergency fund", href: "/dashboard/goals" }]);
    else {
      const result = emergencyPreparedness(e.backed, e.target);
      if (!result) push("emergency", "unavailable", null, [], "The emergency fund target is zero.");
      else
        push(
          "emergency",
          e.uncertain ? "provisional" : "available",
          result.score,
          [
            metric("Emergency fund target", money(e.target)),
            metric("Reserved", money(e.reserved)),
            metric(e.uncertain ? "Backed (conservative lower bound)" : "Fully backed", money(e.backed)),
            metric("Months of essentials covered", fixed(rational(e.backed, e.essential > 0n ? e.essential : 1n), 2), "months"),
          ],
          e.uncertain
            ? "An account holding this reservation has a funding shortfall that cannot be assigned to individual goals, so only the amount certainly backed is counted (provisional)."
            : `Goal “${e.goal}”. Reservations are planning records, not separate accounts.`,
          e.uncertain ? [{ label: "Review the shortfall", href: "/dashboard/goals" }] : [],
        );
    }
    const sp = inputs.spending;
    const currentMetrics = sp.current
      ? [metric("This month so far (not scored) · spent", sp.current.spent), metric("This month so far (not scored) · limit", sp.current.limit)]
      : [];
    if ("reason" in sp) push("spending", "unavailable", null, currentMetrics, sp.reason, [{ label: "Create a budget", href: "/dashboard/budgets" }]);
    else {
      const result = spendingDiscipline(sp.spent, sp.limit)!;
      push(
        "spending",
        sp.periods >= 3 ? "available" : "provisional",
        result.score,
        [metric("Net expenses in budgeted months", money(sp.spent)), metric("Effective overall budget", money(sp.limit)), metric("Budget utilization", percent(result.utilization), "percent"), ...currentMetrics],
        `${sp.periods} completed budget month${sp.periods === 1 ? "" : "s"}. Staying within a budget does not by itself establish affordability or financial security.`,
      );
    }
    const g = inputs.goals;
    if ("reason" in g)
      push("goals", "unavailable", null, (g.unscheduled ?? []).slice(0, 5).map((item) => metric(`${item.name} · progress (not scored)`, item.progress ?? "0.00", "percent")), g.reason, [{ label: "Add a goal schedule", href: "/dashboard/goals" }]);
    else {
      const scores = g.items.map((item) => goalPace(item.funded, item.expected)!);
      const average = scores.reduce((sum, value) => ({ n: sum.n * value.d + value.n * sum.d, d: sum.d * value.d }), { n: 0n, d: 1n });
      const score = rational(average.n, average.d * BigInt(scores.length));
      push(
        "goals",
        g.items.some((item) => item.uncertain) ? "provisional" : "available",
        score,
        g.items.slice(0, 6).flatMap((item, index) => [metric(`${item.name} · backed`, money(item.funded)), metric(`${item.name} · expected by now`, money(item.expected)), metric(`${item.name} · pace`, percent(scores[index]), "percent")]),
        `${g.items.length} scheduled goal${g.items.length === 1 ? "" : "s"}, weighted equally.${g.unscheduled.length ? ` ${g.unscheduled.length} goal(s) without a schedule are shown separately and not scored.` : ""}`,
      );
    }
    const result = composite(views.map((item) => ({ component: item.component, score: item.score })));
    return { views, result };
  }

  view(inputs: Inputs, scored: ReturnType<PulseService["score"]>) {
    const { views, result } = scored;
    return {
      methodology: PULSE_METHODOLOGY,
      period: { from: inputs.window.from, to: inputs.window.to, months: inputs.window.months },
      status: result.status,
      score: result.score ? fixed(result.score, 8) : null,
      displayScore: result.score ? fixed(result.score, 0) : null,
      band: pulseBand(result.score),
      coverage: result.coverage,
      missing: result.missing.map((component) => ({ component, label: labels[component], reason: views.find((item) => item.component === component)!.limitations })),
      components: views.map((item) => ({
        component: item.component,
        label: item.label,
        weight: item.weight,
        status: item.status,
        score: item.score ? fixed(item.score, 2) : null,
        contribution: result.contributions[item.component] ? fixed(result.contributions[item.component]!, 2) : null,
        metrics: item.metrics,
        method: item.method,
        limitations: item.limitations,
        actions: item.actions,
      })),
      notice: "Informational planning indicator from your own records. Not a credit score; not for lending, employment or insurance decisions.",
    };
  }

  async current(tx: Tx, owner: string) {
    const inputs = await this.inputs(tx, owner);
    const view = this.view(inputs, this.score(inputs));
    const revision = await this.store.revision(tx, owner);
    const latest = await tx.wellnessAssessment.findFirst({ where: { userId: owner }, orderBy: { createdAt: "desc" }, select: { id: true, financialRevision: true, createdAt: true, score: true, status: true } });
    return {
      ...view,
      revision,
      latestSaved: latest
        ? { id: latest.id, createdAt: latest.createdAt.toISOString(), status: latest.status, score: latest.score ? fixed(rational(BigInt(latest.score.mul(100000000).toFixed(0)), 100000000n), 2) : null, current: latest.financialRevision === revision }
        : null,
    };
  }

  /** Saves a snapshot; unchanged financial state returns the existing one. */
  async generate(tx: Tx, owner: string) {
    const preferences = await this.store.preferences(tx, owner);
    const inputs = await this.inputs(tx, owner);
    const view = this.view(inputs, this.score(inputs));
    const revision = await this.store.revision(tx, owner);
    if (!preferences.pulseHistory) return { ...view, saved: false, id: null, revision };
    const key = { userId: owner, periodTo: asDate(view.period.to), methodology: PULSE_METHODOLOGY, financialRevision: revision };
    const existing = await tx.wellnessAssessment.findUnique({ where: { userId_periodTo_methodology_financialRevision: key }, select: { id: true } });
    if (existing) return { ...view, saved: true, id: existing.id, created: false, revision };
    const assessmentId = randomUUID();
    const inserted = await tx.wellnessAssessment.createMany({
      data: [{ id: assessmentId, ...key, periodFrom: asDate(view.period.from), status: view.status, score: view.score, coverage: view.coverage }],
      skipDuplicates: true,
    });
    if (!inserted.count) {
      const winner = await tx.wellnessAssessment.findUniqueOrThrow({ where: { userId_periodTo_methodology_financialRevision: key }, select: { id: true } });
      return { ...view, saved: true, id: winner.id, created: false, revision };
    }
    await tx.wellnessComponent.createMany({
      data: view.components.map((item) => ({
        userId: owner,
        assessmentId,
        component: item.component,
        score: item.score,
        weight: item.weight,
        status: item.status,
        metrics: item.metrics,
        method: item.method,
        limitations: item.limitations,
      })),
    });
    // Earlier snapshots of the same period no longer reflect current records.
    await tx.wellnessAssessment.updateMany({
      where: { userId: owner, periodTo: key.periodTo, id: { not: assessmentId }, outdatedAt: null },
      data: { outdatedAt: new Date() },
    });
    return { ...view, saved: true, id: assessmentId, created: true, revision };
  }

  private stored(record: Prisma.WellnessAssessmentGetPayload<{ include: { components: true } }>) {
    return {
      id: record.id,
      methodology: record.methodology,
      period: { from: record.periodFrom.toISOString().slice(0, 10), to: record.periodTo.toISOString().slice(0, 10) },
      status: record.status,
      score: record.score?.toFixed(8) ?? null,
      displayScore: record.score ? record.score.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0) : null,
      coverage: record.coverage,
      outdated: Boolean(record.outdatedAt),
      createdAt: record.createdAt.toISOString(),
      components: record.components
        .sort((a, b) => pulseComponents.indexOf(a.component as PulseComponent) - pulseComponents.indexOf(b.component as PulseComponent))
        .map((item) => ({ component: item.component, label: labels[item.component as PulseComponent], weight: item.weight, status: item.status, score: item.score?.toFixed(2) ?? null, metrics: item.metrics, method: item.method, limitations: item.limitations })),
    };
  }

  async history(tx: Tx, owner: string) {
    const records = await tx.wellnessAssessment.findMany({ where: { userId: owner }, include: { components: true }, orderBy: { createdAt: "desc" }, take: 24 });
    return records.map((record) => this.stored(record));
  }

  async detail(tx: Tx, owner: string, assessmentId: string) {
    const record = await tx.wellnessAssessment.findFirst({ where: { userId: owner, id: assessmentId }, include: { components: true } });
    if (!record) throw new NotFoundException();
    return this.stored(record);
  }

  async compare(tx: Tx, owner: string, fromId: string, toId: string) {
    const [a, b] = await Promise.all([this.detail(tx, owner, fromId), this.detail(tx, owner, toId)]);
    const reasons = [
      ...(a.methodology !== b.methodology ? ["Different methodology versions."] : []),
      ...(a.status === "insufficient" || b.status === "insufficient" ? ["One assessment has no composite score."] : []),
      ...(a.coverage !== b.coverage ? [`Coverage differs (${a.coverage}% and ${b.coverage}%).`] : []),
    ];
    const components = pulseComponents.map((component) => {
      const left = a.components.find((item) => item.component === component);
      const right = b.components.find((item) => item.component === component);
      const comparable = Boolean(left?.score && right?.score);
      return {
        component,
        label: labels[component],
        from: left?.score ?? null,
        to: right?.score ?? null,
        change: comparable ? fixed(rational(BigInt(Math.round(Number(right!.score) * 100)) - BigInt(Math.round(Number(left!.score) * 100)), 100n), 2) : null,
      };
    });
    return {
      from: { id: a.id, createdAt: a.createdAt, score: a.score, status: a.status },
      to: { id: b.id, createdAt: b.createdAt, score: b.score, status: b.status },
      comparable: reasons.length === 0,
      reasons,
      change: reasons.length === 0 && a.score && b.score ? (Number(b.score) - Number(a.score)).toFixed(2) : null,
      components,
    };
  }

  /** Hypothetical changes scored by the same versioned rules; nothing is written. */
  async simulate(tx: Tx, owner: string, input: z.infer<typeof pulseSimulation>) {
    const inputs = await this.inputs(tx, owner);
    const base = this.score(inputs);
    const value = (field?: string) => (field ? toMinor(field) : 0n);
    const next: Inputs = structuredClone(inputs);
    const assumptions: string[] = [];
    const reduction = value(input.monthlyExpenseReduction);
    const income = value(input.monthlyIncomeIncrease);
    if (!("reason" in next.savings)) {
      next.savings.expenses -= reduction * BigInt(next.savings.months);
      next.savings.income += income * BigInt(next.savings.months);
    }
    if (!("reason" in next.spending)) {
      const lowered = next.spending.spent - reduction * BigInt(next.spending.periods);
      next.spending.spent = lowered;
    }
    if (!("reason" in next.debt)) {
      next.debt.income += income * BigInt(next.debt.months);
      const less = value(input.monthlyDebtServicingReduction) * BigInt(next.debt.months);
      next.debt.servicing = next.debt.servicing > less ? next.debt.servicing - less : 0n;
    }
    if (!("reason" in next.emergency)) {
      next.emergency.backed += value(input.emergencyReservation);
      next.emergency.reserved += value(input.emergencyReservation);
    }
    if (!("reason" in next.goals) && next.goals.items.length) {
      const share = value(input.goalReservation) / BigInt(next.goals.items.length);
      for (const item of next.goals.items) item.funded += share;
    }
    if (reduction) assumptions.push(`Net expenses ₹${money(reduction)} lower in every assessed month (savings and budget utilization).`);
    if (income) assumptions.push(`Recorded income ₹${money(income)} higher in every assessed month.`);
    if (input.monthlyDebtServicingReduction) assumptions.push(`Loan repayments ₹${input.monthlyDebtServicingReduction} lower in every assessed month (stated assumption; FINORA does not model loan terms).`);
    if (input.emergencyReservation) assumptions.push(`An extra ₹${input.emergencyReservation} fully backed in the emergency fund.`);
    if (input.goalReservation) assumptions.push(`An extra ₹${input.goalReservation} backed reservation split equally across scheduled goals.`);
    const hypothetical = this.score(next);
    const currentView = this.view(inputs, base);
    const nextView = this.view(next, hypothetical);
    return {
      hypothetical: true,
      assumptions,
      current: { status: currentView.status, score: currentView.score, displayScore: currentView.displayScore, coverage: currentView.coverage },
      scenario: { status: nextView.status, score: nextView.score, displayScore: nextView.displayScore, coverage: nextView.coverage },
      difference: currentView.score && nextView.score ? (Number(nextView.score) - Number(currentView.score)).toFixed(2) : null,
      components: currentView.components.map((item, index) => ({
        component: item.component,
        label: item.label,
        status: item.status,
        current: item.score,
        scenario: nextView.components[index].score,
        changed: item.score !== nextView.components[index].score,
      })),
      missing: nextView.missing,
      note: "Hypothetical only: no records, budgets, goals or reservations are changed. A higher Pulse is not more important than your actual circumstances.",
    };
  }

  async remove(tx: Tx, owner: string, assessmentId?: string) {
    const removed = await tx.wellnessAssessment.deleteMany({ where: { userId: owner, ...(assessmentId ? { id: assessmentId } : {}) } });
    if (assessmentId && !removed.count) throw new NotFoundException();
    return { deleted: removed.count };
  }
}
