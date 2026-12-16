import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { FinanceAnalytics } from "./analytics";
import { amount, day, decimal, id, label, minor, ratio } from "./domain";
import {
  addMonths,
  ceilDiv,
  daysInMonth,
  median,
  pace,
  rolloverChain,
  usage,
  type Rollover,
} from "./planning";
import { FinanceService, type Tx } from "./service";

export const monthField = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .transform((value) => value + "-01");
const thresholds = z
  .array(z.number().int().min(1).max(200))
  .max(5)
  .refine((values) => new Set(values).size === values.length);
const categoryLimit = z.strictObject({
  categoryId: id,
  limit: amount,
  rollover: z.enum(["none", "positive", "signed"]).default("none"),
  thresholds: thresholds.default([50, 80, 100]),
});
const configuration = {
  overall: amount,
  allowOverallocation: z.boolean().default(false),
  overallThresholds: thresholds.default([50, 80, 100]),
  categories: z
    .array(categoryLimit)
    .max(40)
    .refine(
      (items) => new Set(items.map((item) => item.categoryId)).size === items.length,
      "Each category may have one limit.",
    ),
};
export const budgetCreate = z.strictObject({
  name: label,
  recurrence: z.enum(["monthly", "once"]).default("monthly"),
  month: monthField,
  ...configuration,
});
export const budgetEdit = z
  .strictObject({
    expectedRevision: z.number().int().positive(),
    name: label.optional(),
    status: z.enum(["active", "paused"]).optional(),
    effectiveMonth: monthField.optional(),
    overall: amount.optional(),
    allowOverallocation: z.boolean().optional(),
    overallThresholds: thresholds.optional(),
    categories: configuration.categories.optional(),
  });
export const budgetArchive = z.strictObject({
  expectedRevision: z.number().int().positive(),
});
const change = z.strictObject({
  kind: z.enum(["set", "delta", "percent"]),
  value: z.string().regex(/^-?\d{1,14}(\.\d{1,2})?$/),
});
export const budgetSimulation = z.strictObject({
  month: monthField.optional(),
  overall: change.optional(),
  changes: z
    .array(change.extend({ categoryId: id }))
    .max(40)
    .default([]),
  moves: z
    .array(z.strictObject({ from: id, to: id, amount }))
    .max(20)
    .default([]),
});
export const templatePreview = z.strictObject({
  template: z.enum(["student", "professional", "general", "essentials", "custom"]),
  overall: amount,
});

type Plan = Prisma.BudgetPlanGetPayload<{
  include: { revisions: { include: { limits: true } } };
}>;
type Revision = Plan["revisions"][number];
type LimitConfig = z.output<typeof categoryLimit>;

const toMinor = (value: Prisma.Decimal | string) => minor(value.toString());

// Template shares in basis points of the overall spending limit. These are
// editable starting points, not recommendations.
const templates: Record<
  "student" | "professional" | "general" | "essentials",
  { label: string; shares: [string, number][] }
> = {
  student: {
    label: "Student starting point",
    shares: [
      ["Rent", 3500],
      ["Groceries", 2000],
      ["Transport", 1000],
      ["Education", 1000],
      ["Dining", 800],
      ["Entertainment", 500],
      ["Subscriptions", 300],
      ["Other expenses", 900],
    ],
  },
  professional: {
    label: "Young professional starting point",
    shares: [
      ["Rent", 3000],
      ["Groceries", 1500],
      ["Transport", 1000],
      ["Utilities", 800],
      ["Dining", 800],
      ["Shopping", 800],
      ["Entertainment", 600],
      ["Healthcare", 500],
      ["Other expenses", 1000],
    ],
  },
  general: {
    label: "General monthly starting point",
    shares: [
      ["Rent", 3000],
      ["Groceries", 1500],
      ["Transport", 1000],
      ["Utilities", 800],
      ["Dining", 700],
      ["Shopping", 700],
      ["Entertainment", 500],
      ["Healthcare", 500],
      ["Other expenses", 1300],
    ],
  },
  essentials: {
    label: "Essential-expense-focused starting point",
    shares: [
      ["Rent", 3500],
      ["Groceries", 2000],
      ["Utilities", 1000],
      ["Transport", 1000],
      ["Healthcare", 800],
      ["Insurance", 700],
      ["Other expenses", 1000],
    ],
  },
};

@Injectable()
export class BudgetService {
  constructor(
    private readonly finance: FinanceService,
    private readonly analytics: FinanceAnalytics,
  ) {}

  private async currentMonth(tx: Tx, owner: string) {
    const today = day(await this.finance.today(tx, owner));
    return { today, month: today.slice(0, 7) + "-01" };
  }

  async plan(tx: Tx, owner: string, planId: string): Promise<Plan> {
    const plan = await tx.budgetPlan.findFirst({
      where: { userId: owner, id: planId },
      include: {
        revisions: {
          include: { limits: true },
          orderBy: [{ effectiveMonth: "asc" }, { revision: "asc" }],
        },
      },
    });
    if (!plan) throw new NotFoundException();
    return plan;
  }

  /** Latest revision effective on or before the month. */
  configFor(plan: Plan, month: string): Revision | undefined {
    if (!this.covers(plan, month)) return undefined;
    let chosen: Revision | undefined;
    for (const revision of plan.revisions)
      if (day(revision.effectiveMonth) <= month) chosen = revision;
    return chosen;
  }

  covers(plan: Plan, month: string) {
    const start = day(plan.startMonth);
    const end = plan.endMonth ? day(plan.endMonth) : undefined;
    return (
      month >= start &&
      (!end || month <= end) &&
      (plan.recurrence === "monthly" || month === start)
    );
  }

  private async validateLimits(
    tx: Tx,
    owner: string,
    overall: string,
    limits: LimitConfig[],
    allowOverallocation: boolean,
  ) {
    if (limits.length) {
      const owned = await tx.financeCategory.findMany({
        where: {
          userId: owner,
          id: { in: limits.map((item) => item.categoryId) },
          classification: "expense",
          archivedAt: null,
        },
        select: { id: true },
      });
      if (owned.length !== limits.length)
        throw new BadRequestException(
          "Budget limits must use your active expense categories.",
        );
    }
    const total = limits.reduce((sum, item) => sum + minor(item.limit), 0n);
    if (total > minor(overall) && !allowOverallocation)
      throw new ConflictException(
        "Category limits exceed the overall limit. Confirm overallocation to save them.",
      );
  }

  async create(tx: Tx, owner: string, data: z.output<typeof budgetCreate>) {
    const { month: current } = await this.currentMonth(tx, owner);
    if (data.month < addMonths(current, -12) || data.month > addMonths(current, 24))
      throw new BadRequestException("Choose a month within the last year or the next two years.");
    await this.validateLimits(tx, owner, data.overall, data.categories, data.allowOverallocation);
    const plan = await tx.budgetPlan.create({
      data: {
        userId: owner,
        name: data.name,
        recurrence: data.recurrence,
        startMonth: new Date(data.month + "T00:00:00Z"),
        endMonth: data.recurrence === "once" ? new Date(data.month + "T00:00:00Z") : null,
      },
    });
    await this.writeRevision(tx, owner, plan.id, 1, data.month, data);
    await this.finance.audit(tx, owner, "budget.create", "budget_plan", plan.id);
    return this.view(await this.plan(tx, owner, plan.id));
  }

  private async writeRevision(
    tx: Tx,
    owner: string,
    planId: string,
    revision: number,
    month: string,
    data: {
      overall: string;
      allowOverallocation: boolean;
      overallThresholds: number[];
      categories: LimitConfig[];
    },
  ) {
    const row = await tx.budgetRevision.create({
      data: {
        userId: owner,
        planId,
        revision,
        effectiveMonth: new Date(month + "T00:00:00Z"),
        overallLimit: data.overall,
        allowOverallocation: data.allowOverallocation,
        overallThresholds: [...data.overallThresholds].sort((a, b) => a - b),
      },
    });
    if (data.categories.length)
      await tx.budgetRevisionLimit.createMany({
        data: data.categories.map((item) => ({
          userId: owner,
          revisionId: row.id,
          categoryId: item.categoryId,
          limitAmount: item.limit,
          rollover: item.rollover,
          thresholds: [...item.thresholds].sort((a, b) => a - b),
        })),
      });
  }

  async edit(
    tx: Tx,
    owner: string,
    planId: string,
    data: z.output<typeof budgetEdit>,
  ) {
    const plan = await this.plan(tx, owner, planId);
    if (plan.revision !== data.expectedRevision)
      throw new ConflictException("This budget changed since you loaded it. Reload and try again.");
    if (plan.status === "archived") throw new ConflictException("Archived budgets cannot be edited.");
    const { month: current } = await this.currentMonth(tx, owner);
    const configChange =
      data.overall !== undefined ||
      data.categories !== undefined ||
      data.allowOverallocation !== undefined ||
      data.overallThresholds !== undefined;
    if (configChange) {
      const start = day(plan.startMonth);
      const effective =
        plan.recurrence === "once"
          ? start
          : (data.effectiveMonth ?? (current > start ? current : start));
      // Past months keep the configuration they had; edits apply from the
      // current month (or a later one) onward.
      if (effective < start || (plan.recurrence === "monthly" && effective < current && effective !== start))
        throw new BadRequestException("Changes apply from the current month or a future month.");
      if (plan.recurrence === "once" && start < current)
        throw new BadRequestException("A completed one-time budget keeps its configuration.");
      const base = this.configFor(plan, effective) ?? plan.revisions.at(-1)!;
      const next = {
        overall: data.overall ?? decimal(toMinor(base.overallLimit)),
        allowOverallocation: data.allowOverallocation ?? base.allowOverallocation,
        overallThresholds: data.overallThresholds ?? base.overallThresholds,
        categories:
          data.categories ??
          base.limits.map((item) => ({
            categoryId: item.categoryId,
            limit: decimal(toMinor(item.limitAmount)),
            rollover: item.rollover as Rollover,
            thresholds: item.thresholds,
          })),
      };
      await this.validateLimits(tx, owner, next.overall, next.categories, next.allowOverallocation);
      const number = Math.max(...plan.revisions.map((item) => item.revision)) + 1;
      await this.writeRevision(tx, owner, plan.id, number, effective, next);
    }
    // The revision check above runs inside the owner's row lock; the guarded
    // update makes the optimistic check explicit as well.
    const updated = await tx.budgetPlan.updateMany({
      where: { userId: owner, id: plan.id, revision: data.expectedRevision },
      data: {
        revision: { increment: 1 },
        ...(data.name ? { name: data.name } : {}),
        ...(data.status ? { status: data.status } : {}),
      },
    });
    if (updated.count !== 1) throw new ConflictException();
    await this.finance.audit(tx, owner, "budget.edit", "budget_plan", plan.id);
    return this.view(await this.plan(tx, owner, plan.id));
  }

  async archive(tx: Tx, owner: string, planId: string, expectedRevision: number) {
    const plan = await this.plan(tx, owner, planId);
    if (plan.revision !== expectedRevision) throw new ConflictException("This budget changed since you loaded it.");
    const { month } = await this.currentMonth(tx, owner);
    const start = day(plan.startMonth);
    const end = plan.endMonth && day(plan.endMonth) < month ? day(plan.endMonth) : month < start ? start : month;
    await tx.budgetPlan.updateMany({
      where: { userId: owner, id: plan.id, revision: expectedRevision },
      data: { status: "archived", revision: { increment: 1 }, endMonth: new Date(end + "T00:00:00Z") },
    });
    await this.finance.audit(tx, owner, "budget.archive", "budget_plan", plan.id);
    return this.view(await this.plan(tx, owner, plan.id));
  }

  view(plan: Plan) {
    return {
      id: plan.id,
      name: plan.name,
      recurrence: plan.recurrence,
      status: plan.status,
      revision: plan.revision,
      startMonth: day(plan.startMonth),
      endMonth: plan.endMonth ? day(plan.endMonth) : null,
      revisions: plan.revisions.map((item) => ({
        revision: item.revision,
        effectiveMonth: day(item.effectiveMonth),
        createdAt: item.createdAt.toISOString(),
        overall: decimal(toMinor(item.overallLimit)),
        allowOverallocation: item.allowOverallocation,
        overallThresholds: item.overallThresholds,
        categories: item.limits.map((limit) => ({
          categoryId: limit.categoryId,
          limit: decimal(toMinor(limit.limitAmount)),
          rollover: limit.rollover,
          thresholds: limit.thresholds,
        })),
      })),
    };
  }

  async list(tx: Tx, owner: string) {
    const plans = await tx.budgetPlan.findMany({
      where: { userId: owner },
      include: { revisions: { include: { limits: true }, orderBy: [{ effectiveMonth: "asc" }, { revision: "asc" }] } },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
    const { month } = await this.currentMonth(tx, owner);
    return plans.map((plan) => ({ ...this.view(plan), coversCurrentMonth: Boolean(this.configFor(plan, month)) }));
  }

  /**
   * Budget periods for the requested months, computed from configuration and
   * the ledger. Carryover is derived on every read, so repeated reads never
   * duplicate it and late refunds or corrections are reflected automatically.
   */
  async periods(tx: Tx, owner: string, plan: Plan, months: string[]) {
    const { today, month: current } = await this.currentMonth(tx, owner);
    const wanted = months.filter((month) => this.configFor(plan, month));
    if (!wanted.length) return [];
    const last = wanted.reduce((a, b) => (a > b ? a : b));
    const earliest = addMonths(last, -120);
    const start = day(plan.startMonth) > earliest ? day(plan.startMonth) : earliest;
    const spending = await this.analytics.expensesByMonth(
      tx,
      owner,
      new Date(start + "T00:00:00Z"),
      new Date(addMonths(last, 1) + "T00:00:00Z"),
    );
    const categories = await tx.financeCategory.findMany({
      where: { userId: owner, classification: "expense" },
      select: { id: true, name: true, icon: true, colour: true, archivedAt: true },
    });
    const names = new Map(categories.map((item) => [item.id, item]));
    const spent = new Map<string, bigint>();
    for (const row of spending) spent.set(row.month + ":" + row.key, row.amount);
    const chainMonths: string[] = [];
    for (let m = start; m <= last; m = addMonths(m, 1)) chainMonths.push(m);
    const limitIds = new Set(plan.revisions.flatMap((item) => item.limits.map((limit) => limit.categoryId)));
    const chains = new Map(
      [...limitIds].map((categoryId) => [
        categoryId,
        new Map(
          rolloverChain(
            chainMonths.map((m) => {
              const config = this.configFor(plan, m);
              const limit = config?.limits.find((item) => item.categoryId === categoryId);
              return {
                month: m,
                base: limit ? toMinor(limit.limitAmount) : undefined,
                policy: limit?.rollover as Rollover | undefined,
                spent: spent.get(m + ":" + categoryId) ?? 0n,
                closed: m < current,
              };
            }),
          ).map((row) => [row.month, row]),
        ),
      ]),
    );
    return wanted.map((month) => {
      const config = this.configFor(plan, month)!;
      const monthRows = spending.filter((row) => row.month === month);
      const totalSpent = monthRows.reduce((sum, row) => sum + row.amount, 0n);
      const overallLimit = toMinor(config.overallLimit);
      const days = daysInMonth(month);
      const elapsed =
        month < current ? days : month > current ? 0 : Number(today.slice(8, 10));
      const categoryRows = config.limits.map((limit) => {
        const row = chains.get(limit.categoryId)!.get(month)!;
        const used = usage(row.available, row.spent);
        const info = names.get(limit.categoryId);
        const high = [...limit.thresholds].filter((t) => t < 100).at(-1) ?? 80;
        const status =
          row.spent > row.available
            ? "over"
            : used.utilization !== null && Number(used.utilization) >= high
              ? "approaching"
              : "within";
        return {
          categoryId: limit.categoryId,
          name: info?.name ?? "Category",
          icon: info?.icon ?? null,
          colour: info?.colour ?? null,
          archived: Boolean(info?.archivedAt),
          base: decimal(row.base),
          carryover: decimal(row.carry),
          effective: decimal(row.effective),
          available: decimal(row.available),
          deficit: decimal(row.deficit),
          spent: decimal(row.spent),
          remaining: decimal(row.available - row.spent),
          utilization: used.utilization,
          overspent: decimal(used.overspent),
          rollover: limit.rollover,
          thresholds: limit.thresholds,
          status,
          carriedFrom: row.carriedFrom
            ? {
                month: row.carriedFrom.month,
                remaining: decimal(row.carriedFrom.remaining),
                policy: row.carriedFrom.policy,
              }
            : null,
        };
      });
      const budgeted = new Set(config.limits.map((item) => item.categoryId));
      const unbudgeted = monthRows
        .filter((row) => !budgeted.has(row.key) && row.amount !== 0n)
        .map((row) => ({ categoryId: row.categoryId, name: row.name, spent: decimal(row.amount) }))
        .sort((a, b) => Number(minor(b.spent) - minor(a.spent)));
      const baseTotal = config.limits.reduce((sum, item) => sum + toMinor(item.limitAmount), 0n);
      const overall = usage(overallLimit, totalSpent);
      const timing = pace({ limit: overallLimit, spent: totalSpent, days, elapsed });
      return {
        plan: { id: plan.id, name: plan.name, status: plan.status, recurrence: plan.recurrence, revision: plan.revision },
        month,
        period: { start: month, end: addMonths(month, 1), endInclusive: month.slice(0, 8) + String(days).padStart(2, "0") },
        state: timing.state,
        configuration: {
          revision: config.revision,
          effectiveMonth: day(config.effectiveMonth),
          savedAt: config.createdAt.toISOString(),
          edited: plan.revisions.filter((item) => day(item.effectiveMonth) <= month).length > 1,
          original: (() => {
            const first = plan.revisions.find((item) => day(item.effectiveMonth) <= month)!;
            return { revision: first.revision, overall: decimal(toMinor(first.overallLimit)) };
          })(),
        },
        overall: {
          limit: decimal(overall.limit),
          spent: decimal(overall.spent),
          remaining: decimal(overall.remaining),
          utilization: overall.utilization,
          overspent: decimal(overall.overspent),
          thresholds: config.overallThresholds,
        },
        allocation: {
          categoryLimits: decimal(baseTotal),
          unallocated: decimal(overallLimit - baseTotal > 0n ? overallLimit - baseTotal : 0n),
          overallocated: decimal(baseTotal - overallLimit > 0n ? baseTotal - overallLimit : 0n),
          allowOverallocation: config.allowOverallocation,
        },
        categories: categoryRows,
        unbudgeted,
        pace: {
          state: timing.state,
          days: timing.days,
          elapsed: timing.elapsed,
          remainingDays: timing.remainingDays,
          expectedToDate: decimal(timing.expectedToDate),
          paceRatio: timing.paceRatio,
          projected: timing.projected === null ? null : decimal(timing.projected),
          projectedOverspend:
            timing.projected !== null && timing.projected > overallLimit
              ? decimal(timing.projected - overallLimit)
              : null,
          projectionNote: timing.projectionNote,
          dailyAllowance: timing.dailyAllowance === null ? null : decimal(timing.dailyAllowance),
          allowanceNote:
            "A planning allowance from remaining budget, not available cash. Check account balances before spending.",
        },
        source: "FINORA posted ledger",
      };
    });
  }

  async period(tx: Tx, owner: string, planId: string, month: string, evaluate = false) {
    const plan = await this.plan(tx, owner, planId);
    const [result] = await this.periods(tx, owner, plan, [month]);
    if (!result) throw new NotFoundException("This budget has no period for that month.");
    const alerts = evaluate ? await this.evaluateAlerts(tx, owner, plan, result) : [];
    return { ...result, alerts };
  }

  /**
   * One alert per plan, month, scope, kind and threshold. A refund that brings
   * spending back under a threshold does not remove the alert, and crossing the
   * same threshold again in the same month does not create another one.
   */
  async evaluateAlerts(
    tx: Tx,
    owner: string,
    plan: Plan,
    period: Awaited<ReturnType<BudgetService["periods"]>>[number],
  ) {
    if (plan.status === "active" && period.state === "current") {
      const rows: Prisma.BudgetAlertCreateManyInput[] = [];
      const add = (categoryId: string | null, kind: string, threshold: number | null) =>
        rows.push({
          userId: owner,
          planId: plan.id,
          month: new Date(period.month + "T00:00:00Z"),
          categoryId,
          kind,
          threshold,
          dedupeKey: [plan.id, period.month, categoryId ?? "overall", kind, threshold ?? "-"].join(":"),
        });
      const scopes = [
        {
          categoryId: null,
          limit: minor(period.overall.limit),
          spent: minor(period.overall.spent),
          utilization: period.overall.utilization,
          thresholds: period.overall.thresholds,
        },
        ...period.categories.map((item) => ({
          categoryId: item.categoryId,
          limit: minor(item.available),
          spent: minor(item.spent),
          utilization: item.utilization,
          thresholds: item.thresholds,
        })),
      ];
      for (const scope of scopes) {
        if (scope.utilization !== null)
          for (const threshold of scope.thresholds)
            if (minor(scope.utilization) >= BigInt(threshold) * 100n) add(scope.categoryId, "threshold", threshold);
        if (scope.spent > scope.limit && scope.limit >= 0n && scope.spent > 0n) add(scope.categoryId, "over", null);
      }
      if (period.pace.projectedOverspend && minor(period.overall.spent) <= minor(period.overall.limit))
        add(null, "projected", null);
      if (rows.length) await tx.budgetAlert.createMany({ data: rows, skipDuplicates: true });
    }
    return this.alerts(tx, owner, { planId: plan.id, month: period.month });
  }

  async alerts(tx: Tx, owner: string, filter: { planId?: string; month?: string; unread?: boolean } = {}) {
    const rows = await tx.budgetAlert.findMany({
      where: {
        userId: owner,
        ...(filter.planId ? { planId: filter.planId } : {}),
        ...(filter.month ? { month: new Date(filter.month + "T00:00:00Z") } : {}),
        ...(filter.unread ? { readAt: null, dismissedAt: null } : {}),
      },
      include: { category: { select: { name: true } }, plan: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      planId: row.planId,
      planName: row.plan.name,
      month: day(row.month),
      categoryId: row.categoryId,
      scope: row.category?.name ?? "Overall budget",
      kind: row.kind,
      threshold: row.threshold,
      createdAt: row.createdAt.toISOString(),
      read: Boolean(row.readAt),
      dismissed: Boolean(row.dismissedAt),
      message:
        row.kind === "over"
          ? `${row.category?.name ?? "Overall budget"} spending is above its limit.`
          : row.kind === "projected"
            ? "At the current pace, spending may exceed the overall limit this month."
            : `${row.category?.name ?? "Overall budget"} reached ${row.threshold}% of its limit.`,
    }));
  }

  async markAlert(tx: Tx, owner: string, alertId: string, action: "read" | "dismiss") {
    const updated = await tx.budgetAlert.updateMany({
      where: { userId: owner, id: alertId },
      data: action === "read" ? { readAt: new Date() } : { dismissedAt: new Date(), readAt: new Date() },
    });
    if (!updated.count) throw new NotFoundException();
    return { id: alertId, [action === "read" ? "read" : "dismissed"]: true };
  }

  async history(tx: Tx, owner: string, planId: string, count: number) {
    const plan = await this.plan(tx, owner, planId);
    const { month } = await this.currentMonth(tx, owner);
    const months = Array.from({ length: count }, (_, n) => addMonths(month, -n)).reverse();
    const periods = await this.periods(tx, owner, plan, months);
    return {
      plan: this.view(plan),
      months: periods.map((item) => ({
        month: item.month,
        state: item.state,
        limit: item.overall.limit,
        spent: item.overall.spent,
        remaining: item.overall.remaining,
        utilization: item.overall.utilization,
        withinBudget: minor(item.overall.spent) <= minor(item.overall.limit),
        configurationRevision: item.configuration.revision,
        categories: item.categories.map((row) => ({
          categoryId: row.categoryId,
          name: row.name,
          base: row.base,
          carryover: row.carryover,
          effective: row.effective,
          spent: row.spent,
          remaining: row.remaining,
          utilization: row.utilization,
          rollover: row.rollover,
          carriedFrom: row.carriedFrom,
        })),
      })),
      note: "Months without a budget are omitted rather than shown as zero.",
    };
  }

  /** Activity coverage: months with at least one posted journal. */
  private async activeMonths(tx: Tx, owner: string, from: string, until: string) {
    const rows = await tx.$queryRaw<{ month: Date }[]>`
      SELECT DISTINCT date_trunc('month', effective_date)::date AS month
      FROM journal_transactions
      WHERE user_id=${owner}::uuid AND effective_date >= ${from}::date AND effective_date < ${until}::date
        AND kind <> 'opening'`;
    return new Set(rows.map((row) => day(row.month)));
  }

  /**
   * Deterministic suggestion: the median of each category's monthly net
   * spending across complete months that have recorded activity, rounded up
   * to the next ₹100. Requires at least three such months.
   */
  async suggestions(tx: Tx, owner: string, lookback = 6) {
    const { month } = await this.currentMonth(tx, owner);
    const from = addMonths(month, -lookback);
    const active = await this.activeMonths(tx, owner, from, month);
    const months = [...active].sort();
    const basis = { from, to: addMonths(month, -1), monthsAnalysed: lookback, monthsWithData: months.length };
    if (months.length < 3)
      return {
        status: "insufficient_history" as const,
        basis,
        message:
          "FINORA needs at least three complete months with recorded activity to suggest limits. Start from a labelled template or enter your own amounts.",
        categories: [],
        overall: null,
        income: null,
      };
    const spending = await this.analytics.expensesByMonth(
      tx,
      owner,
      new Date(from + "T00:00:00Z"),
      new Date(month + "T00:00:00Z"),
    );
    const income = await this.analytics.incomeByMonth(
      tx,
      owner,
      new Date(from + "T00:00:00Z"),
      new Date(month + "T00:00:00Z"),
    );
    const byCategory = new Map<string, { name: string; categoryId: string | null; archived: boolean; values: Map<string, bigint> }>();
    for (const row of spending) {
      if (!active.has(row.month)) continue;
      const entry = byCategory.get(row.key) ?? { name: row.name, categoryId: row.categoryId, archived: row.archived, values: new Map() };
      entry.values.set(row.month, row.amount);
      byCategory.set(row.key, entry);
    }
    const categories = [...byCategory.values()]
      .filter((entry) => entry.categoryId && !entry.archived)
      .map((entry) => {
        const values = months.map((m) => entry.values.get(m) ?? 0n);
        const middle = median(values) ?? 0n;
        const suggested = middle > 0n ? ceilDiv(middle, 10000n) * 10000n : 0n;
        return {
          categoryId: entry.categoryId!,
          name: entry.name,
          median: decimal(middle),
          suggested: decimal(suggested),
          monthly: months.map((m) => ({ month: m, spent: decimal(entry.values.get(m) ?? 0n) })),
        };
      })
      .filter((entry) => minor(entry.suggested) > 0n)
      .sort((a, b) => Number(minor(b.suggested) - minor(a.suggested)));
    const overall = categories.reduce((sum, item) => sum + minor(item.suggested), 0n);
    const incomeMedian = median(months.map((m) => income.get(m) ?? 0n));
    return {
      status: "suggested" as const,
      basis,
      method:
        "Median monthly net spending per category over complete months with recorded activity, rounded up to the next ₹100. The overall limit is the sum of category suggestions.",
      assumptions: [
        "Past spending is a guide, not a forecast.",
        "Months without any recorded activity are excluded instead of being treated as zero spending.",
        "Income is shown for context only and is not assumed to recur.",
        "FINORA does not classify expenses as essential; confirm that yourself.",
      ],
      categories,
      overall: decimal(overall),
      income: incomeMedian === null ? null : { medianMonthly: decimal(incomeMedian), recurring: "not assumed" },
    };
  }

  async templatePreview(tx: Tx, owner: string, data: z.output<typeof templatePreview>) {
    const overall = minor(data.overall);
    if (data.template === "custom")
      return { template: "custom", label: "Custom budget", overall: decimal(overall), categories: [], note: "Add your own category limits." };
    const template = templates[data.template];
    const categories = await tx.financeCategory.findMany({
      where: { userId: owner, classification: "expense", archivedAt: null },
      select: { id: true, name: true },
    });
    const byName = new Map(categories.map((item) => [item.name, item.id]));
    const shares = template.shares.filter(([name]) => byName.has(name));
    const weight = shares.reduce((sum, [, share]) => sum + BigInt(share), 0n);
    let assigned = 0n;
    const rows = shares.map(([name, share], index) => {
      const value =
        index === shares.length - 1
          ? (overall * weight) / 10000n - assigned
          : (overall * BigInt(share)) / 10000n;
      assigned += value;
      return { categoryId: byName.get(name)!, name, limit: decimal(value), share: ratio(BigInt(share), 100n) };
    });
    return {
      template: data.template,
      label: template.label,
      overall: decimal(overall),
      categories: rows,
      note: "A starting point to edit, not a recommendation. Shares are of your overall spending limit; change any amount before saving.",
    };
  }

  /**
   * Hypothetical budget adjustment against the configuration in effect for the
   * month. Nothing is saved; the returned proposal must be applied through an
   * explicit edit carrying the plan revision it was based on.
   */
  async simulate(tx: Tx, owner: string, planId: string, data: z.output<typeof budgetSimulation>) {
    const plan = await this.plan(tx, owner, planId);
    const { month: current } = await this.currentMonth(tx, owner);
    const month = data.month ?? current;
    const [period] = await this.periods(tx, owner, plan, [month]);
    if (!period) throw new NotFoundException("This budget has no period for that month.");
    const apply = (value: bigint, item: z.output<typeof change>) => {
      const amountValue = minor(item.value);
      const next =
        item.kind === "set"
          ? amountValue
          : item.kind === "delta"
            ? value + amountValue
            : value + (value * amountValue + (amountValue < 0n ? -5000n : 5000n)) / 10000n;
      if (next < 0n) throw new BadRequestException("A limit cannot become negative.");
      return next;
    };
    const limits = new Map(period.categories.map((item) => [item.categoryId, minor(item.base)]));
    for (const item of data.changes) {
      if (!limits.has(item.categoryId)) throw new BadRequestException("Only budgeted categories can be adjusted.");
      limits.set(item.categoryId, apply(limits.get(item.categoryId)!, item));
    }
    for (const move of data.moves) {
      if (!limits.has(move.from) || !limits.has(move.to) || move.from === move.to)
        throw new BadRequestException("Moves must be between two budgeted categories.");
      const value = minor(move.amount);
      if (limits.get(move.from)! < value) throw new BadRequestException("A move cannot exceed the source limit.");
      limits.set(move.from, limits.get(move.from)! - value);
      limits.set(move.to, limits.get(move.to)! + value);
    }
    const overallBefore = minor(period.overall.limit);
    const overallAfter = data.overall ? apply(overallBefore, data.overall) : overallBefore;
    const totalAfter = [...limits.values()].reduce((sum, value) => sum + value, 0n);
    const rows = period.categories.map((item) => {
      const before = minor(item.base);
      const after = limits.get(item.categoryId)!;
      const effectiveAfter = after + minor(item.carryover);
      return {
        categoryId: item.categoryId,
        name: item.name,
        current: decimal(before),
        proposed: decimal(after),
        difference: decimal(after - before),
        spent: item.spent,
        remainingCurrent: item.remaining,
        remainingProposed: decimal((effectiveAfter > 0n ? effectiveAfter : 0n) - minor(item.spent)),
      };
    });
    return {
      hypothetical: true,
      basedOn: { planId: plan.id, revision: plan.revision, month },
      overall: {
        current: decimal(overallBefore),
        proposed: decimal(overallAfter),
        difference: decimal(overallAfter - overallBefore),
        spent: period.overall.spent,
        remainingProposed: decimal(overallAfter - minor(period.overall.spent)),
      },
      categories: rows,
      allocation: {
        categoryLimits: decimal(totalAfter),
        overallocated: decimal(totalAfter > overallAfter ? totalAfter - overallAfter : 0n),
        unallocated: decimal(overallAfter > totalAfter ? overallAfter - totalAfter : 0n),
      },
      assumptions: [
        "Uses spending already posted this month; future spending is not predicted.",
        "Carryover in effect for the month is kept unchanged.",
        "Nothing changes until you review and confirm the proposal.",
      ],
      proposal: {
        expectedRevision: plan.revision,
        effectiveMonth: month.slice(0, 7),
        overall: decimal(overallAfter),
        allowOverallocation: totalAfter > overallAfter,
        categories: period.categories.map((item) => ({
          categoryId: item.categoryId,
          limit: decimal(limits.get(item.categoryId)!),
          rollover: item.rollover,
          thresholds: item.thresholds,
        })),
      },
    };
  }

  /** Current-month overview for every plan covering it (dashboard and Companion). */
  async current(tx: Tx, owner: string, month?: string, evaluate = false) {
    const { month: current } = await this.currentMonth(tx, owner);
    const target = month ?? current;
    const plans = await tx.budgetPlan.findMany({
      where: { userId: owner, status: { not: "archived" } },
      include: { revisions: { include: { limits: true }, orderBy: [{ effectiveMonth: "asc" }, { revision: "asc" }] } },
      orderBy: { createdAt: "asc" },
    });
    const result = [];
    for (const plan of plans) {
      const [period] = await this.periods(tx, owner, plan, [target]);
      if (!period) continue;
      // Reading the current month records any newly crossed thresholds once.
      if (evaluate && target === current) await this.evaluateAlerts(tx, owner, plan, period);
      result.push(period);
    }
    return result;
  }
}

