import { BadRequestException, Injectable } from "@nestjs/common";
import type { z } from "zod";
import { Prisma } from "@prisma/client";
import {
  cashKinds,
  day,
  decimal,
  minor,
  normal,
  ratio,
  reporting,
} from "./domain";
import { FinanceService, type Tx } from "./service";

const DAY = 86400000;
const advance = (date: Date, days: number) =>
  new Date(date.getTime() + days * DAY);
const month = (date: Date, offset = 0) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
export function reportRange(today: Date, query: z.output<typeof reporting>) {
  const starts = {
    current: month(today),
    previous: month(today, -1),
    three: month(today, -2),
    six: month(today, -5),
    year: new Date(Date.UTC(today.getUTCFullYear(), 0, 1)),
  };
  const start = query.from ?? starts[query.period];
  const end =
    query.to ??
    (query.period === "previous" ? advance(month(today), -1) : today);
  if (
    Boolean(query.from) !== Boolean(query.to) ||
    start > end ||
    end > today ||
    end.getTime() - start.getTime() > 365 * DAY
  )
    throw new BadRequestException();
  return { start, end };
}

type Row = {
  date: Date;
  kind: string;
  name: string;
  merchant: string | null;
  accountKind: string;
  classification: string;
  amount: Prisma.Decimal;
};
type Bucket = {
  income: bigint;
  expense: bigint;
  inflow: bigint;
  outflow: bigint;
  netWorth: bigint;
};
const empty = (): Bucket => ({
  income: 0n,
  expense: 0n,
  inflow: 0n,
  outflow: 0n,
  netWorth: 0n,
});
const pair = (data: Map<string, bigint>) =>
  [...data]
    .map(([name, total]) => ({ name, amount: decimal(total) }))
    .sort((a, b) =>
      minor(b.amount) > minor(a.amount)
        ? 1
        : minor(b.amount) < minor(a.amount)
          ? -1
          : a.name.localeCompare(b.name),
    );
function collect(map: Map<string, bigint>, key: string, amount: bigint) {
  map.set(key, (map.get(key) ?? 0n) + amount);
}
const saved = (bucket: Bucket) => bucket.income - bucket.expense;

function output(bucket: Bucket) {
  return {
    income: decimal(bucket.income),
    expenses: decimal(bucket.expense),
    savings: decimal(saved(bucket)),
    inflows: decimal(bucket.inflow),
    outflows: decimal(bucket.outflow),
    cashMovement: decimal(bucket.inflow - bucket.outflow),
    netWorth: decimal(bucket.netWorth),
  };
}

@Injectable()
export class FinanceAnalytics {
  constructor(private readonly finance: FinanceService) {}

  async overview(
    tx: Tx,
    userId: string,
    query: z.output<typeof reporting>,
    merchantName?: string,
  ) {
    const today = await this.finance.today(tx, userId);
    const { start, end } = reportRange(today, query);
    const previousStart = month(start, -1);
    // These owner-wide aggregates benefit from set joins; small or newly seeded ledgers
    // can otherwise produce nested scans when PostgreSQL statistics are sparse.
    await tx.$executeRaw`SET LOCAL enable_nestloop = off`;
    await tx.$executeRaw`SET LOCAL jit = off`;
    const [rows, accounts, opening, activity] = await Promise.all([
      tx.$queryRaw<Row[]>`
        SELECT j.effective_date AS date, j.kind, j.merchant, a.kind AS "accountKind", a.classification,
          coalesce(c.name,a.name) AS name, sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
        FROM journal_transactions j
        JOIN ledger_entries e ON e.journal_id=j.id AND e.user_id=j.user_id
        JOIN ledger_accounts a ON a.id=e.ledger_account_id AND a.user_id=j.user_id
        LEFT JOIN transaction_categories c ON c.user_id=j.user_id AND c.ledger_account_id=a.id
        WHERE j.user_id=${userId}::uuid AND j.effective_date BETWEEN ${previousStart}::date AND ${end}::date
          AND a.kind <> 'equity'
        GROUP BY j.effective_date,j.kind,j.merchant,a.kind,a.classification,coalesce(c.name,a.name)
        ORDER BY j.effective_date
      `,
      this.finance.accountViews(tx, userId, end),
      this.finance.accountViews(tx, userId, advance(start, -1)),
      this.finance.transactions(tx, userId, {
        from: start,
        to: end,
        page: 1,
        limit: 6,
        sort: "desc",
      }),
    ]);
    const spending = new Map<string, bigint>(),
      income = new Map<string, bigint>(),
      merchants = new Map<string, bigint>();
    const daily = new Map<string, Bucket>(),
      monthly = new Map<string, Bucket>(),
      weekly = new Map<string, Bucket>();
    const total = empty(),
      previous = empty();
    for (let cursor = start; cursor <= end; cursor = advance(cursor, 1))
      daily.set(day(cursor), empty());
    for (const row of rows) {
      const value = minor(row.amount.toString());
      const inPeriod = row.date >= start;
      const dailyBucket = daily.get(day(row.date));
      const target = inPeriod ? total : previous;
      if (row.classification === "income") {
        target.income -= value;
        if (dailyBucket) {
          dailyBucket.income -= value;
          collect(income, row.name, -value);
        }
      } else if (row.classification === "expense") {
        target.expense += value;
        if (dailyBucket) {
          dailyBucket.expense += value;
          collect(spending, row.name, value);
          if (row.merchant) collect(merchants, row.merchant, value);
        }
      } else if (dailyBucket) {
        dailyBucket.netWorth += value;
      }
    }
    // Consolidate cash movements by journal before classifying inflows and outflows.
    const cash = await tx.$queryRaw<
      { date: Date; inflow: Prisma.Decimal; outflow: Prisma.Decimal }[]
    >`
      SELECT date, sum(greatest(net,0)) AS inflow, sum(greatest(-net,0)) AS outflow
      FROM (
        SELECT j.effective_date AS date, j.id, sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS net
        FROM journal_transactions j
        JOIN ledger_entries e ON e.journal_id=j.id AND e.user_id=j.user_id
        JOIN ledger_accounts a ON a.id=e.ledger_account_id AND a.user_id=j.user_id
        WHERE j.user_id=${userId}::uuid AND j.effective_date BETWEEN ${start}::date AND ${end}::date
          AND a.kind IN (${cashKinds[0]},${cashKinds[1]},${cashKinds[2]},${cashKinds[3]})
          AND j.kind NOT IN ('opening','adjustment','reversal')
          AND j.id NOT IN (
            SELECT reversal_of_id FROM journal_transactions
            WHERE user_id=${userId}::uuid AND reversal_of_id IS NOT NULL
          )
        GROUP BY j.effective_date,j.id
      ) movement GROUP BY date
    `;
    for (const row of cash) {
      const target = daily.get(day(row.date))!;
      target.inflow = minor(row.inflow.toString());
      target.outflow = minor(row.outflow.toString());
      total.inflow += target.inflow;
      total.outflow += target.outflow;
    }
    let running = opening.reduce(
      (sum, account) =>
        sum +
        minor(account.balance) *
          (account.classification === "asset" ? 1n : -1n),
      0n,
    );
    for (const [date, bucket] of daily) {
      running += bucket.netWorth;
      bucket.netWorth = running;
      const current = new Date(date + "T00:00:00Z");
      const week = day(advance(current, -((current.getUTCDay() + 6) % 7)));
      for (const [target, key] of [
        [monthly, date.slice(0, 7)],
        [weekly, week],
      ] as const) {
        const grouped = target.get(key) ?? empty();
        grouped.income += bucket.income;
        grouped.expense += bucket.expense;
        grouped.inflow += bucket.inflow;
        grouped.outflow += bucket.outflow;
        grouped.netWorth = running;
        target.set(key, grouped);
      }
    }
    const assets = accounts.reduce(
      (sum, account) =>
        sum +
        (account.classification === "asset" ? minor(account.balance) : 0n),
      0n,
    );
    const liabilities = accounts.reduce(
      (sum, account) =>
        sum +
        (account.classification === "liability" ? minor(account.balance) : 0n),
      0n,
    );
    total.netWorth = assets - liabilities;
    const savings = saved(total);
    const available = accounts.some(
      (account) => !account.availableFrom || account.availableFrom <= end,
    );
    const periods = (data: Map<string, Bucket>) =>
      [...data].map(([date, bucket]) => ({ date, ...output(bucket) }));
    const observations = available
      ? [
          ...(total.expense > total.income
            ? ["Recorded expenses exceeded income in this period."]
            : []),
          ...(query.period === "current" &&
          !query.from &&
          previous.expense > 0n &&
          total.expense > previous.expense
            ? [
                "Month-to-date spending exceeds the full previous month's recorded spending.",
              ]
            : []),
          ...(total.expense > 0n &&
          [...spending.values()].some((value) => value * 2n > total.expense)
            ? [
                "One category accounts for more than half of net spending in this period.",
              ]
            : []),
        ]
      : [];
    const merchantTotals = pair(merchants);
    const merchantQuery = normal(merchantName ?? "");
    const exactMerchants = merchantTotals.filter(
      ({ name }) => !merchantQuery || normal(name) === merchantQuery,
    );
    let merchantCandidates: string[] = [];
    if (merchantQuery.length >= 3 && !exactMerchants.length) {
      const rule = await tx.financeRule.findFirst({
        where: {
          userId,
          enabled: true,
          merchantPattern: merchantQuery,
          category: { classification: "expense", archivedAt: null },
        },
        select: { id: true },
      });
      merchantCandidates = merchantTotals
        .map(({ name }) => name)
        .filter((name) => {
          const recorded = normal(name);
          return (
            recorded.startsWith(merchantQuery + " ") ||
            Boolean(rule && recorded.includes(merchantQuery))
          );
        })
        .slice(0, 8);
    }
    return {
      currency: "INR",
      period: { from: day(start), to: day(end) },
      available,
      ...output(total),
      assets: decimal(assets),
      liabilities: decimal(liabilities),
      savingsRate: ratio(savings, total.income),
      averageDailySpending: decimal(total.expense / BigInt(daily.size)),
      previousIncome: decimal(previous.income),
      previousExpenses: decimal(previous.expense),
      spendingChange: ratio(total.expense - previous.expense, previous.expense),
      spending: pair(spending),
      incomeSources: pair(income),
      merchants: exactMerchants.slice(0, 30),
      ...(merchantQuery ? { merchantCandidates } : {}),
      daily: periods(daily),
      monthly: periods(monthly),
      weekly: periods(weekly),
      accounts,
      recent: activity.items,
      observations,
    };
  }

  /**
   * Net expenses (debits minus credits on expense ledger accounts) by calendar
   * month and category over [from, until). This is the same recognition rule
   * as `overview`: transfers, card repayments, loan principal and
   * disbursements never touch an expense account; refunds and reversals credit
   * it; unposted statement rows are not in the ledger.
   */
  async expensesByMonth(tx: Tx, owner: string, from: Date, until: Date) {
    const rows = await tx.$queryRaw<
      {
        month: Date;
        key: string;
        categoryId: string | null;
        name: string;
        archived: boolean;
        amount: Prisma.Decimal;
      }[]
    >`
      WITH per_account AS MATERIALIZED (${this.monthlyByAccount(owner, from, until)})
      SELECT p.month, coalesce(c.id, a.id)::text AS key, c.id::text AS "categoryId",
        coalesce(c.name, a.name) AS name, (c.archived_at IS NOT NULL) AS archived,
        sum(p.amount) AS amount
      FROM per_account p
      JOIN ledger_accounts a ON a.id=p.ledger_account_id AND a.user_id=${owner}::uuid
        AND a.classification='expense'
      LEFT JOIN transaction_categories c ON c.user_id=${owner}::uuid AND c.ledger_account_id=a.id
      GROUP BY 1, 2, 3, 4, 5
    `;
    return rows.map((row) => ({
      month: day(row.month),
      key: row.key,
      categoryId: row.categoryId,
      name: row.name,
      archived: row.archived,
      amount: minor(row.amount.toString()),
    }));
  }

  /**
   * Net debit movement per ledger account and calendar month over
   * [from, until). Journals in range drive the plan and each journal's entries
   * are read through the journal_id index (fenced LATERAL); the result is
   * materialized before the account join. A newly active owner is absent from
   * PostgreSQL's per-value statistics until autoanalyze runs, and the unfenced
   * join then degraded to a quadratic nested loop (12.5 s for 10,000 journals;
   * scripts/investigate-query-plans.mjs). This form measured 22 ms both before
   * and after ANALYZE with identical results.
   */
  private monthlyByAccount(owner: string, from: Date, until: Date) {
    return Prisma.sql`
      SELECT date_trunc('month', j.effective_date)::date AS month, e.ledger_account_id,
        sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
      FROM journal_transactions j
      CROSS JOIN LATERAL (
        SELECT le.ledger_account_id, le.direction, le.amount FROM ledger_entries le
        WHERE le.journal_id = j.id AND le.user_id = j.user_id
        OFFSET 0
      ) e
      WHERE j.user_id=${owner}::uuid AND j.effective_date >= ${from}::date
        AND j.effective_date < ${until}::date
      GROUP BY 1, 2`;
  }

  /** Recorded income by calendar month over [from, until). */
  async incomeByMonth(tx: Tx, owner: string, from: Date, until: Date) {
    const rows = await tx.$queryRaw<{ month: Date; amount: Prisma.Decimal }[]>`
      WITH per_account AS MATERIALIZED (${this.monthlyByAccount(owner, from, until)})
      SELECT p.month, -sum(p.amount) AS amount
      FROM per_account p
      JOIN ledger_accounts a ON a.id=p.ledger_account_id AND a.user_id=${owner}::uuid
        AND a.classification='income'
      GROUP BY 1
    `;
    return new Map(rows.map((row) => [day(row.month), minor(row.amount.toString())]));
  }

  async recentExpenses(tx: Tx, owner: string, from: Date, to: Date) {
    const result = await this.finance.transactions(
      tx,
      owner,
      {
        from,
        to,
        page: 1,
        limit: 5,
        sort: "desc",
      },
      {
        kind: { in: ["expense", "card_purchase"] },
        sealed: true,
        reversal: { is: null },
      },
    );
    return result.items;
  }

  async history(
    tx: Tx,
    userId: string,
    id: string,
    query: z.output<typeof reporting>,
  ) {
    const account = await this.finance.account(tx, userId, id);
    const { start, end } = reportRange(
      await this.finance.today(tx, userId),
      query,
    );
    let balance = await this.finance.accountBalance(
      tx,
      userId,
      account,
      advance(start, -1),
    );
    const changes = await tx.$queryRaw<
      { date: Date; amount: Prisma.Decimal }[]
    >`
      SELECT j.effective_date AS date,sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
      FROM ledger_entries e CROSS JOIN LATERAL (
        SELECT effective_date FROM journal_transactions
        WHERE id=e.journal_id AND effective_date BETWEEN ${start}::date AND ${end}::date OFFSET 0
      ) j
      WHERE e.user_id=${userId}::uuid AND e.ledger_account_id=${id}::uuid
      GROUP BY j.effective_date
    `;
    const lookup = new Map(
      changes.map((item) => [day(item.date), minor(item.amount.toString())]),
    );
    const points = [];
    for (let cursor = start; cursor <= end; cursor = advance(cursor, 1)) {
      const date = day(cursor);
      balance +=
        (lookup.get(date) ?? 0n) *
        (account.classification === "liability" ? -1n : 1n);
      points.push({ date, balance: decimal(balance) });
    }
    return {
      currency: "INR",
      period: { from: day(start), to: day(end) },
      points,
    };
  }
}
