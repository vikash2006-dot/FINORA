import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { FinanceAnalytics } from "./analytics";
import { amount, cashKinds, date, day, decimal, id, label, minor, note, ratio } from "./domain";
import {
  addMonths,
  contributionDate,
  contributionsNeeded,
  emergencyFund,
  expenseReduction,
  goalProgress,
  median,
  multiGoal,
  opportunitiesUntil,
  requiredContribution,
  savingsProjection,
} from "./planning";
import { FinanceService, type Tx } from "./service";
import { normalized, type Interval } from "../intelligence/math";

const max0 = (value: bigint) => (value > 0n ? value : 0n);

const goalCategory = z.enum([
  "emergency",
  "electronics",
  "education",
  "travel",
  "vehicle",
  "home",
  "family",
  "savings",
  "custom",
]);
const priority = z.enum(["high", "medium", "low"]);
const emergencyPlan = z.strictObject({
  essentialMonthly: amount,
  coverageMonths: z.number().int().min(1).max(24),
  source: z.enum(["entered", "ledger_categories"]),
  categoryIds: z.array(id).max(20).default([]),
});
export const goalCreate = z
  .strictObject({
    name: label,
    category: goalCategory,
    target: amount.optional(),
    targetDate: date.optional(),
    priority: priority.default("medium"),
    monthlyContribution: amount.optional(),
    emergency: emergencyPlan.optional(),
  })
  .refine((value) => (value.category === "emergency") === Boolean(value.emergency), {
    message: "Emergency funds need an essential-expense plan; other goals must not have one.",
  })
  .refine((value) => Boolean(value.target) !== Boolean(value.emergency), {
    message: "Give a target amount, or an emergency plan that derives it.",
  });
export const goalEdit = z.strictObject({
  expectedRevision: z.number().int().positive(),
  name: label.optional(),
  target: amount.optional(),
  targetDate: date.nullable().optional(),
  priority: priority.optional(),
  monthlyContribution: amount.nullable().optional(),
  emergency: emergencyPlan.optional(),
  status: z.enum(["active", "paused", "completed"]).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
export const goalClose = z.strictObject({
  expectedRevision: z.number().int().positive(),
  status: z.enum(["archived", "cancelled"]),
  /** Closing releases this goal's reservations; the user must confirm it. */
  releaseAllocations: z.literal(true),
});
export const allocation = z.strictObject({
  accountId: id,
  amount,
  linkedTransactionId: id.optional(),
  note: note.optional(),
});
export const release = z.strictObject({ accountId: id, amount, note: note.optional() });
export const projection = z.strictObject({
  initial: amount.default("0"),
  monthly: amount,
  months: z.number().int().min(1).max(120),
  target: amount.optional(),
});
export const reduction = z.strictObject({
  categoryIds: z.array(id).min(1).max(20),
  percent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/),
  lookbackMonths: z.number().int().min(3).max(12).default(6),
  goalId: id.optional(),
  // Recurring payments the person would also stop (hypothetically).
  stopRecurringIds: z.array(id).max(20).optional(),
  // How a stopped payment inside a reduced category is treated. "ask" returns
  // both defined options instead of a total, so nothing is counted twice.
  overlap: z.enum(["ask", "within_cut", "excluding_cut"]).default("ask"),
});
export const capacity = z.strictObject({
  capacity: amount,
  contributions: z
    .array(z.strictObject({ goalId: id, amount }))
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((item) => item.goalId)).size === items.length),
});
export const essentials = z.strictObject({
  categoryIds: z.array(id).min(1).max(20),
  lookbackMonths: z.number().int().min(3).max(12).default(6),
  coverageMonths: z.number().int().min(1).max(24).default(6),
});

type Goal = Prisma.GoalGetPayload<{ include: { allocations: true; milestones: true } }>;
const toMinor = (value: Prisma.Decimal | string) => minor(value.toString());
const open = ["active", "paused", "completed"];

@Injectable()
export class GoalService {
  constructor(
    private readonly finance: FinanceService,
    private readonly analytics: FinanceAnalytics,
  ) {}

  private async today(tx: Tx, owner: string) {
    return day(await this.finance.today(tx, owner));
  }

  private allocated(goal: Goal, accountId?: string) {
    return goal.allocations
      .filter((item) => !accountId || item.accountId === accountId)
      .reduce((sum, item) => sum + (item.kind === "allocate" ? 1n : -1n) * toMinor(item.amount), 0n);
  }

  private async goals(tx: Tx, owner: string, where: Prisma.GoalWhereInput = {}) {
    return tx.goal.findMany({
      where: { userId: owner, ...where },
      include: { allocations: { orderBy: { createdAt: "asc" } }, milestones: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
  }

  async goal(tx: Tx, owner: string, goalId: string) {
    const [goal] = await this.goals(tx, owner, { id: goalId });
    if (!goal) throw new NotFoundException();
    return goal;
  }

  /**
   * Liquid funding accounts with their ledger balance and active planning
   * reservations. Reservations never change balances or net worth.
   */
  async funding(tx: Tx, owner: string) {
    const today = await this.today(tx, owner);
    const accounts = await tx.ledgerAccount.findMany({
      where: { userId: owner, classification: "asset", kind: { in: [...cashKinds] } },
      select: { id: true, name: true, kind: true, archivedAt: true },
      orderBy: { name: "asc" },
    });
    const balances = await this.finance.balances(tx, owner, new Date(today + "T00:00:00Z"));
    const rows = await tx.$queryRaw<{ accountId: string; amount: Prisma.Decimal }[]>`
      SELECT a.account_id::text AS "accountId",
        sum(CASE a.kind WHEN 'allocate' THEN a.amount ELSE -a.amount END) AS amount
      FROM goal_allocation_events a
      JOIN goals g ON g.id = a.goal_id AND g.user_id = a.user_id
      WHERE a.user_id = ${owner}::uuid AND g.status IN ('active', 'paused', 'completed')
      GROUP BY 1`;
    const reserved = new Map(rows.map((row) => [row.accountId, toMinor(row.amount)]));
    const items = accounts
      .map((account) => {
        const balance = balances.get(account.id) ?? 0n;
        const allocated = reserved.get(account.id) ?? 0n;
        const positive = balance > 0n ? balance : 0n;
        return {
          id: account.id,
          name: account.name,
          kind: account.kind,
          archived: Boolean(account.archivedAt),
          balance,
          allocated,
          unallocated: positive > allocated ? positive - allocated : 0n,
          shortfall: allocated > positive ? allocated - positive : 0n,
        };
      })
      .filter((item) => !item.archived || item.allocated !== 0n);
    return { asOf: today, items };
  }

  private fundingView(funding: Awaited<ReturnType<GoalService["funding"]>>) {
    const sum = (key: "balance" | "allocated" | "unallocated" | "shortfall") =>
      funding.items.reduce((total, item) => total + item[key], 0n);
    return {
      asOf: funding.asOf,
      accounts: funding.items.map((item) => ({
        ...item,
        balance: decimal(item.balance),
        allocated: decimal(item.allocated),
        unallocated: decimal(item.unallocated),
        shortfall: decimal(item.shortfall),
      })),
      totals: {
        balance: decimal(sum("balance")),
        allocated: decimal(sum("allocated")),
        unallocated: decimal(sum("unallocated")),
        shortfall: decimal(sum("shortfall")),
      },
      note: "Allocations are planning reservations. They do not move money or change balances or net worth.",
    };
  }

  async view(tx: Tx, owner: string, goal: Goal, today?: string, funding?: Awaited<ReturnType<GoalService["funding"]>>) {
    const now = today ?? (await this.today(tx, owner));
    const target = toMinor(goal.targetAmount);
    const allocated = this.allocated(goal);
    const progress = goalProgress(target, allocated);
    const monthly = goal.monthlyContribution ? toMinor(goal.monthlyContribution) : null;
    const months = monthly === null ? null : contributionsNeeded(progress.remaining, monthly);
    const targetDate = goal.targetDate ? day(goal.targetDate) : null;
    const opportunities = targetDate ? opportunitiesUntil(now, targetDate) : null;
    const required = opportunities === null ? null : requiredContribution(progress.remaining, opportunities);
    const accounts = [...new Set(goal.allocations.map((item) => item.accountId))]
      .map((accountId) => ({ accountId, allocated: this.allocated(goal, accountId) }))
      .filter((item) => item.allocated !== 0n);
    const shortfall = funding
      ? accounts.some((item) => (funding.items.find((row) => row.id === item.accountId)?.shortfall ?? 0n) > 0n)
      : false;
    const estimate =
      months === null || months === 0n || months > 600n ? null : contributionDate(now, Number(months));
    const plan = goal.plan as { essentialMonthly?: string; coverageMonths?: number; source?: string; categoryIds?: string[] };
    return {
      id: goal.id,
      name: goal.name,
      category: goal.category,
      priority: goal.priority,
      status: goal.status,
      revision: goal.revision,
      sortOrder: goal.sortOrder,
      target: decimal(target),
      targetDate,
      allocated: decimal(allocated),
      remaining: decimal(progress.remaining),
      progress: progress.progress,
      reached: progress.reached,
      monthlyContribution: monthly === null ? null : decimal(monthly),
      milestones: goal.milestones
        .map((item) => ({ threshold: item.threshold, achievedAt: item.achievedAt.toISOString() }))
        .sort((a, b) => a.threshold - b.threshold),
      accounts: accounts.map((item) => ({
        accountId: item.accountId,
        name: funding?.items.find((row) => row.id === item.accountId)?.name ?? null,
        allocated: decimal(item.allocated),
      })),
      fundingShortfall: shortfall,
      plan: {
        contributionsNeeded: months === null ? null : Number(months),
        estimatedCompletion: progress.reached ? now : estimate,
        estimateNote:
          monthly === null || monthly === 0n
            ? "No completion date without a positive monthly contribution."
            : "Assumes the planned contribution is reserved on the first day of each month. No investment returns are assumed.",
        contributionOpportunities: opportunities,
        requiredMonthly: required === null ? null : decimal(required),
        additionalMonthlyNeeded:
          required !== null && monthly !== null && required > monthly ? decimal(required - monthly) : required !== null && monthly === null ? decimal(required) : "0.00",
        targetDateStatus:
          targetDate === null
            ? "no_target_date"
            : progress.reached
              ? "reached"
              : opportunities === 0
                ? "no_contribution_opportunities"
                : monthly !== null && required !== null && monthly >= required
                  ? "on_track"
                  : "needs_more",
      },
      ...(goal.category === "emergency" && plan.essentialMonthly
        ? {
            emergency: (() => {
              const backed = accounts.reduce((sum, item) => {
                const row = funding?.items.find((account) => account.id === item.accountId);
                const positive = row && row.balance > 0n ? row.balance : 0n;
                const share = row && row.allocated > 0n && positive < row.allocated ? (positive * item.allocated) / row.allocated : item.allocated;
                return sum + share;
              }, 0n);
              const fund = emergencyFund({
                essentialMonthly: minor(plan.essentialMonthly),
                coverageMonths: plan.coverageMonths ?? 6,
                allocated,
                backed,
                monthly: monthly ?? undefined,
              });
              return {
                essentialMonthly: plan.essentialMonthly,
                coverageMonths: plan.coverageMonths,
                source: plan.source === "ledger_categories" ? "Median of selected ledger categories" : "Entered by you",
                coverage: fund.coverageMonths,
                backedCoverage: fund.backedCoverageMonths,
                fullyBacked: fund.fullyBacked,
              };
            })(),
          }
        : {}),
    };
  }

  async list(tx: Tx, owner: string, includeClosed = false) {
    const today = await this.today(tx, owner);
    const funding = await this.funding(tx, owner);
    const goals = await this.goals(tx, owner, includeClosed ? {} : { status: { in: open } });
    return {
      goals: await Promise.all(goals.map((goal) => this.view(tx, owner, goal, today, funding))),
      funding: this.fundingView(funding),
    };
  }

  async detail(tx: Tx, owner: string, goalId: string) {
    const goal = await this.goal(tx, owner, goalId);
    const funding = await this.funding(tx, owner);
    const view = await this.view(tx, owner, goal, undefined, funding);
    return {
      ...view,
      events: goal.allocations
        .slice(-50)
        .reverse()
        .map((item) => ({
          id: item.id,
          kind: item.kind,
          accountId: item.accountId,
          amount: decimal(toMinor(item.amount)),
          linkedTransactionId: item.linkedJournalId,
          note: item.note,
          createdAt: item.createdAt.toISOString(),
        })),
      funding: this.fundingView(funding),
    };
  }

  private target(data: { target?: string; emergency?: z.output<typeof emergencyPlan> }) {
    if (data.emergency) {
      const value = minor(data.emergency.essentialMonthly) * BigInt(data.emergency.coverageMonths);
      if (value <= 0n) throw new BadRequestException("Essential monthly expenses must be positive.");
      return decimal(value);
    }
    if (!data.target || minor(data.target) <= 0n) throw new BadRequestException("Target must be positive.");
    return data.target;
  }

  private async validateEmergency(tx: Tx, owner: string, plan?: z.output<typeof emergencyPlan>) {
    if (!plan?.categoryIds.length) return;
    const count = await tx.financeCategory.count({
      where: { userId: owner, id: { in: plan.categoryIds }, classification: "expense" },
    });
    if (count !== plan.categoryIds.length) throw new BadRequestException("Use your own expense categories.");
  }

  async create(tx: Tx, owner: string, data: z.output<typeof goalCreate>) {
    const today = await this.today(tx, owner);
    if (data.targetDate && day(data.targetDate) <= today) throw new BadRequestException("Target dates must be in the future.");
    await this.validateEmergency(tx, owner, data.emergency);
    if (data.category === "emergency") {
      const existing = await tx.goal.count({ where: { userId: owner, category: "emergency", status: { in: open } } });
      if (existing) throw new ConflictException("You already have an emergency fund goal.");
    }
    const goal = await tx.goal.create({
      data: {
        userId: owner,
        name: data.name,
        category: data.category,
        targetAmount: this.target(data),
        targetDate: data.targetDate ?? null,
        priority: data.priority,
        monthlyContribution: data.monthlyContribution ?? null,
        plan: data.emergency ?? {},
        sortOrder: await tx.goal.count({ where: { userId: owner } }),
      },
    });
    await this.finance.audit(tx, owner, "goal.create", "goal", goal.id);
    return this.detail(tx, owner, goal.id);
  }

  async edit(tx: Tx, owner: string, goalId: string, data: z.output<typeof goalEdit>) {
    const goal = await this.goal(tx, owner, goalId);
    if (goal.revision !== data.expectedRevision) throw new ConflictException("This goal changed since you loaded it.");
    if (!open.includes(goal.status)) throw new ConflictException("Closed goals cannot be edited.");
    const today = await this.today(tx, owner);
    if (data.targetDate && day(data.targetDate) <= today) throw new BadRequestException("Target dates must be in the future.");
    if (data.emergency && goal.category !== "emergency") throw new BadRequestException("Only emergency funds have an essential-expense plan.");
    if (data.target && goal.category === "emergency") throw new BadRequestException("Change the emergency plan to change its target.");
    await this.validateEmergency(tx, owner, data.emergency);
    const target = data.emergency ? this.target({ emergency: data.emergency }) : data.target;
    if (data.status === "completed" && this.allocated(goal) < toMinor(target ?? goal.targetAmount))
      throw new ConflictException("A goal can be marked completed once its target is reserved.");
    const updated = await tx.goal.updateMany({
      where: { userId: owner, id: goal.id, revision: data.expectedRevision },
      data: {
        revision: { increment: 1 },
        ...(data.name ? { name: data.name } : {}),
        ...(target ? { targetAmount: target } : {}),
        ...(data.targetDate !== undefined ? { targetDate: data.targetDate } : {}),
        ...(data.priority ? { priority: data.priority } : {}),
        ...(data.monthlyContribution !== undefined ? { monthlyContribution: data.monthlyContribution } : {}),
        ...(data.emergency ? { plan: data.emergency } : {}),
        ...(data.status ? { status: data.status } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
      },
    });
    if (updated.count !== 1) throw new ConflictException();
    await this.milestones(tx, owner, goal.id);
    await this.finance.audit(tx, owner, "goal.edit", "goal", goal.id);
    return this.detail(tx, owner, goal.id);
  }

  async close(tx: Tx, owner: string, goalId: string, data: z.output<typeof goalClose>) {
    const goal = await this.goal(tx, owner, goalId);
    if (goal.revision !== data.expectedRevision) throw new ConflictException("This goal changed since you loaded it.");
    if (!open.includes(goal.status)) throw new ConflictException("This goal is already closed.");
    const byAccount = [...new Set(goal.allocations.map((item) => item.accountId))]
      .map((accountId) => ({ accountId, amount: this.allocated(goal, accountId) }))
      .filter((item) => item.amount > 0n);
    if (byAccount.length)
      await tx.goalAllocationEvent.createMany({
        data: byAccount.map((item) => ({
          userId: owner,
          goalId: goal.id,
          accountId: item.accountId,
          kind: "release",
          amount: decimal(item.amount),
          note: "Released when the goal was " + data.status,
        })),
      });
    await tx.goal.updateMany({
      where: { userId: owner, id: goal.id, revision: data.expectedRevision },
      data: { status: data.status, revision: { increment: 1 } },
    });
    await this.finance.audit(tx, owner, "goal." + data.status, "goal", goal.id);
    return this.detail(tx, owner, goal.id);
  }

  private async fundingAccount(tx: Tx, owner: string, accountId: string) {
    const account = await tx.ledgerAccount.findFirst({
      where: { userId: owner, id: accountId, classification: "asset", kind: { in: [...cashKinds] } },
    });
    if (!account) throw new BadRequestException("Allocate from one of your savings, current, cash or wallet accounts.");
    return account;
  }

  /**
   * Reserves part of an account's balance for a goal. Runs inside the owner's
   * row lock, so concurrent allocations are checked one after another and can
   * never reserve more than the unallocated balance.
   */
  async allocate(tx: Tx, owner: string, goalId: string, data: z.output<typeof allocation>) {
    const goal = await this.goal(tx, owner, goalId);
    if (goal.status !== "active") throw new ConflictException("Only active goals accept allocations.");
    const account = await this.fundingAccount(tx, owner, data.accountId);
    if (account.archivedAt) throw new BadRequestException("Archived accounts cannot fund goals.");
    if (data.linkedTransactionId) {
      const journal = await tx.financialJournal.findFirst({
        where: { userId: owner, id: data.linkedTransactionId, entries: { some: { ledgerAccountId: account.id, direction: "debit" } } },
        select: { id: true },
      });
      if (!journal) throw new BadRequestException("Link a transaction that paid into this account.");
    }
    const value = minor(data.amount);
    if (value <= 0n) throw new BadRequestException("Amount must be positive.");
    const funding = await this.funding(tx, owner);
    const row = funding.items.find((item) => item.id === account.id)!;
    if (value > row.unallocated)
      throw new ConflictException(
        `Only ₹${decimal(row.unallocated)} of this account is unallocated.`,
      );
    const remaining = toMinor(goal.targetAmount) - this.allocated(goal);
    if (value > remaining) throw new ConflictException(`This goal needs only ₹${decimal(remaining > 0n ? remaining : 0n)} more.`);
    const event = await tx.goalAllocationEvent.create({
      data: {
        userId: owner,
        goalId: goal.id,
        accountId: account.id,
        kind: "allocate",
        amount: data.amount,
        linkedJournalId: data.linkedTransactionId ?? null,
        note: data.note ?? null,
      },
    });
    const reached = await this.milestones(tx, owner, goal.id);
    await this.finance.audit(tx, owner, "goal.allocate", "goal_allocation_event", event.id);
    return { eventId: event.id, newMilestones: reached, goal: await this.detail(tx, owner, goal.id) };
  }

  async release(tx: Tx, owner: string, goalId: string, data: z.output<typeof release>) {
    const goal = await this.goal(tx, owner, goalId);
    if (!open.includes(goal.status)) throw new ConflictException("This goal is closed.");
    await this.fundingAccount(tx, owner, data.accountId);
    const value = minor(data.amount);
    const held = this.allocated(goal, data.accountId);
    if (value <= 0n || value > held)
      throw new ConflictException(`This goal holds ₹${decimal(held)} in that account.`);
    const event = await tx.goalAllocationEvent.create({
      data: { userId: owner, goalId: goal.id, accountId: data.accountId, kind: "release", amount: data.amount, note: data.note ?? null },
    });
    await this.finance.audit(tx, owner, "goal.release", "goal_allocation_event", event.id);
    return { eventId: event.id, goal: await this.detail(tx, owner, goal.id) };
  }

  /** Records newly crossed milestones once; releases never remove them. */
  private async milestones(tx: Tx, owner: string, goalId: string) {
    const goal = await this.goal(tx, owner, goalId);
    const value = ratio(this.allocated(goal), toMinor(goal.targetAmount));
    if (value === null) return [];
    const crossed = [25, 50, 75, 100].filter((threshold) => minor(value) >= BigInt(threshold) * 100n);
    const existing = new Set(goal.milestones.map((item) => item.threshold));
    const fresh = crossed.filter((threshold) => !existing.has(threshold));
    if (fresh.length)
      await tx.goalMilestone.createMany({
        data: fresh.map((threshold) => ({ userId: owner, goalId, threshold })),
        skipDuplicates: true,
      });
    return fresh;
  }

  /** Median monthly net spending for categories over complete active months. */
  async categoryMedians(tx: Tx, owner: string, categoryIds: string[], lookback: number) {
    const today = await this.today(tx, owner);
    const month = today.slice(0, 7) + "-01";
    const from = addMonths(month, -lookback);
    const owned = await tx.financeCategory.findMany({
      where: { userId: owner, id: { in: categoryIds }, classification: "expense" },
      select: { id: true, name: true },
    });
    if (owned.length !== categoryIds.length) throw new BadRequestException("Use your own expense categories.");
    const activeRows = await tx.$queryRaw<{ month: Date }[]>`
      SELECT DISTINCT date_trunc('month', effective_date)::date AS month FROM journal_transactions
      WHERE user_id=${owner}::uuid AND effective_date >= ${from}::date AND effective_date < ${month}::date AND kind <> 'opening'`;
    const active = activeRows.map((row) => day(row.month)).sort();
    const spending = await this.analytics.expensesByMonth(tx, owner, new Date(from + "T00:00:00Z"), new Date(month + "T00:00:00Z"));
    const categories = owned.map((category) => {
      const values = active.map(
        (m) => spending.find((row) => row.month === m && row.categoryId === category.id)?.amount ?? 0n,
      );
      return { categoryId: category.id, name: category.name, median: median(values) };
    });
    return {
      basis: { from, to: addMonths(month, -1), monthsWithData: active.length, lookbackMonths: lookback },
      sufficient: active.length >= 3,
      categories,
    };
  }

  async essentials(tx: Tx, owner: string, data: z.output<typeof essentials>) {
    const medians = await this.categoryMedians(tx, owner, data.categoryIds, data.lookbackMonths);
    const total = medians.categories.reduce((sum, item) => sum + (item.median ?? 0n), 0n);
    const goals = await this.goals(tx, owner, { category: "emergency", status: { in: open } });
    const allocated = goals[0] ? this.allocated(goals[0]) : 0n;
    const fund = emergencyFund({ essentialMonthly: total, coverageMonths: data.coverageMonths, allocated, backed: allocated });
    return {
      hypothetical: true,
      status: medians.sufficient ? "estimated" : "insufficient_history",
      basis: medians.basis,
      categories: medians.categories.map((item) => ({ ...item, median: item.median === null ? null : decimal(item.median) })),
      essentialMonthly: medians.sufficient ? decimal(total) : null,
      target: medians.sufficient ? decimal(fund.target) : null,
      currentlyReserved: decimal(allocated),
      coverage: medians.sufficient ? fund.coverageMonths : null,
      source: "Median monthly net spending in the categories you chose as essential.",
      note: medians.sufficient
        ? "FINORA does not decide which expenses are essential. Review the amount before saving it."
        : "At least three complete months with recorded activity are needed. Enter an amount yourself instead.",
    };
  }

  projection(data: z.output<typeof projection>) {
    const result = savingsProjection({
      initial: minor(data.initial),
      monthly: minor(data.monthly),
      months: data.months,
      target: data.target ? minor(data.target) : undefined,
    });
    return {
      hypothetical: true,
      points: result.points.map((point) => ({ month: point.month, amount: decimal(point.amount) })),
      final: decimal(result.final),
      contributed: decimal(result.contributed),
      reachesTarget: result.reachesTarget,
      monthsToTarget: result.monthsToTarget === null ? null : Number(result.monthsToTarget),
      assumptions: ["Equal contributions every month.", "No interest, investment returns or inflation are assumed."],
    };
  }

  async reduction(tx: Tx, owner: string, data: z.output<typeof reduction>) {
    // Validate ownership of any stopped payments before anything else is read.
    const stopped = await this.stoppedRecurring(tx, owner, data.stopRecurringIds ?? []);
    const medians = await this.categoryMedians(tx, owner, [...new Set(data.categoryIds)], data.lookbackMonths);
    if (!medians.sufficient)
      return {
        hypothetical: true,
        status: "insufficient_history",
        basis: medians.basis,
        note: "At least three complete months with recorded activity are needed to simulate a reduction.",
      };
    const [whole, fraction = ""] = data.percent.split(".");
    const percent = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
    if (percent > 10000n) throw new BadRequestException("A reduction cannot exceed 100%.");
    let result = expenseReduction(
      medians.categories.map((item) => ({ key: item.categoryId, monthly: item.median ?? 0n })),
      percent,
    );
    // Stopped recurring payments: each counted once, never on top of a category
    // cut that already contains it.
    const reduced = new Set(data.categoryIds);
    const overlapping = stopped.filter((item) => item.categoryId && reduced.has(item.categoryId));
    const separate = stopped.filter((item) => !overlapping.includes(item));
    const sum = (items: typeof stopped) => items.reduce((total, item) => total + item.monthly, 0n);
    const recurring = {
      stopped: stopped.map((item) => ({ id: item.id, name: item.name, categoryId: item.categoryId, monthly: decimal(item.monthly), insideReducedCategory: overlapping.includes(item) })),
      overlapping: overlapping.length > 0,
    };
    // Option A: the stopped payment is part of the percentage cut.
    const withinCut = result.monthly + sum(separate);
    // Option B: the percentage applies to the category without the stopped payment, which is then stopped in full.
    const excludingBase = expenseReduction(
      medians.categories.map((item) => ({ key: item.categoryId, monthly: max0((item.median ?? 0n) - sum(overlapping.filter((entry) => entry.categoryId === item.categoryId))) })),
      percent,
    );
    const excludingCut = excludingBase.monthly + sum(stopped);
    const options = recurring.overlapping
      ? [
          { overlap: "within_cut", monthlySaving: decimal(withinCut), annualSaving: decimal(withinCut * 12n), description: "The stopped payment counts toward the percentage cut of its category." },
          { overlap: "excluding_cut", monthlySaving: decimal(excludingCut), annualSaving: decimal(excludingCut * 12n), description: "The percentage applies to the rest of the category; the stopped payment is saved in full." },
        ]
      : [];
    if (recurring.overlapping && data.overlap === "ask")
      return {
        hypothetical: true,
        status: "needs_clarification",
        basis: medians.basis,
        question: `${overlapping.map((item) => item.name).join(", ")} ${overlapping.length === 1 ? "is" : "are"} already part of the category you are reducing. Should stopping ${overlapping.length === 1 ? "it" : "them"} count toward the ${data.percent}% cut, or be saved in addition to a cut on the rest of the category?`,
        recurring,
        options,
        note: "Nothing is counted twice. Choose an option to see the total.",
      };
    const monthlyTotal = !stopped.length ? result.monthly : data.overlap === "excluding_cut" ? excludingCut : withinCut;
    result = { ...result, monthly: monthlyTotal, annual: monthlyTotal * 12n };
    let goalImpact = null;
    if (data.goalId) {
      const goal = await this.goal(tx, owner, data.goalId);
      const remaining = toMinor(goal.targetAmount) - this.allocated(goal);
      const monthly = goal.monthlyContribution ? toMinor(goal.monthlyContribution) : 0n;
      const before = contributionsNeeded(remaining, monthly);
      const after = contributionsNeeded(remaining, monthly + result.monthly);
      goalImpact = {
        goalId: goal.id,
        name: goal.name,
        monthsBefore: before === null ? null : Number(before),
        monthsAfter: after === null ? null : Number(after),
        monthlyBefore: decimal(monthly),
        monthlyAfter: decimal(monthly + result.monthly),
      };
    }
    return {
      hypothetical: true,
      status: "estimated",
      basis: medians.basis,
      categories: medians.categories.map((item) => ({ categoryId: item.categoryId, name: item.name, medianMonthly: decimal(item.median ?? 0n) })),
      baseMonthly: decimal(result.base),
      monthlySaving: decimal(result.monthly),
      annualSaving: decimal(result.annual),
      goalImpact,
      ...(stopped.length ? { recurring, overlapPolicy: recurring.overlapping ? data.overlap : null, options } : {}),
      assumptions: [
        "Uses the median of recent complete months; future spending may differ.",
        "Each category is counted once.",
        ...(stopped.length ? ["Stopped recurring payments use their normalized monthly equivalent and are counted once. FINORA does not cancel anything."] : []),
        "Assumes the saving is reserved for the goal every month. Nothing is changed.",
      ],
    };
  }

  /** Owner's own active expense recurring payments, as normalized monthly paise (read-only). */
  private async stoppedRecurring(tx: Tx, owner: string, ids: string[]) {
    if (!ids.length) return [];
    const unique = [...new Set(ids)];
    const records = await tx.recurringPayment.findMany({ where: { userId: owner, id: { in: unique } } });
    if (records.length !== unique.length) throw new BadRequestException("Use your own recurring payments.");
    const inactive = records.find((record) => record.flow !== "expense" || !["confirmed", "paused", "detected", "needs_review"].includes(record.status));
    if (inactive) throw new BadRequestException(`${inactive.displayName} is not an active recurring expense.`);
    return records.map((record) => {
      const value = normalized(toMinor(record.amount), record.interval as Interval, record.intervalDays);
      // Round the exact monthly equivalent to whole paise, half up.
      const monthly = (value.monthly.n * 2n + value.monthly.d) / (value.monthly.d * 2n);
      return { id: record.id, name: record.displayName, categoryId: record.categoryId, monthly };
    });
  }

  async capacity(tx: Tx, owner: string, data: z.output<typeof capacity>) {
    const goals = await this.goals(tx, owner, { id: { in: data.contributions.map((item) => item.goalId) }, status: { in: open } });
    if (goals.length !== data.contributions.length) throw new BadRequestException("Use your own open goals.");
    const today = await this.today(tx, owner);
    const result = multiGoal(
      minor(data.capacity),
      data.contributions.map((item) => {
        const goal = goals.find((row) => row.id === item.goalId)!;
        return { key: goal.id, amount: minor(item.amount), remaining: toMinor(goal.targetAmount) - this.allocated(goal) };
      }),
    );
    return {
      hypothetical: true,
      capacity: decimal(result.capacity),
      total: decimal(result.total),
      unallocated: decimal(result.unallocated),
      shortfall: decimal(result.shortfall),
      exceedsCapacity: result.exceedsCapacity,
      goals: result.goals.map((item) => {
        const goal = goals.find((row) => row.id === item.key)!;
        return {
          goalId: goal.id,
          name: goal.name,
          priority: goal.priority,
          monthly: decimal(item.amount),
          months: item.months === null ? null : Number(item.months),
          estimatedCompletion:
            item.months === null || item.months === 0n || item.months > 600n ? null : contributionDate(today, Number(item.months)),
          targetDate: goal.targetDate ? day(goal.targetDate) : null,
        };
      }),
      note: result.exceedsCapacity
        ? `Planned contributions exceed your stated capacity by ₹${decimal(result.shortfall)}. Lower one or more amounts.`
        : "Planned contributions fit within your stated capacity. This scenario is not saved.",
    };
  }

  /** Recent monthly savings (income minus net expenses), labelled as history. */
  async capacityHint(tx: Tx, owner: string, lookback = 6) {
    const today = await this.today(tx, owner);
    const month = today.slice(0, 7) + "-01";
    const from = addMonths(month, -lookback);
    const spending = await this.analytics.expensesByMonth(tx, owner, new Date(from + "T00:00:00Z"), new Date(month + "T00:00:00Z"));
    const income = await this.analytics.incomeByMonth(tx, owner, new Date(from + "T00:00:00Z"), new Date(month + "T00:00:00Z"));
    const active = [...new Set([...income.keys(), ...spending.map((row) => row.month)])].sort();
    const savings = active.map((m) => (income.get(m) ?? 0n) - spending.filter((row) => row.month === m).reduce((sum, row) => sum + row.amount, 0n));
    const middle = median(savings);
    return {
      monthsWithData: active.length,
      medianMonthlySavings: active.length >= 3 && middle !== null ? decimal(middle) : null,
      note: "Recorded income minus net expenses in recent complete months. It is history, not guaranteed future capacity.",
    };
  }
}
