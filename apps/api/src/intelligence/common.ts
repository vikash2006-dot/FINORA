import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import { decimal, minor } from "../finance/domain";
import { addMonths } from "../finance/planning";
import { FinanceService, type Tx } from "../finance/service";
import { isoDay } from "./math";

export const toMinor = (value: Prisma.Decimal | string | number) => minor(value.toString());
export const money = (value: bigint) => decimal(value);
export type Metric = { label: string; value: string; unit?: "percent" | "percentage_points" | "months" | "score" | "count" };
export const metric = (label: string, value: string, unit?: Metric["unit"]): Metric => (unit ? { label, value, unit } : { label, value });

export const insightKinds = ["spending", "savings", "budget", "goal", "recurring", "wellness", "data_quality"] as const;
export const preferencesInput = z
  .strictObject({
    expectedRevision: z.number().int().positive(),
    pulseHistory: z.boolean(),
    pulseInCompanion: z.boolean(),
    confirmNoDebt: z.boolean(),
    insightKinds: z.array(z.enum(insightKinds)).max(insightKinds.length),
    insightMinAmount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/),
    insightMinPercent: z.number().int().min(1).max(1000),
    insightRetentionDays: z.number().int().min(7).max(730),
    reportHistory: z.boolean(),
    reportRetentionDays: z.number().int().min(7).max(1825),
    aiExplanations: z.boolean(),
  })
  .partial({
    pulseHistory: true,
    pulseInCompanion: true,
    confirmNoDebt: true,
    insightKinds: true,
    insightMinAmount: true,
    insightMinPercent: true,
    insightRetentionDays: true,
    reportHistory: true,
    reportRetentionDays: true,
    aiExplanations: true,
  });

/** Calendar windows in the owner's timezone (inclusive start, exclusive end). */
export function monthWindow(today: string) {
  const current = today.slice(0, 7) + "-01";
  return {
    today,
    current,
    lastCompleted: addMonths(current, -1),
    completed: (count: number) => ({ from: addMonths(current, -count), until: current }),
  };
}
export const asDate = (value: string) => new Date(value + "T00:00:00.000Z");
export const lastDayOf = (month: string) => isoDay(new Date(Date.parse(addMonths(month, 1) + "T00:00:00Z") - 86_400_000));

@Injectable()
export class IntelligenceStore {
  constructor(private readonly finance: FinanceService) {}

  today(tx: Tx, owner: string) {
    return this.finance.today(tx, owner).then(isoDay);
  }

  /**
   * Consistency marker for derived records: changes whenever a journal is
   * posted (corrections are new journals), a budget or goal is edited, a
   * reservation is made or released, or a recurring decision is recorded.
   * Owner requests are serialized by the owner row lock, so a value read at
   * the start of a request is a consistent snapshot for that request.
   */
  async revision(tx: Tx, owner: string) {
    const [row] = await tx.$queryRaw<{ marker: string }[]>`
      SELECT concat_ws('|',
        (SELECT count(*) || ':' || coalesce(floor(extract(epoch FROM max(created_at)) * 1000)::bigint, 0)
           FROM journal_transactions WHERE user_id = ${owner}::uuid),
        (SELECT coalesce(sum(revision), 0) || ':' || count(*) FROM budget_plans WHERE user_id = ${owner}::uuid),
        (SELECT coalesce(sum(revision), 0) || ':' || count(*) FROM goals WHERE user_id = ${owner}::uuid),
        (SELECT count(*) FROM goal_allocation_events WHERE user_id = ${owner}::uuid),
        (SELECT coalesce(sum(revision), 0) || ':' || count(*) FROM recurring_payments
           WHERE user_id = ${owner}::uuid AND status <> 'detected' AND status <> 'needs_review')
      ) AS marker`;
    return createHash("sha256").update(row.marker).digest("hex").slice(0, 24);
  }

  /** Ledger-only marker: recurring detection depends on posted journals alone. */
  async ledgerRevision(tx: Tx, owner: string) {
    const [row] = await tx.$queryRaw<{ marker: string }[]>`
      SELECT count(*) || ':' || coalesce(floor(extract(epoch FROM max(created_at)) * 1000)::bigint, 0) AS marker
      FROM journal_transactions WHERE user_id = ${owner}::uuid`;
    return createHash("sha256").update("ledger|" + row.marker).digest("hex").slice(0, 24);
  }

  async preferences(tx: Tx, owner: string) {
    return (
      (await tx.intelligencePreference.findUnique({ where: { userId: owner } })) ??
      (await tx.intelligencePreference.upsert({ where: { userId: owner }, create: { userId: owner }, update: {} }))
    );
  }

  preferenceView(record: Awaited<ReturnType<IntelligenceStore["preferences"]>>) {
    return {
      revision: record.revision,
      pulseHistory: record.pulseHistory,
      pulseInCompanion: record.pulseInCompanion,
      noDebtConfirmedAt: record.noDebtConfirmedAt?.toISOString() ?? null,
      insightKinds: record.insightKinds,
      insightMinAmount: money(toMinor(record.insightMinAmount)),
      insightMinPercent: record.insightMinPercent,
      insightRetentionDays: record.insightRetentionDays,
      reportHistory: record.reportHistory,
      reportRetentionDays: record.reportRetentionDays,
      aiExplanations: record.aiExplanations,
      weeklyReports: record.weeklyReports,
      monthlyReports: record.monthlyReports,
      nextWeeklyAt: record.nextWeeklyAt?.toISOString() ?? null,
      nextMonthlyAt: record.nextMonthlyAt?.toISOString() ?? null,
    };
  }

  async scanState(tx: Tx, owner: string) {
    const record = await this.preferences(tx, owner);
    return (record.scanState ?? {}) as Record<string, string>;
  }
  async saveScanState(tx: Tx, owner: string, key: string, value: string) {
    const state = await this.scanState(tx, owner);
    await tx.intelligencePreference.update({ where: { userId: owner }, data: { scanState: { ...state, [key]: value } } });
  }

  /**
   * Net debit movement per ledger account over [from, until), with the
   * account's classification, kind and category. Uses the fenced plan
   * (journals in range drive; entries via the journal_id index) that stays
   * linear when a new owner is absent from planner statistics.
   */
  async rangeByAccount(tx: Tx, owner: string, from: string, until: string) {
    const rows = await tx.$queryRaw<
      { accountId: string; classification: string; kind: string; name: string; categoryId: string | null; amount: Prisma.Decimal }[]
    >`
      WITH per_account AS MATERIALIZED (
        SELECT e.ledger_account_id,
          sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
        FROM journal_transactions j
        CROSS JOIN LATERAL (
          SELECT le.ledger_account_id, le.direction, le.amount FROM ledger_entries le
          WHERE le.journal_id = j.id AND le.user_id = j.user_id
          OFFSET 0
        ) e
        WHERE j.user_id = ${owner}::uuid AND j.effective_date >= ${from}::date AND j.effective_date < ${until}::date
        GROUP BY 1
      )
      SELECT a.id::text AS "accountId", a.classification::text AS classification, a.kind,
        coalesce(c.name, a.name) AS name, c.id::text AS "categoryId", p.amount
      FROM per_account p
      JOIN ledger_accounts a ON a.id = p.ledger_account_id AND a.user_id = ${owner}::uuid
      LEFT JOIN transaction_categories c ON c.user_id = ${owner}::uuid AND c.ledger_account_id = a.id`;
    return rows.map((row) => ({ ...row, amount: toMinor(row.amount) }));
  }

  /** Recorded income, net expenses and per-category net expenses over a range. */
  async totals(tx: Tx, owner: string, from: string, until: string) {
    const rows = await this.rangeByAccount(tx, owner, from, until);
    let income = 0n;
    let expenses = 0n;
    const categories = new Map<string, { key: string; categoryId: string | null; name: string; amount: bigint }>();
    for (const row of rows) {
      if (row.classification === "income") income -= row.amount;
      if (row.classification === "expense") {
        expenses += row.amount;
        const key = row.categoryId ?? row.accountId;
        const entry = categories.get(key) ?? { key, categoryId: row.categoryId, name: row.name, amount: 0n };
        entry.amount += row.amount;
        categories.set(key, entry);
      }
    }
    return { income, expenses, savings: income - expenses, categories: [...categories.values()] };
  }

  /** Net expenses by merchant over a range (posted expense journals with a merchant). */
  async merchants(tx: Tx, owner: string, from: string, until: string, limit = 8) {
    const rows = await tx.$queryRaw<{ merchant: string; amount: Prisma.Decimal }[]>`
      SELECT j.merchant, sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
      FROM journal_transactions j
      CROSS JOIN LATERAL (
        SELECT le.ledger_account_id, le.direction, le.amount FROM ledger_entries le
        WHERE le.journal_id = j.id AND le.user_id = j.user_id OFFSET 0
      ) e
      JOIN ledger_accounts a ON a.id = e.ledger_account_id AND a.user_id = ${owner}::uuid AND a.classification = 'expense'
      WHERE j.user_id = ${owner}::uuid AND j.merchant IS NOT NULL
        AND j.effective_date >= ${from}::date AND j.effective_date < ${until}::date
      GROUP BY 1 HAVING sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) > 0
      ORDER BY 2 DESC LIMIT ${limit}`;
    return rows.map((row) => ({ merchant: row.merchant, amount: toMinor(row.amount) }));
  }

  /** Data coverage: first posted activity, pending statement rows and failed imports. */
  async coverage(tx: Tx, owner: string) {
    const [first] = await tx.$queryRaw<{ first: Date | null }[]>`
      SELECT min(effective_date) AS first FROM journal_transactions
      WHERE user_id = ${owner}::uuid AND kind NOT IN ('opening', 'adjustment')`;
    const pending = await tx.statementRow.count({
      where: { userId: owner, decision: "approved", journalId: null, job: { state: { in: ["review", "posting"] } } },
    });
    const failed = await tx.statementImport.count({ where: { userId: owner, state: "failed" } });
    const review = await tx.statementImport.count({ where: { userId: owner, state: { in: ["review", "needs_mapping"] } } });
    return { firstActivity: first?.first ? isoDay(first.first) : null, pendingRows: pending, failedImports: failed, importsInReview: review };
  }
}
