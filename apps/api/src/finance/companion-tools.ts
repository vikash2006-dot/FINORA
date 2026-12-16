import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { FinanceAnalytics } from "./analytics";
import { decimal, minor, normal, ratio } from "./domain";

export const companionToolContracts = {
  summary: {
    purpose: "Income, net expenses, savings and net worth",
    maxMetrics: 4,
  },
  expenses: { purpose: "Net expenses", maxMetrics: 1 },
  income: { purpose: "Recognized income", maxMetrics: 1 },
  netWorth: { purpose: "Net worth, assets and liabilities", maxMetrics: 3 },
  accountHistory: {
    purpose: "End-of-day balance for one confirmed account",
    maxMetrics: 20,
  },
  savingsHistory: {
    purpose: "Recorded savings by calendar month",
    maxMetrics: 13,
  },
  interestPaid: { purpose: "Recorded interest expenses", maxMetrics: 1 },
  spendingChange: {
    purpose: "Expense category changes across two reporting periods",
    maxMetrics: 12,
  },
  netWorthHistory: { purpose: "End-of-day net worth history", maxMetrics: 20 },
  merchants: { purpose: "Recorded spending by merchant", maxMetrics: 12 },
  recentExpenses: {
    purpose: "Five most recent active posted expenses and card purchases",
    maxMetrics: 5,
  },
  recent: { purpose: "Most recent posted transactions", maxMetrics: 20 },
  savings: { purpose: "Savings and savings rate", maxMetrics: 2 },
  cashFlow: {
    purpose: "Net cash movement, income and net expenses",
    maxMetrics: 3,
  },
  accounts: { purpose: "Account balances", maxMetrics: 20 },
  liabilities: {
    purpose: "Outstanding total and account liabilities",
    maxMetrics: 13,
  },
  categories: { purpose: "Net expenses by category", maxMetrics: 12 },
  quality: {
    purpose: "Statement import coverage and pending rows",
    maxMetrics: 0,
  },
  comparison: {
    purpose: "Prior-month comparison with absolute and relative changes",
    maxMetrics: 9,
  },
  spendingEntity: {
    purpose: "Net spending for an exact merchant or category",
    maxMetrics: 20,
  },
  accountEntity: {
    purpose: "Balances for an exact account name",
    maxMetrics: 20,
  },
  creditUtilization: {
    purpose: "Credit utilization using recorded positive limits",
    maxMetrics: 12,
  },
} as const;

type CompanionTool = keyof typeof companionToolContracts;
export const companionTool = z.enum(
  Object.keys(companionToolContracts) as CompanionTool[],
);
export const companionPeriod = z.enum([
  "current",
  "previous",
  "three",
  "six",
  "year",
]);

export const companionQuery = z
  .strictObject({
    intent: companionTool,
    period: companionPeriod.default("current"),
    entity: z.string().trim().min(1).max(80).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    compareFrom: z.iso.date().optional(),
    compareTo: z.iso.date().optional(),
    conversationId: z.uuid().optional(),
    runId: z.uuid().optional(),
    requestKey: z.uuid().optional(),
    parentTurnId: z.uuid().optional(),
  })
  .refine(
    (value) =>
      Boolean(value.entity) ===
      ["spendingEntity", "accountEntity", "accountHistory"].includes(
        value.intent,
      ),
  )
  .refine(
    (value) =>
      (!value.conversationId || Boolean(value.requestKey)) &&
      (!value.parentTurnId || Boolean(value.conversationId)) &&
      Boolean(value.from) === Boolean(value.to) &&
      Boolean(value.compareFrom) === Boolean(value.compareTo) &&
      (!value.compareFrom ||
        (["comparison", "spendingChange"].includes(value.intent) &&
          Boolean(value.from))),
  );
type Metric = {
  label: string;
  value: string;
  unit?: "percent" | "percentage_points";
};

export type CompanionQuery = z.infer<typeof companionQuery>;

@Injectable()
export class CompanionTools {
  constructor(private readonly analytics: FinanceAnalytics) {}

  async read(
    tx: Prisma.TransactionClient,
    owner: string,
    data: CompanionQuery,
  ) {
    if (data.intent === "quality") {
      const imports = await tx.statementImport.groupBy({
        by: ["state"],
        where: { userId: owner },
        _count: { _all: true },
      });
      const queued = await tx.statementRow.count({
        where: {
          userId: owner,
          decision: "approved",
          journalId: null,
          job: { state: { in: ["review", "posting"] } },
        },
      });
      const committed = await tx.statementRow.count({
        where: {
          userId: owner,
          journalId: { not: null },
          job: { state: { in: ["posting", "posted"] } },
        },
      });
      return {
        owner,
        report: {
          title: "Statement coverage",
          rows: { approvedUnposted: queued, posted: committed },
          metrics: [],
          imports: imports.map((item) => ({
            state: item.state,
            count: item._count._all,
          })),
          source: "Statement imports",
          limitation:
            "Only committed ledger entries contribute to financial reports.",
        },
      };
    }
    const accountTool =
      data.intent === "accountEntity" || data.intent === "accountHistory";
    const accountQualifier = accountTool
      ? data.entity?.match(/^(.+) as ([\p{L} ]+)$/u)
      : undefined;
    const spendingQualifier =
      data.intent === "spendingEntity"
        ? data.entity?.match(/^(.+) as (merchant|category)$/)
        : undefined;
    const entity =
      accountQualifier?.[1] ?? spendingQualifier?.[1] ?? data.entity ?? "";
    const reporting = {
      period: data.period,
      from: data.from ? new Date(data.from + "T00:00:00Z") : undefined,
      to: data.to ? new Date(data.to + "T00:00:00Z") : undefined,
    };
    const report = await this.analytics.overview(
      tx,
      owner,
      reporting,
      data.intent === "spendingEntity" ? entity : undefined,
    );
    const metric = (label: string, value: string): Metric => ({
      label,
      value,
    });
    const typeName = (kind: string) => kind.replaceAll("_", " ");
    const sameEntity = (name: string) => normal(name) === normal(entity);
    const sameAccountType = (kind: string, type: string) => {
      const recorded = normal(typeName(kind));
      const requested = normal(type);
      return recorded === requested || recorded + "s" === requested;
    };
    const exactAccounts = report.accounts.filter(
      (account) =>
        sameEntity(account.name) &&
        (!accountQualifier ||
          sameAccountType(account.kind, accountQualifier[2])),
    );
    const matchingAccounts =
      exactAccounts.length || accountQualifier
        ? exactAccounts
        : report.accounts.filter((account) =>
            sameAccountType(account.kind, entity),
          );
    // Recorded account names containing every requested word. These are only
    // offered for confirmation; no balance is calculated from a partial match.
    const words = normal(entity).split(" ").filter(Boolean);
    const accountCandidates =
      accountTool && !matchingAccounts.length && normal(entity).length >= 3
        ? report.accounts.filter((account) => {
            const name = normal(account.name).split(" ");
            return words.every((word) => name.includes(word));
          })
        : [];
    const merchantMatches =
      spendingQualifier?.[2] === "category" ? [] : report.merchants;
    const categoryMatches =
      spendingQualifier?.[2] === "merchant"
        ? []
        : report.spending.filter((match) => sameEntity(match.name));
    const dates = `from ${report.period.from} to ${report.period.to}`;
    const accountChoices =
      matchingAccounts.length > 1 ? matchingAccounts : accountCandidates;
    const clarification =
      accountTool && accountChoices.length
        ? {
            message:
              matchingAccounts.length > 1
                ? "Several accounts match. Choose the account you meant."
                : "No account has exactly that name. Choose the recorded account you meant.",
            choices: [
              ...new Set(
                accountChoices
                  .slice(0, 12)
                  .map(
                    (account) =>
                      `What is the ${data.intent === "accountHistory" ? "balance history" : "balance"} of ${account.name} as ${typeName(account.kind)} ${dates}?`,
                  ),
              ),
            ],
          }
        : data.intent === "spendingEntity" &&
            merchantMatches.length &&
            categoryMatches.length
          ? {
              message:
                "This name matches a merchant and a category. Choose which one to use.",
              choices: ["merchant", "category"].map(
                (kind) =>
                  `How much did I spend on ${entity} as ${kind} ${dates}?`,
              ),
            }
          : data.intent === "spendingEntity" &&
              spendingQualifier?.[2] !== "category" &&
              !merchantMatches.length &&
              !categoryMatches.length &&
              report.merchantCandidates?.length
            ? {
                message: "Choose the recorded merchant you meant.",
                choices: report.merchantCandidates.map(
                  (name) =>
                    `How much did I spend on ${name} as merchant ${dates}?`,
                ),
              }
            : undefined;
    const metrics: Record<Exclude<typeof data.intent, "quality">, Metric[]> = {
      summary: [
        metric("Income", report.income),
        metric("Net expenses", report.expenses),
        metric("Savings", report.savings),
        metric("Net worth", report.netWorth),
      ],
      expenses: [metric("Net expenses", report.expenses)],
      income: [metric("Income", report.income)],
      netWorth: [
        metric("Net worth", report.netWorth),
        metric("Assets", report.assets),
        metric("Liabilities", report.liabilities),
      ],
      accountHistory: [],
      savingsHistory: report.monthly.map((point) =>
        metric(point.date, point.savings),
      ),
      interestPaid: [
        metric(
          "Recorded interest expenses",
          report.spending.find(({ name }) => normal(name) === "interest")
            ?.amount ?? "0.00",
        ),
      ],
      spendingChange: [],
      netWorthHistory: report.daily
        .slice(-20)
        .map((point) => metric(point.date, point.netWorth)),
      merchants: report.merchants
        .slice(0, 12)
        .map(({ name, amount }) => metric(name, amount)),
      recentExpenses: [],
      recent: report.recent
        .filter((entry) => entry.status === "posted")
        .map((entry) => metric(`${entry.date} · ${entry.kind}`, entry.amount)),
      savings: [
        metric("Savings", report.savings),
        ...(report.savingsRate === null
          ? []
          : [
              {
                label: "Savings rate",
                value: report.savingsRate,
                unit: "percent" as const,
              },
            ]),
      ],
      cashFlow: [
        metric("Net cash movement", report.cashMovement),
        metric("Income", report.income),
        metric("Net expenses", report.expenses),
      ],
      accounts: report.accounts
        .slice(0, 20)
        .map((account) => metric(account.name, account.balance)),
      liabilities: [
        metric("Liabilities", report.liabilities),
        ...report.accounts
          .filter((account) => account.classification === "liability")
          .slice(0, 12)
          .map((account) => metric(account.name, account.balance)),
      ],
      accountEntity: clarification
        ? []
        : matchingAccounts.map((account) =>
            metric(account.name, account.balance),
          ),
      spendingEntity: clarification
        ? []
        : [
            ...merchantMatches.map((match) =>
              metric(match.name + " · Merchant", match.amount),
            ),
            ...categoryMatches.map((match) =>
              metric(match.name + " · Category", match.amount),
            ),
          ],
      creditUtilization: report.accounts
        .filter((account) => account.kind === "credit_card")
        .slice(0, 12)
        .flatMap((account) => {
          const limit = (account.metadata as { creditLimit?: string })
            .creditLimit;
          const value = limit
            ? ratio(minor(account.balance), minor(limit))
            : null;
          return value === null
            ? []
            : [{ label: account.name, value, unit: "percent" as const }];
        }),
      categories: report.spending
        .slice(0, 12)
        .map(({ name, amount }) => metric(name, amount)),
      comparison: [
        metric("Selected period expenses", report.expenses),
        metric("Previous month expenses", report.previousExpenses),
      ],
    };
    let values = metrics[data.intent];
    if (data.intent === "recentExpenses") {
      const expenses = await this.analytics.recentExpenses(
        tx,
        owner,
        new Date(report.period.from + "T00:00:00Z"),
        new Date(report.period.to + "T00:00:00Z"),
      );
      values = expenses.map((entry) =>
        metric(`${entry.date} · ${entry.merchant || entry.kind}`, entry.amount),
      );
    }
    if (data.intent === "accountHistory" && matchingAccounts.length === 1) {
      const account = matchingAccounts[0];
      const history = await this.analytics.history(
        tx,
        owner,
        account.id,
        reporting,
      );
      values = history.points
        .slice(-20)
        .map((point) => metric(point.date, point.balance));
    }
    let unequalComparison = false;
    let comparisonPeriod: { from: string; to: string } | undefined;
    if (data.intent === "comparison" || data.intent === "spendingChange") {
      const previous = new Date(report.period.from + "T00:00:00Z");
      previous.setUTCDate(0);
      const first = new Date(
        Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth(), 1),
      );
      const earlier = await this.analytics.overview(tx, owner, {
        period: "current",
        from: data.compareFrom
          ? new Date(data.compareFrom + "T00:00:00Z")
          : first,
        to: data.compareTo ? new Date(data.compareTo + "T00:00:00Z") : previous,
      });
      comparisonPeriod = earlier.period;
      unequalComparison =
        Date.parse(report.period.to) - Date.parse(report.period.from) !==
        Date.parse(earlier.period.to) - Date.parse(earlier.period.from);
      if (data.intent === "spendingChange") {
        const before = new Map(
          earlier.spending.map(({ name, amount }) => [name, minor(amount)]),
        );
        const after = new Map(
          report.spending.map(({ name, amount }) => [name, minor(amount)]),
        );
        values = [...new Set([...before.keys(), ...after.keys()])]
          .map((name) => ({
            name,
            difference: (after.get(name) ?? 0n) - (before.get(name) ?? 0n),
          }))
          .filter(({ difference }) => difference !== 0n)
          .sort((a, b) =>
            a.difference === b.difference
              ? a.name.localeCompare(b.name)
              : a.difference > b.difference
                ? -1
                : 1,
          )
          .map(({ name, difference }) => metric(name, decimal(difference)));
      } else {
        values = [
          values[0],
          metric(
            earlier.period.from + " to " + earlier.period.to,
            earlier.expenses,
          ),
        ];
        for (const [label, key] of [
          ["Income", "income"],
          ["Expenses", "expenses"],
          ["Savings", "savings"],
        ] as const) {
          const base = minor(earlier[key]);
          const delta = minor(report[key]) - base;
          values.push(metric(label + " change", decimal(delta)));
          const change = ratio(delta, base);
          if (change !== null)
            values.push({
              label: label + " change rate",
              value: change,
              unit: "percent",
            });
        }
        if (report.savingsRate !== null && earlier.savingsRate !== null)
          values.push({
            label: "Savings rate change",
            unit: "percentage_points",
            value: decimal(
              minor(report.savingsRate) - minor(earlier.savingsRate),
            ),
          });
      }
    }
    return {
      owner,
      report: {
        title: "Recorded financial data",
        chart: ["netWorthHistory", "accountHistory", "savingsHistory"].includes(
          data.intent,
        )
          ? ("line" as const)
          : data.intent === "comparison"
            ? ("comparison" as const)
            : ["merchants", "categories", "spendingChange"].includes(
                  data.intent,
                )
              ? ("bar" as const)
              : null,
        period: report.period,
        ...(comparisonPeriod ? { comparisonPeriod } : {}),
        ...(data.intent === "accountHistory"
          ? { seriesLabel: "Account balance" }
          : data.intent === "savingsHistory"
            ? { seriesLabel: "Monthly savings" }
            : data.intent === "spendingChange"
              ? { seriesLabel: "Change in net expenses" }
              : {}),
        ...(clarification ? { clarification } : {}),
        metrics: values.slice(
          0,
          companionToolContracts[data.intent].maxMetrics,
        ),
        dataAvailability: report.available
          ? ("recorded" as const)
          : ("limited" as const),
        source: "FINORA posted ledger",
        limitation: clarification
          ? clarification.message
          : !values.length && data.entity
            ? "No exact recorded match was found in this period. Check the recorded name and try again."
            : !values.length && data.intent === "creditUtilization"
              ? "Utilization is unavailable without a recorded card and positive credit limit."
              : unequalComparison
                ? "The reporting periods cover different numbers of days. Changes compare their recorded totals."
                : report.available
                  ? "These figures cover the records you have posted in FINORA."
                  : "FINORA has limited recorded data for this period. Zero in the ledger does not establish zero activity elsewhere.",
      },
    };
  }
}

export type CompanionReport = Awaited<
  ReturnType<CompanionTools["read"]>
>["report"];

const metricContract = z.strictObject({
  label: z.string().min(1).max(180),
  value: z.string().regex(/^-?[0-9]{1,20}\.[0-9]{2}$/),
  unit: z.enum(["percent", "percentage_points"]).optional(),
});
const ledgerContract = z.strictObject({
  title: z.string(),
  chart: z.enum(["line", "comparison", "bar"]).nullable(),
  period: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
  comparisonPeriod: z
    .strictObject({ from: z.iso.date(), to: z.iso.date() })
    .optional(),
  seriesLabel: z.string().min(1).max(50).optional(),
  metrics: z.array(metricContract).max(25),
  clarification: z
    .strictObject({
      message: z.string().min(1).max(180),
      choices: z.array(z.string().min(1).max(240)).min(1).max(12),
    })
    .optional(),
  dataAvailability: z.enum(["recorded", "limited"]).optional(),
  source: z.literal("FINORA posted ledger"),
  limitation: z.string(),
});
const importContract = z.strictObject({
  title: z.string(),
  rows: z.strictObject({
    approvedUnposted: z.number().int().nonnegative(),
    posted: z.number().int().nonnegative(),
  }),
  metrics: z.tuple([]),
  imports: z
    .array(
      z.strictObject({
        state: z.enum([
          "uploaded",
          "processing",
          "failed",
          "needs_mapping",
          "review",
          "posting",
          "posted",
          "reversed",
          "cancelled",
        ]),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(12),
  source: z.literal("Statement imports"),
  limitation: z.string(),
});

export function hasBoundToolOutput(
  tool: CompanionTool,
  report: unknown,
): report is CompanionReport {
  if (tool === "quality") return importContract.safeParse(report).success;
  const result = ledgerContract.safeParse(report);
  return (
    result.success &&
    result.data.metrics.length <= companionToolContracts[tool].maxMetrics
  );
}
