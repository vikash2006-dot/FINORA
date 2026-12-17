import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { BudgetService } from "../finance/budgets";
import { addMonths } from "../finance/planning";
import type { Tx } from "../finance/service";
import { Database } from "../database/database";
import { AccountService } from "../users/account.service";
import { asDate, IntelligenceStore, lastDayOf, money, toMinor } from "./common";
import { addDays, change, daysBetween, fixed, isoDay, parseDay, rational } from "./math";
import { inr } from "./insights";
import { PulseService } from "./pulse";
import { RecurringService } from "./recurring";

const day = z.iso.date();
export const reportCreate = z
  .strictObject({ kind: z.enum(["weekly", "monthly", "month_to_date", "custom"]), from: day.optional(), to: day.optional(), month: z.string().regex(/^\d{4}-\d{2}$/).optional() })
  .refine((value) => value.kind !== "custom" || (value.from && value.to), { message: "Custom reports need a start and end date." });
export const reportSchedule = z.strictObject({ weekly: z.boolean(), monthly: z.boolean() });
export const REPORT_SCHEMA = 1;

type Kind = z.infer<typeof reportCreate>["kind"];
type Period = { kind: Kind; from: string; to: string; partial: boolean; label: string; previous: { from: string; to: string; label: string } };
const pct = (part: bigint, total: bigint) => (total > 0n ? fixed(rational(part * 100n, total), 2) : null);
const label = (from: string, to: string) => `${from} to ${to}`;
const monthLabel = (month: string) => new Date(month + "T00:00:00Z").toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
/** Monday of the week containing the day. */
const monday = (value: string) => addDays(value, -((parseDay(value).getUTCDay() + 6) % 7));

/** Resolves a report request to an inclusive period and its comparable previous period. */
export function resolvePeriod(input: z.infer<typeof reportCreate>, today: string, firstActivity: string | null): Period {
  if (input.kind === "weekly") {
    const start = input.from ? monday(input.from) : addDays(monday(today), -7);
    const end = addDays(start, 6);
    if (end >= today) throw new BadRequestException("Weekly reports cover completed weeks (Monday to Sunday).");
    return { kind: "weekly", from: start, to: end, partial: false, label: `Week of ${start}`, previous: { from: addDays(start, -7), to: addDays(start, -1), label: `Week of ${addDays(start, -7)}` } };
  }
  if (input.kind === "monthly") {
    const month = input.month ? input.month + "-01" : addMonths(today.slice(0, 7) + "-01", -1);
    const end = lastDayOf(month);
    if (end >= today) throw new BadRequestException("Monthly reports cover completed months. Use month to date for the current month.");
    const prior = addMonths(month, -1);
    return { kind: "monthly", from: month, to: end, partial: false, label: monthLabel(month), previous: { from: prior, to: lastDayOf(prior), label: monthLabel(prior) } };
  }
  if (input.kind === "month_to_date") {
    const month = today.slice(0, 7) + "-01";
    const elapsed = daysBetween(month, today);
    const prior = addMonths(month, -1);
    const priorEnd = addDays(prior, elapsed) > lastDayOf(prior) ? lastDayOf(prior) : addDays(prior, elapsed);
    return { kind: "month_to_date", from: month, to: today, partial: true, label: `${monthLabel(month)} to date`, previous: { from: prior, to: priorEnd, label: `${monthLabel(prior)}, same days` } };
  }
  const from = input.from!;
  const to = input.to!;
  if (to < from) throw new BadRequestException("The end date must be on or after the start date.");
  if (daysBetween(from, to) > 366) throw new BadRequestException("Custom reports cover at most 367 days.");
  if (to > today) throw new BadRequestException("Reports cannot cover future dates.");
  const length = daysBetween(from, to) + 1;
  return {
    kind: "custom",
    from,
    to,
    partial: to === today || Boolean(firstActivity && from < firstActivity),
    label: label(from, to),
    previous: { from: addDays(from, -length), to: addDays(from, -1), label: label(addDays(from, -length), addDays(from, -1)) },
  };
}

@Injectable()
export class ReportService {
  constructor(
    private readonly store: IntelligenceStore,
    private readonly budgets: BudgetService,
    private readonly pulse: PulseService,
    private readonly recurring: RecurringService,
  ) {}

  /** Deterministic report sections from one consistent snapshot (the owner row lock). */
  async build(tx: Tx, owner: string, period: Period) {
    const coverage = await this.store.coverage(tx, owner);
    const until = addDays(period.to, 1);
    const [current, previous] = await Promise.all([
      this.store.totals(tx, owner, period.from, until),
      this.store.totals(tx, owner, period.previous.from, addDays(period.previous.to, 1)),
    ]);
    const previousAvailable = Boolean(coverage.firstActivity && coverage.firstActivity <= period.previous.from);
    const rate = (income: bigint, savings: bigint) => (income > 0n ? rational(savings * 100n, income) : null);
    const currentRate = rate(current.income, current.savings);
    const previousRate = rate(previous.income, previous.savings);
    const compare = (before: bigint, after: bigint) => {
      if (!previousAvailable) return { available: false as const };
      const delta = change(before, after);
      return { available: true as const, previous: money(before), difference: money(delta.absolute), percent: delta.relative ? fixed(delta.relative, 2) : null };
    };
    const summary = {
      income: money(current.income),
      expenses: money(current.expenses),
      savings: money(current.savings),
      savingsRate: currentRate ? fixed(currentRate, 2) : null,
      comparison: {
        label: period.previous.label,
        income: compare(previous.income, current.income),
        expenses: compare(previous.expenses, current.expenses),
        savings: compare(previous.savings, current.savings),
        savingsRatePoints: previousAvailable && currentRate && previousRate ? fixed(rational(currentRate.n * previousRate.d - previousRate.n * currentRate.d, currentRate.d * previousRate.d), 2) : null,
        note: "Amount changes are shown in rupees and percent; savings rate changes are in percentage points.",
      },
    };
    const before = new Map(previous.categories.map((item) => [item.key, item.amount]));
    const categories = current.categories
      .filter((item) => item.amount !== 0n)
      .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0))
      .slice(0, 12)
      .map((item) => {
        const prior = before.get(item.key) ?? 0n;
        const delta = change(prior, item.amount);
        return { name: item.name, categoryId: item.categoryId, amount: money(item.amount), share: pct(item.amount, current.expenses), previous: previousAvailable ? money(prior) : null, difference: previousAvailable ? money(delta.absolute) : null, percent: previousAvailable && delta.relative ? fixed(delta.relative, 2) : null };
      });
    const merchants = (await this.store.merchants(tx, owner, period.from, until, 8)).map((item) => ({ merchant: item.merchant, amount: money(item.amount), share: pct(item.amount, current.expenses) }));

    // Budgets: the budget engine's own month figures (monthly and month to date).
    let budget: unknown = null;
    if (period.kind === "monthly" || period.kind === "month_to_date") {
      const [chosen] = (await this.budgets.current(tx, owner, period.from)).filter((item) => item.plan.status !== "archived");
      if (chosen)
        budget = {
          plan: chosen.plan.name,
          limit: chosen.overall.limit,
          spent: chosen.overall.spent,
          remaining: chosen.overall.remaining,
          utilization: chosen.overall.utilization,
          overspent: chosen.overall.overspent,
          overCategories: chosen.categories.filter((item) => toMinor(item.spent) > toMinor(item.available)).map((item) => ({ name: item.name, spent: item.spent, limit: item.available })),
        };
    }
    // Goal reservations made and released in the period (planning records; no money moves).
    const events = await tx.goalAllocationEvent.findMany({
      where: { userId: owner, createdAt: { gte: asDate(period.from), lt: asDate(until) } },
      select: { kind: true, amount: true, goal: { select: { name: true } } },
    });
    const reserved = events.filter((item) => item.kind === "allocate").reduce((sum, item) => sum + toMinor(item.amount), 0n);
    const released = events.filter((item) => item.kind !== "allocate").reduce((sum, item) => sum + toMinor(item.amount), 0n);
    const goals = { reserved: money(reserved), released: money(released), net: money(reserved - released), goals: [...new Set(events.map((item) => item.goal.name))].slice(0, 10) };
    // Recurring: confirmed commitments, renewals in or just after the period.
    const recurringList = await this.recurring.list(tx, owner);
    const recurring = {
      subscriptions: recurringList.summary.subscriptions,
      bills: recurringList.summary.bills,
      candidates: recurringList.summary.candidates,
      priceIncreases: recurringList.items.filter((item) => item.status === "confirmed" && item.priceChange?.direction === "increase").map((item) => ({ name: item.displayName, previous: item.priceChange!.previous, latest: item.priceChange!.latest })),
    };
    const preferences = await this.store.preferences(tx, owner);
    const pulseInputs = await this.pulse.inputs(tx, owner);
    const pulse = this.pulse.view(pulseInputs, this.pulse.score(pulseInputs));
    const insights = await tx.financialInsight.findMany({
      where: { userId: owner, state: { in: ["unread", "read"] }, periodTo: { gte: asDate(period.from) }, periodFrom: { lte: asDate(period.to) } },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, title: true, priority: true, kind: true },
    });
    const highlights = [
      `Recorded income ${inr(current.income)}, net expenses ${inr(current.expenses)}, savings ${inr(current.savings)}${currentRate ? ` (${fixed(currentRate, 2)}% of income)` : ""}.`,
      ...(categories[0] ? [`Largest category: ${categories[0].name} at ${inr(toMinor(categories[0].amount))}${categories[0].share ? ` (${categories[0].share}% of net expenses)` : ""}.`] : []),
      ...(budget && typeof budget === "object" ? [`Budget used: ${(budget as { utilization: string | null }).utilization ?? "—"}% of ${inr(toMinor((budget as { limit: string }).limit))}.`] : []),
      ...(summary.comparison.savingsRatePoints ? [`Savings rate ${summary.comparison.savingsRatePoints.startsWith("-") ? "down" : "up"} ${summary.comparison.savingsRatePoints.replace("-", "")} percentage points versus ${period.previous.label}.`] : []),
    ];
    return {
      period: { kind: period.kind, from: period.from, to: period.to, label: period.label, partial: period.partial, previous: period.previous },
      highlights,
      summary,
      spending: { categories, merchants },
      budget,
      goals,
      recurring,
      pulse: preferences.pulseInCompanion
        ? { status: pulse.status, score: pulse.displayScore, band: pulse.band, coverage: pulse.coverage, note: "Current FINORA Pulse (latest completed months), not a credit score." }
        : { hidden: true, note: "Pulse is excluded by your settings." },
      insights: insights.map((item) => ({ id: item.id, title: item.title, priority: item.priority, kind: item.kind })),
      dataQuality: {
        firstActivity: coverage.firstActivity,
        partial: period.partial,
        previousPeriodAvailable: previousAvailable,
        pendingImportRows: coverage.pendingRows,
        importsInReview: coverage.importsInReview,
        failedImports: coverage.failedImports,
        note: period.partial ? "This period is incomplete; figures will change as more transactions are posted." : "Uses posted transactions only.",
      },
    };
  }

  private methodology() {
    return {
      schemaVersion: REPORT_SCHEMA,
      source: "FINORA posted ledger, budgets and goals",
      notes: [
        "Income and expenses are net ledger movements; refunds reduce expenses; transfers and card settlement are not expenses.",
        "Savings rate = (income − net expenses) ÷ income × 100.",
        "Comparisons use the preceding period of the same length; rate changes are in percentage points.",
        "Generated deterministically without AI. Snapshots are kept and marked outdated when records change.",
      ],
    };
  }

  view(record: Prisma.FinancialReportGetPayload<object>, currentRevision?: string) {
    return {
      id: record.id,
      kind: record.kind,
      period: { from: isoDay(record.periodFrom), to: isoDay(record.periodTo) },
      partial: record.partial,
      status: currentRevision && record.financialRevision !== currentRevision ? "outdated" : record.status,
      source: record.source,
      schemaVersion: record.schemaVersion,
      sections: record.sections,
      methodology: record.methodology,
      coverage: record.coverage,
      explanation: record.explanation,
      createdAt: record.createdAt.toISOString(),
      expiresAt: record.expiresAt.toISOString(),
    };
  }

  /** Creates (or returns the identical existing) snapshot for a period. */
  async generate(tx: Tx, owner: string, input: z.infer<typeof reportCreate>, source: "manual" | "scheduled" = "manual") {
    const today = await this.store.today(tx, owner);
    const coverage = await this.store.coverage(tx, owner);
    const period = resolvePeriod(input, today, coverage.firstActivity);
    const revision = await this.store.revision(tx, owner);
    const key = { userId: owner, kind: period.kind, periodFrom: asDate(period.from), periodTo: asDate(period.to), financialRevision: revision };
    const existing = await tx.financialReport.findUnique({ where: { userId_kind_periodFrom_periodTo_financialRevision: key } });
    if (existing) return { ...this.view(existing, revision), created: false };
    if (source === "scheduled") {
      const scheduled = await tx.financialReport.findFirst({ where: { userId: owner, kind: period.kind, periodFrom: key.periodFrom, source: "scheduled" } });
      if (scheduled) return { ...this.view(scheduled, revision), created: false };
    }
    const preferences = await this.store.preferences(tx, owner);
    const sections = await this.build(tx, owner, period);
    const expiresAt = new Date(Date.now() + preferences.reportRetentionDays * 86_400_000);
    const inserted = await tx.financialReport.createManyAndReturn({
      data: [{ ...key, partial: period.partial, schemaVersion: REPORT_SCHEMA, status: "ready", source, sections: sections as unknown as Prisma.InputJsonValue, methodology: this.methodology(), coverage: sections.dataQuality as unknown as Prisma.InputJsonValue, expiresAt }],
      skipDuplicates: true,
    });
    const record = inserted[0] ?? (await tx.financialReport.findUniqueOrThrow({ where: { userId_kind_periodFrom_periodTo_financialRevision: key } }));
    // Earlier snapshots of the same period are kept and marked outdated.
    await tx.financialReport.updateMany({ where: { userId: owner, kind: period.kind, periodFrom: key.periodFrom, periodTo: key.periodTo, id: { not: record.id }, status: "ready" }, data: { status: "outdated" } });
    if (!preferences.reportHistory && source === "manual")
      await tx.financialReport.deleteMany({ where: { userId: owner, id: { not: record.id }, source: "manual" } });
    return { ...this.view(record, revision), created: Boolean(inserted[0]) };
  }

  async list(tx: Tx, owner: string) {
    const revision = await this.store.revision(tx, owner);
    // Persist outdated status so it survives later reads.
    await tx.financialReport.updateMany({ where: { userId: owner, status: "ready", financialRevision: { not: revision } }, data: { status: "outdated" } });
    // Past their retention date, reports are unreachable at once; the purge removes them physically.
    const records = await tx.financialReport.findMany({ where: { userId: owner, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 60, select: { id: true, kind: true, periodFrom: true, periodTo: true, partial: true, status: true, source: true, createdAt: true, expiresAt: true } });
    const preferences = await this.store.preferences(tx, owner);
    return {
      items: records.map((record) => ({ id: record.id, kind: record.kind, period: { from: isoDay(record.periodFrom), to: isoDay(record.periodTo) }, partial: record.partial, status: record.status, source: record.source, createdAt: record.createdAt.toISOString(), expiresAt: record.expiresAt.toISOString() })),
      schedule: { weekly: preferences.weeklyReports, monthly: preferences.monthlyReports, nextWeeklyAt: preferences.nextWeeklyAt?.toISOString() ?? null, nextMonthlyAt: preferences.nextMonthlyAt?.toISOString() ?? null },
      retentionDays: preferences.reportRetentionDays,
    };
  }

  async detail(tx: Tx, owner: string, reportId: string) {
    const record = await tx.financialReport.findFirst({ where: { userId: owner, id: reportId, expiresAt: { gt: new Date() } } });
    if (!record) throw new NotFoundException();
    return this.view(record, await this.store.revision(tx, owner));
  }

  /** JSON export; privacy mode replaces every amount and percentage with a mask. */
  async exportReport(tx: Tx, owner: string, reportId: string, masked: boolean) {
    const report = await this.detail(tx, owner, reportId);
    const mask = (value: unknown): unknown =>
      typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? "••••" : Array.isArray(value) ? value.map(mask) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "highlights" ? (item as string[]).map(() => "Hidden in privacy mode") : mask(item)])) : value;
    return { exportedAt: new Date().toISOString(), privacyMode: masked, report: masked ? mask(report) : report };
  }

  async remove(tx: Tx, owner: string, reportId: string) {
    const removed = await tx.financialReport.deleteMany({ where: { userId: owner, id: reportId } });
    if (!removed.count) throw new NotFoundException();
    return { deleted: true };
  }

  static nextRun(kind: "weekly" | "monthly", today: string) {
    const date = kind === "weekly" ? addDays(monday(today), 7) : addMonths(today.slice(0, 7) + "-01", 1);
    return new Date(date + "T02:00:00.000Z");
  }

  async schedule(tx: Tx, owner: string, input: z.infer<typeof reportSchedule>) {
    const today = await this.store.today(tx, owner);
    await this.store.preferences(tx, owner);
    const record = await tx.intelligencePreference.update({
      where: { userId: owner },
      data: {
        weeklyReports: input.weekly,
        monthlyReports: input.monthly,
        nextWeeklyAt: input.weekly ? ReportService.nextRun("weekly", today) : null,
        nextMonthlyAt: input.monthly ? ReportService.nextRun("monthly", today) : null,
        revision: { increment: 1 },
      },
    });
    return { weekly: record.weeklyReports, monthly: record.monthlyReports, nextWeeklyAt: record.nextWeeklyAt?.toISOString() ?? null, nextMonthlyAt: record.nextMonthlyAt?.toISOString() ?? null };
  }

  /**
   * One scheduled run for an owner. Catch-up: when runs were missed, only
   * the latest completed period is generated (older ones are not
   * back-filled); the scheduled unique index prevents duplicates.
   */
  async runDue(tx: Tx, owner: string, now: Date) {
    const preferences = await this.store.preferences(tx, owner);
    const today = await this.store.today(tx, owner);
    const generated: string[] = [];
    if (preferences.weeklyReports && preferences.nextWeeklyAt && preferences.nextWeeklyAt <= now) {
      const report = await this.generate(tx, owner, { kind: "weekly" }, "scheduled").catch(() => null);
      if (report) generated.push(report.id);
      await tx.intelligencePreference.update({ where: { userId: owner }, data: { nextWeeklyAt: ReportService.nextRun("weekly", today) } });
    }
    if (preferences.monthlyReports && preferences.nextMonthlyAt && preferences.nextMonthlyAt <= now) {
      const report = await this.generate(tx, owner, { kind: "monthly" }, "scheduled").catch(() => null);
      if (report) generated.push(report.id);
      await tx.intelligencePreference.update({ where: { userId: owner }, data: { nextMonthlyAt: ReportService.nextRun("monthly", today) } });
    }
    return generated;
  }
}

/** Five minutes by default; FINORA_INTELLIGENCE_TICK_MS (1 s – 1 h) shortens it for local verification. */
const tickInterval = () => {
  const value = Number(process.env.FINORA_INTELLIGENCE_TICK_MS);
  return Number.isInteger(value) && value >= 1000 && value <= 3_600_000 ? value : 5 * 60_000;
};

/** Background maintenance: scheduled reports and retention. Uses PostgreSQL only (no queue). */
@Injectable()
export class IntelligenceScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntelligenceScheduler.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<unknown>;

  constructor(
    private readonly db: Database,
    private readonly accounts: AccountService,
    private readonly reports: ReportService,
  ) {}

  onModuleInit() {
    if (process.env.FINORA_INTELLIGENCE_SCHEDULER === "0") return;
    this.timer = setInterval(() => {
      if (!this.current)
        this.current = this.tick(new Date())
          .catch(() => this.logger.warn({ event: "intelligence_maintenance_unavailable" }))
          .finally(() => (this.current = undefined));
    }, tickInterval());
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.current;
  }

  /** Runs due schedules and purges expired records as of `now` (injectable for tests). */
  async tick(now: Date, limit = 25) {
    const due = await this.db.$queryRaw<{ user_id: string }[]>`
      SELECT p.user_id::text FROM intelligence_preferences p JOIN users u ON u.id = p.user_id AND u.status = 'active'
      WHERE (p.weekly_reports AND p.next_weekly_at <= ${now}) OR (p.monthly_reports AND p.next_monthly_at <= ${now})
      ORDER BY least(coalesce(p.next_weekly_at, 'infinity'), coalesce(p.next_monthly_at, 'infinity'))
      LIMIT ${limit}`;
    let generated = 0;
    for (const row of due) {
      try {
        generated += (await this.accounts.withOwner(row.user_id, (tx, owner) => this.reports.runDue(tx, owner, now))).length;
      } catch {
        this.logger.warn({ event: "scheduled_report_skipped" });
      }
    }
    const purged = await this.purge(now);
    return { due: due.length, generated, ...purged };
  }

  async purge(now: Date) {
    const reports = await this.db.financialReport.deleteMany({ where: { expiresAt: { lt: now } } });
    const insights = await this.db.financialInsight.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
    return { reportsPurged: reports.count, insightsPurged: insights.count };
  }
}
