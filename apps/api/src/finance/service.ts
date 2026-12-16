import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type LedgerAccount } from "@prisma/client";
import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  accountCreate,
  accountEdit,
  assetKinds,
  cardDetails,
  loanDetails,
  categoryCreate,
  decimal,
  expenseCategories,
  flip,
  incomeCategories,
  line,
  localDay,
  minor,
  normal,
  refund,
  signed,
  validDate,
  verifyLines,
  type Line,
  posting,
  adjustment,
  filters,
} from "./domain";
import { parse } from "../common/validation";
import { postingLines } from "./posting";

export type Tx = Prisma.TransactionClient;
const financial = { classification: { in: ["asset", "liability"] as const } };
export const journalInclude = {
  entries: { include: { ledgerAccount: true } },
  category: true,
  reversal: { select: { id: true } },
  replacement: { select: { id: true } },
} satisfies Prisma.FinancialJournalInclude;
type Journal = Prisma.FinancialJournalGetPayload<{
  include: typeof journalInclude;
}>;
type Payload = z.output<typeof posting>;

const moneyKeys = new Set([
  "amount",
  "balance",
  "opening",
  "principal",
  "interest",
  "fees",
  "creditLimit",
  "originalPrincipal",
  "annualRate",
  "emi",
]);
function canonical(value: unknown, field?: string): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => canonical(item));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item, key)]),
    );
  if (typeof value === "string" && field && moneyKeys.has(field))
    return decimal(minor(value));
  return value;
}
export function transactionView(row: Journal) {
  const accounts = row.entries.filter((entry) =>
    ["asset", "liability"].includes(entry.ledgerAccount.classification),
  );
  const left =
    accounts.find((entry) => entry.direction === "credit") ?? accounts[0];
  const total = row.entries
    .filter((entry) => entry.direction === "debit")
    .reduce((sum, entry) => sum + minor(entry.amount.toString()), 0n);
  return {
    id: row.id,
    kind: row.kind,
    date: row.effectiveDate.toISOString().slice(0, 10),
    currency: row.currency,
    categoryId: row.categoryId,
    category: row.category?.name ?? null,
    merchant: row.merchant,
    description: row.description,
    amount: decimal(total),
    tags: row.tags,
    source: row.source,
    createdAt: row.createdAt,
    originalId: row.originalId,
    reversalId: row.reversal?.id ?? null,
    replacementId: row.replacement?.id ?? null,
    status: row.reversal ? "reversed" : "posted",
    accounts: accounts.map((entry) => ({
      id: entry.ledgerAccountId,
      name: entry.ledgerAccount.name,
      kind: entry.ledgerAccount.kind,
      direction: entry.direction,
    })),
    accountId: left?.ledgerAccountId ?? null,
    counterpartId: row.counterpartId,
    ...(row.kind === "loan_repayment"
      ? {
          principal: decimal(
            row.entries
              .filter(
                (entry) => entry.ledgerAccount.classification === "liability",
              )
              .reduce((sum, entry) => sum + minor(entry.amount.toString()), 0n),
          ),
          interest: decimal(
            row.entries
              .filter((entry) => entry.ledgerAccount.name === "Interest")
              .reduce((sum, entry) => sum + minor(entry.amount.toString()), 0n),
          ),
          fees: decimal(
            row.entries
              .filter(
                (entry) => entry.ledgerAccount.name === "Fees and charges",
              )
              .reduce((sum, entry) => sum + minor(entry.amount.toString()), 0n),
          ),
        }
      : {}),
  };
}

@Injectable()
export class FinanceService {
  async today(tx: Tx, userId: string) {
    return localDay(
      (
        await tx.userProfile.findUniqueOrThrow({
          where: { userId },
          select: { timezone: true },
        })
      ).timezone,
    );
  }

  async operation(
    tx: Tx,
    userId: string,
    operation: string,
    key: string,
    payload: unknown,
    work: () => Promise<Prisma.InputJsonObject>,
  ) {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(canonical(payload)))
      .digest("hex");
    const where = { userId_operation_key: { userId, operation, key } };
    const before = await tx.financeOperation.findUnique({ where });
    if (before) {
      if (before.fingerprint !== fingerprint) throw new ConflictException();
      return before.result;
    }
    const result = await work();
    await tx.financeOperation.create({
      data: { userId, operation, key, fingerprint, result },
    });
    return result;
  }

  async audit(
    tx: Tx,
    userId: string,
    action: string,
    resourceType: string,
    resourceId: string,
  ) {
    await tx.auditLog.create({
      data: { userId, action, resourceType, resourceId },
    });
  }

  async account(
    tx: Tx,
    userId: string,
    id: string,
    date?: Date,
    allowArchived = false,
  ) {
    const account = await tx.ledgerAccount.findFirst({
      where: {
        userId,
        id,
        classification: { in: [...financial.classification.in] },
      },
    });
    if (!account) throw new NotFoundException();
    if (
      date &&
      ((!allowArchived && account.archivedAt) ||
        (account.availableFrom && date < account.availableFrom))
    )
      throw new ConflictException();
    return account;
  }

  async balances(tx: Tx, userId: string, asOf: Date) {
    // Keep the date lookup on the journal primary key for each indexed account entry.
    const entries = await tx.$queryRaw<
      { ledgerAccountId: string; direction: string; amount: Prisma.Decimal }[]
    >`
      SELECT a.id AS "ledgerAccountId", totals.direction, totals.amount
      FROM ledger_accounts a
      CROSS JOIN LATERAL (
        SELECT e.direction::text, sum(e.amount) AS amount
        FROM ledger_entries e
        CROSS JOIN LATERAL (
          SELECT id FROM journal_transactions
          WHERE id=e.journal_id AND effective_date<=${asOf}::date OFFSET 0
        ) j
        WHERE e.user_id=${userId}::uuid AND e.ledger_account_id=a.id
        GROUP BY e.direction
      ) totals
      WHERE a.user_id=${userId}::uuid AND a.classification IN ('asset','liability')
    `;
    const result = new Map<string, bigint>();
    for (const entry of entries)
      result.set(
        entry.ledgerAccountId,
        (result.get(entry.ledgerAccountId) ?? 0n) +
          (entry.direction === "debit" ? 1n : -1n) *
            minor(entry.amount.toString()),
      );
    return result;
  }

  async accountViews(tx: Tx, userId: string, asOf: Date) {
    const accounts = await tx.ledgerAccount.findMany({
      where: { userId, classification: { in: ["asset", "liability"] } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const balances = await this.balances(tx, userId, asOf);
    return accounts.map(({ userId: owner, ...account }) => {
      void owner;
      return {
        ...account,
        balance: decimal(
          (balances.get(account.id) ?? 0n) *
            (account.classification === "liability" ? -1n : 1n),
        ),
      };
    });
  }

  private async equity(tx: Tx, userId: string) {
    return (
      (await tx.ledgerAccount.findFirst({
        where: { userId, kind: "equity" },
      })) ??
      tx.ledgerAccount.create({
        data: {
          userId,
          classification: "equity",
          kind: "equity",
          name: "Opening balances and adjustments",
        },
      })
    );
  }

  private async write(
    tx: Tx,
    userId: string,
    data: Omit<
      Prisma.FinancialJournalUncheckedCreateInput,
      "userId" | "entries"
    >,
    lines: Line[],
  ) {
    verifyLines(lines);
    const row = await tx.financialJournal.create({ data: { ...data, userId } });
    await tx.ledgerEntry.createMany({
      data: lines.map(({ amount, ...entry }) => ({
        ...entry,
        amount: decimal(amount),
        userId,
        journalId: row.id,
      })),
    });
    await tx.financialJournal.update({
      where: { id: row.id },
      data: { sealed: true },
    });
    await this.audit(tx, userId, data.kind, "financial_journal", row.id);
    return row;
  }

  async createAccount(
    tx: Tx,
    userId: string,
    data: z.output<typeof accountCreate>,
  ) {
    validDate(data.openingDate, await this.today(tx, userId));
    const classification = assetKinds.includes(data.kind)
      ? "asset"
      : "liability";
    const { opening, openingDate, metadata, ...fields } = data;
    const row = await tx.ledgerAccount.create({
      data: {
        ...fields,
        userId,
        classification,
        availableFrom: openingDate,
        metadata: this.accountMetadata(data.kind, metadata),
      },
    });
    if (minor(opening) !== 0n) {
      const equity = await this.equity(tx, userId);
      const direction = classification === "asset" ? "debit" : "credit";
      await this.write(
        tx,
        userId,
        { kind: "opening", effectiveDate: openingDate },
        [
          line(row.id, direction, minor(opening)),
          line(equity.id, flip(direction), minor(opening)),
        ],
      );
    }
    await this.audit(tx, userId, "created", "financial_account", row.id);
    return { id: row.id };
  }

  private accountMetadata(kind: string, value: unknown) {
    if (value === undefined) return undefined;
    if (assetKinds.includes(kind)) throw new BadRequestException();
    return kind === "credit_card"
      ? parse(cardDetails, value)
      : parse(loanDetails, value);
  }

  async editAccount(
    tx: Tx,
    userId: string,
    id: string,
    data: z.output<typeof accountEdit>,
  ) {
    const account = await this.account(tx, userId, id);
    const { metadata, ...fields } = data;
    const validated = this.accountMetadata(account.kind, metadata);
    const existing =
      account.metadata &&
      typeof account.metadata === "object" &&
      !Array.isArray(account.metadata)
        ? account.metadata
        : {};
    await tx.ledgerAccount.update({
      where: { id },
      data: {
        ...fields,
        metadata:
          validated === undefined
            ? undefined
            : ({ ...existing, ...validated } as Prisma.InputJsonObject),
      },
    });
    await this.audit(tx, userId, "updated", "financial_account", id);
    return { id };
  }

  async accountStatus(
    tx: Tx,
    userId: string,
    id: string,
    action: "archive" | "restore" | "delete",
  ) {
    await this.account(tx, userId, id);
    if (action === "delete") {
      if (
        (await tx.ledgerEntry.findFirst({
          where: { userId, ledgerAccountId: id },
          select: { id: true },
        })) ||
        (await tx.financialJournal.findFirst({
          where: { userId, counterpartId: id },
          select: { id: true },
        }))
      )
        throw new ConflictException();
      await tx.ledgerAccount.delete({ where: { id } });
    } else
      await tx.ledgerAccount.update({
        where: { id },
        data: { archivedAt: action === "archive" ? new Date() : null },
      });
    await this.audit(tx, userId, action, "financial_account", id);
    return { id };
  }

  async adjust(
    tx: Tx,
    userId: string,
    id: string,
    data: z.output<typeof adjustment>,
  ) {
    validDate(data.date, await this.today(tx, userId));
    const account = await this.account(tx, userId, id, data.date);
    const balance = (await this.balances(tx, userId, data.date)).get(id) ?? 0n;
    const desired =
      minor(data.balance) * (account.classification === "liability" ? -1n : 1n);
    const change = desired - balance;
    if (!change) throw new ConflictException();
    const equity = await this.equity(tx, userId);
    const direction = change > 0n ? "debit" : "credit";
    const magnitude = change > 0n ? change : -change;
    const journal = await this.write(
      tx,
      userId,
      {
        kind: "adjustment",
        effectiveDate: data.date,
        description: data.description,
      },
      [
        line(id, direction, magnitude),
        line(equity.id, flip(direction), magnitude),
      ],
    );
    if (
      account.classification === "liability" &&
      account.kind !== "credit_card"
    )
      await this.checkLoan(tx, userId, id);
    return { id: journal.id };
  }

  async categories(tx: Tx, userId: string) {
    const existing = await tx.financeCategory.count({
      where: { userId, system: true },
    });
    if (!existing) {
      for (const name of incomeCategories)
        await this.addCategory(
          tx,
          userId,
          { name, classification: "income" },
          true,
        );
      for (const name of expenseCategories)
        await this.addCategory(
          tx,
          userId,
          { name, classification: "expense" },
          true,
        );
    }
    return tx.financeCategory.findMany({
      where: { userId },
      orderBy: [{ classification: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        classification: true,
        colour: true,
        icon: true,
        archivedAt: true,
        system: true,
      },
    });
  }

  async addCategory(
    tx: Tx,
    userId: string,
    data: z.output<typeof categoryCreate>,
    system = false,
  ) {
    const normalizedName = normal(data.name);
    if (
      await tx.financeCategory.findFirst({
        where: { userId, classification: data.classification, normalizedName },
      })
    )
      throw new ConflictException();
    const account = await tx.ledgerAccount.create({
      data: {
        userId,
        name: data.name,
        kind: "category",
        classification: data.classification,
      },
    });
    return tx.financeCategory.create({
      data: {
        ...data,
        normalizedName,
        userId,
        system,
        ledgerAccountId: account.id,
      },
      select: { id: true, name: true, classification: true },
    });
  }

  async category(tx: Tx, userId: string, id: string) {
    const item = await tx.financeCategory.findFirst({
      where: { id, userId },
      include: { ledgerAccount: true },
    });
    if (!item) throw new NotFoundException();
    return item;
  }

  async suggestion(
    tx: Tx,
    userId: string,
    classification: "income" | "expense",
    merchant?: string,
    preferHistory = false,
  ) {
    await this.categories(tx, userId);
    const text = normal(merchant ?? "");
    const rules = text
      ? await tx.financeRule.findMany({
          where: {
            userId,
            enabled: true,
            category: { classification, archivedAt: null },
          },
          include: { category: true },
          orderBy: [{ priority: "desc" }, { id: "asc" }],
        })
      : [];
    const match = rules.find((rule) => text.includes(rule.merchantPattern));
    if (match) return this.category(tx, userId, match.categoryId);
    if (merchant && preferHistory) {
      const previous = await tx.financialJournal.findFirst({
        where: {
          userId,
          merchant: { equals: merchant, mode: "insensitive" },
          reversal: null,
          kind: {
            in:
              classification === "income"
                ? ["income"]
                : ["expense", "card_purchase"],
          },
          category: { classification, archivedAt: null },
        },
        orderBy: [{ effectiveDate: "desc" }, { id: "desc" }],
        select: { categoryId: true },
      });
      if (previous?.categoryId)
        return this.category(tx, userId, previous.categoryId);
    }
    const defaults: [RegExp, string][] = [
      [/swiggy|zomato/, "Dining"],
      [/\b(uber|ola)\b/, "Transport"],
      [/netflix|spotify/, "Subscriptions"],
      [/electricity|power bill/, "Utilities"],
    ];
    const name =
      (classification === "expense" &&
        defaults.find(([pattern]) => pattern.test(text))?.[1]) ||
      (classification === "income" ? "Other income" : "Other expenses");
    const result = await tx.financeCategory.findFirst({
      where: {
        userId,
        normalizedName: normal(name),
        classification,
        archivedAt: null,
      },
      include: { ledgerAccount: true },
    });
    if (!result) throw new ConflictException();
    return result;
  }

  private async systemExpense(tx: Tx, userId: string, name: string) {
    await this.categories(tx, userId);
    return (
      await tx.financeCategory.findFirstOrThrow({
        where: {
          userId,
          normalizedName: normal(name),
          classification: "expense",
          system: true,
        },
        include: { ledgerAccount: true },
      })
    ).ledgerAccount;
  }

  async post(
    tx: Tx,
    userId: string,
    data: Payload,
    replacementOfId?: string,
    sourceName?: "statement_import",
  ) {
    validDate(data.date, await this.today(tx, userId));
    const source = await this.account(tx, userId, data.accountId, data.date);
    const paired = [
      "transfer",
      "card_repayment",
      "loan_disbursement",
      "loan_repayment",
    ].includes(data.kind);
    if (
      paired !== Boolean(data.destinationId) ||
      (data.kind !== "loan_repayment" &&
        [data.principal, data.interest, data.fees].some(
          (value) => value !== undefined,
        ))
    )
      throw new BadRequestException();
    const destination = data.destinationId
      ? await this.account(tx, userId, data.destinationId, data.date)
      : undefined;
    const classification =
      data.kind === "income"
        ? "income"
        : ["expense", "card_purchase"].includes(data.kind)
          ? "expense"
          : undefined;
    if (data.categoryId && !classification) throw new BadRequestException();
    const category = classification
      ? data.categoryId
        ? await this.category(tx, userId, data.categoryId)
        : await this.suggestion(
            tx,
            userId,
            classification,
            data.merchant,
            sourceName === "statement_import",
          )
      : undefined;
    if (
      category &&
      (category.archivedAt || category.classification !== classification)
    )
      throw new BadRequestException();
    const loan = data.kind === "loan_repayment";
    const lines = postingLines({
      kind: data.kind,
      amount: minor(data.amount),
      source,
      destination,
      category: category?.ledgerAccount,
      principal:
        data.principal === undefined ? undefined : minor(data.principal),
      interest: data.interest === undefined ? undefined : minor(data.interest),
      fees: minor(data.fees ?? "0"),
      interestAccount:
        loan && minor(data.interest ?? "0") > 0n
          ? await this.systemExpense(tx, userId, "Interest")
          : undefined,
      feesAccount:
        loan && minor(data.fees ?? "0") > 0n
          ? await this.systemExpense(tx, userId, "Fees and charges")
          : undefined,
    });
    const journal = await this.write(
      tx,
      userId,
      {
        kind: data.kind,
        effectiveDate: data.date,
        categoryId: category?.id,
        merchant: data.merchant,
        description: data.description,
        tags: data.tags,
        replacementOfId,
        source: sourceName,
        counterpartId: destination?.id,
      },
      lines,
    );
    if (loan && destination) await this.checkLoan(tx, userId, destination.id);
    return { id: journal.id };
  }

  async journal(tx: Tx, userId: string, id: string) {
    const row = await tx.financialJournal.findFirst({
      where: { userId, id, kind: { not: "reversal" } },
      include: journalInclude,
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  async reverse(tx: Tx, userId: string, id: string, replacement?: Payload) {
    const original = await this.journal(tx, userId, id);
    if (
      original.reversal ||
      original.kind === "opening" ||
      (replacement &&
        ![
          "income",
          "expense",
          "transfer",
          "card_purchase",
          "card_repayment",
          "loan_disbursement",
          "loan_repayment",
        ].includes(original.kind))
    )
      throw new ConflictException();
    if (
      await tx.financialJournal.findFirst({
        where: { userId, originalId: id, reversal: null },
        select: { id: true },
      })
    )
      throw new ConflictException();
    const reversal = await this.write(
      tx,
      userId,
      {
        kind: "reversal",
        effectiveDate: original.effectiveDate,
        reversalOfId: id,
        merchant: original.merchant,
      },
      original.entries.map((entry) =>
        line(
          entry.ledgerAccountId,
          flip(entry.direction),
          minor(entry.amount.toString()),
        ),
      ),
    );
    const result = replacement
      ? await this.post(
          tx,
          userId,
          replacement,
          id,
          original.source === "statement_import"
            ? "statement_import"
            : undefined,
        )
      : { id, reversalId: reversal.id };
    for (const entry of original.entries) {
      if (
        entry.ledgerAccount.classification === "liability" &&
        entry.ledgerAccount.kind !== "credit_card"
      )
        await this.checkLoan(tx, userId, entry.ledgerAccountId);
    }
    return result;
  }

  async refund(
    tx: Tx,
    userId: string,
    id: string,
    data: z.output<typeof refund>,
    sourceName?: "statement_import",
  ) {
    const original = await this.journal(tx, userId, id);
    if (
      original.reversal ||
      !["expense", "card_purchase"].includes(original.kind) ||
      data.date < original.effectiveDate
    )
      throw new ConflictException();
    validDate(data.date, await this.today(tx, userId));
    const expense = original.entries.find(
      (entry) => entry.ledgerAccount.classification === "expense",
    );
    const paid = original.entries.find((entry) => entry.direction === "credit");
    if (!expense || !paid) throw new ConflictException();
    const destination = await this.account(
      tx,
      userId,
      data.destinationId ?? paid.ledgerAccountId,
      data.date,
    );
    if (
      destination.classification !== "asset" &&
      destination.id !== paid.ledgerAccountId
    )
      throw new BadRequestException();
    const refunded = await tx.ledgerEntry.aggregate({
      where: {
        userId,
        direction: "credit",
        ledgerAccountId: expense.ledgerAccountId,
        journal: { originalId: id, reversal: null },
      },
      _sum: { amount: true },
    });
    const value = minor(data.amount);
    if (
      value <= 0n ||
      value + minor(refunded._sum.amount?.toString() ?? "0") >
        minor(expense.amount.toString())
    )
      throw new ConflictException();
    return {
      id: (
        await this.write(
          tx,
          userId,
          {
            kind: "refund",
            source: sourceName,
            effectiveDate: data.date,
            originalId: id,
            categoryId: original.categoryId,
            merchant: original.merchant,
            description: data.description,
          },
          [
            line(destination.id, "debit", value),
            line(expense.ledgerAccountId, "credit", value),
          ],
        )
      ).id,
    };
  }

  async transactions(
    tx: Tx,
    userId: string,
    query: z.output<typeof filters>,
    extra: Prisma.FinancialJournalWhereInput = {},
  ) {
    if (
      (query.from && query.to && query.from > query.to) ||
      (query.min && query.max && minor(query.min) > minor(query.max))
    )
      throw new BadRequestException();
    const where: Prisma.FinancialJournalWhereInput = {
      userId,
      kind: query.kind ?? { not: "reversal" },
      categoryId: query.categoryId,
      effectiveDate: { gte: query.from, lte: query.to },
      AND: [
        extra,
        query.accountId
          ? {
              OR: [
                { entries: { some: { ledgerAccountId: query.accountId } } },
                { counterpartId: query.accountId },
              ],
            }
          : {},
        query.search
          ? {
              OR: [
                { merchant: { contains: query.search, mode: "insensitive" } },
                {
                  description: { contains: query.search, mode: "insensitive" },
                },
                {
                  category: {
                    name: { contains: query.search, mode: "insensitive" },
                  },
                },
              ],
            }
          : {},
      ],
    };
    if (query.min || query.max) {
      const matching = await tx.$queryRaw<{ id: string }[]>`
        SELECT journal_id AS id FROM ledger_entries WHERE user_id=${userId}::uuid AND direction='debit'
        GROUP BY journal_id HAVING sum(amount) >= ${query.min ?? "0"}::numeric AND sum(amount) <= ${query.max ?? "9999999999999999"}::numeric
      `;
      where.id = { in: matching.map((item) => item.id) };
    }
    const total = await tx.financialJournal.count({ where });
    const rows = await tx.financialJournal.findMany({
      where,
      include: journalInclude,
      orderBy: [{ effectiveDate: query.sort }, { id: query.sort }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    });
    return {
      items: rows.map(transactionView),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async checkLoan(tx: Tx, userId: string, accountId: string) {
    const [invalid] = await tx.$queryRaw<{ invalid: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM (
          SELECT sum(sum(CASE e.direction WHEN 'credit' THEN e.amount ELSE -e.amount END))
            OVER (ORDER BY j.effective_date) AS balance
          FROM ledger_entries e JOIN journal_transactions j ON j.id=e.journal_id
          WHERE e.user_id=${userId}::uuid AND e.ledger_account_id=${accountId}::uuid
          GROUP BY j.effective_date
        ) timeline WHERE balance<0
      ) AS invalid
    `;
    if (invalid?.invalid) throw new ConflictException();
  }

  async accountBalance(
    tx: Tx,
    userId: string,
    account: LedgerAccount,
    asOf: Date,
  ) {
    return signed(
      "debit",
      account.classification,
      (await this.balances(tx, userId, asOf)).get(account.id) ?? 0n,
    );
  }
}
