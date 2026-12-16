import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "../auth/auth";
import { JsonBody } from "../common/openapi";
import { parse } from "../common/validation";
import { AccountService } from "../users/account.service";
import { FinanceAnalytics } from "./analytics";
import {
  accountCreate,
  accountEdit,
  adjustment,
  categoryCreate,
  categoryEdit,
  decimal,
  filters,
  id,
  keySchema,
  label,
  minor,
  nextDayOfMonth,
  normal,
  posting,
  ratio,
  refund,
  reporting,
  rule,
} from "./domain";
import { FinanceService, transactionView, type Tx } from "./service";

const keyHeader = () => ApiHeader({ name: "Idempotency-Key", required: true });
const empty = z.strictObject({});
const suggest = z.strictObject({
  classification: z.enum(["income", "expense"]),
  merchant: label,
});
const transfer = posting.omit({ kind: true });
const repayment = transfer.omit({ destinationId: true });
const metadata = z.strictObject({
  metadata: z.record(z.string(), z.unknown()),
});

@ApiTags("Financial engine")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class FinanceController {
  constructor(
    private readonly accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly analytics: FinanceAnalytics,
  ) {}

  private write(
    identity: Identity,
    operation: string,
    key: string,
    body: unknown,
    work: (
      tx: Tx,
      owner: string,
    ) => Promise<import("@prisma/client").Prisma.InputJsonObject>,
  ) {
    const token = parse(keySchema, key);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.operation(tx, owner, operation, token, body, () =>
        work(tx, owner),
      ),
    );
  }

  @Get("accounts")
  list(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, async (tx, owner) =>
      this.finance.accountViews(tx, owner, await this.finance.today(tx, owner)),
    );
  }

  @Post("accounts")
  @keyHeader()
  @JsonBody(accountCreate)
  create(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(accountCreate, body);
    return this.write(identity, "account.create", key, data, (tx, owner) =>
      this.finance.createAccount(tx, owner, data),
    );
  }

  @Get("accounts/:id")
  account(@CurrentIdentity() identity: Identity, @Param("id") value: string) {
    const accountId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const account = await this.finance.account(tx, owner, accountId);
      const { userId, ...result } = account;
      void userId;
      return {
        ...result,
        balance: decimal(
          await this.finance.accountBalance(
            tx,
            owner,
            account,
            await this.finance.today(tx, owner),
          ),
        ),
      };
    });
  }

  @Patch("accounts/:id")
  @JsonBody(accountEdit)
  edit(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Body() body: unknown,
  ) {
    const accountId = parse(id, value),
      data = parse(accountEdit, body);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.editAccount(tx, owner, accountId, data),
    );
  }

  @Post("accounts/:id/archive")
  archive(@CurrentIdentity() identity: Identity, @Param("id") value: string) {
    return this.status(identity, value, "archive");
  }
  @Post("accounts/:id/restore")
  restore(@CurrentIdentity() identity: Identity, @Param("id") value: string) {
    return this.status(identity, value, "restore");
  }
  @Delete("accounts/:id")
  delete(@CurrentIdentity() identity: Identity, @Param("id") value: string) {
    return this.status(identity, value, "delete");
  }
  private status(
    identity: Identity,
    value: string,
    action: "archive" | "restore" | "delete",
  ) {
    const accountId = parse(id, value);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.accountStatus(tx, owner, accountId, action),
    );
  }

  @Post("accounts/:id/adjustments")
  @keyHeader()
  @JsonBody(adjustment)
  adjust(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const accountId = parse(id, value),
      data = parse(adjustment, body);
    return this.write(
      identity,
      `account.adjust:${accountId}`,
      key,
      data,
      (tx, owner) => this.finance.adjust(tx, owner, accountId, data),
    );
  }

  @Get("accounts/:id/transactions")
  accountTransactions(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Query() query: unknown,
  ) {
    const accountId = parse(id, value),
      options = parse(filters, query);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      await this.finance.account(tx, owner, accountId);
      return this.finance.transactions(tx, owner, { ...options, accountId });
    });
  }

  @Get("accounts/:id/balance-history")
  history(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Query() query: unknown,
  ) {
    const accountId = parse(id, value),
      options = parse(reporting, query);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.analytics.history(tx, owner, accountId, options),
    );
  }

  @Get("transactions")
  transactions(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const options = parse(filters, query);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if (options.accountId)
        await this.finance.account(tx, owner, options.accountId);
      if (options.categoryId)
        await this.finance.category(tx, owner, options.categoryId);
      return this.finance.transactions(tx, owner, options);
    });
  }

  @Post("transactions")
  @keyHeader()
  @JsonBody(posting)
  post(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(posting, body);
    return this.write(identity, "transaction.post", key, data, (tx, owner) =>
      this.finance.post(tx, owner, data),
    );
  }

  @Get("transactions/:id")
  transaction(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
  ) {
    const transactionId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const row = await this.finance.journal(tx, owner, transactionId);
      const relatedIds = [
        row.id,
        ...(row.replacementOfId ? [row.replacementOfId] : []),
      ];
      const associations = await tx.statementRow.findMany({
        where: {
          userId: owner,
          OR: [
            { journalId: { in: relatedIds } },
            { linkedJournalId: { in: relatedIds } },
          ],
        },
        select: {
          importId: true,
          position: true,
          linkedJournalId: true,
          job: { select: { state: true } },
        },
        orderBy: [{ importId: "asc" }, { position: "asc" }],
        take: 100,
      });
      const source = associations.find(
        (association) => !association.linkedJournalId,
      );
      return {
        ...transactionView(row),
        importId: source?.importId ?? null,
        sourcePosition: source?.position ?? null,
        statementProvenance: associations.map((association) => ({
          importId: association.importId,
          sourcePosition: association.position,
          relationship: association.linkedJournalId ? "linked" : "posted",
          importState: association.job.state,
          reversed: Boolean(
            row.reversal ||
            row.replacementOfId ||
            association.job.state === "reversed",
          ),
        })),
      };
    });
  }

  @Patch("transactions/:id")
  @keyHeader()
  @JsonBody(posting)
  correct(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const transactionId = parse(id, value),
      data = parse(posting, body);
    return this.write(
      identity,
      `transaction.correct:${transactionId}`,
      key,
      data,
      (tx, owner) => this.finance.reverse(tx, owner, transactionId, data),
    );
  }

  @Post("transactions/:id/void")
  @keyHeader()
  @JsonBody(empty)
  void(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const transactionId = parse(id, value),
      data = parse(empty, body);
    return this.write(
      identity,
      `transaction.void:${transactionId}`,
      key,
      data,
      (tx, owner) => this.finance.reverse(tx, owner, transactionId),
    );
  }

  @Post("transactions/:id/refunds")
  @keyHeader()
  @JsonBody(refund)
  refund(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const transactionId = parse(id, value),
      data = parse(refund, body);
    return this.write(
      identity,
      `transaction.refund:${transactionId}`,
      key,
      data,
      (tx, owner) => this.finance.refund(tx, owner, transactionId, data),
    );
  }

  @Post("transfers")
  @keyHeader()
  @JsonBody(transfer)
  transfer(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = { ...parse(transfer, body), kind: "transfer" as const };
    return this.write(identity, "transaction.post", key, data, (tx, owner) =>
      this.finance.post(tx, owner, data),
    );
  }

  @Get("transfers/:id")
  getTransfer(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
  ) {
    const transactionId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const row = await this.finance.journal(tx, owner, transactionId);
      if (row.kind !== "transfer") throw new NotFoundException();
      return transactionView(row);
    });
  }

  @Get("categories")
  categories(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.categories(tx, owner),
    );
  }
  @Post("categories")
  @JsonBody(categoryCreate)
  category(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(categoryCreate, body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      await this.finance.categories(tx, owner);
      return this.finance.addCategory(tx, owner, data);
    });
  }
  @Patch("categories/:id")
  @JsonBody(categoryEdit)
  editCategory(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Body() body: unknown,
  ) {
    const categoryId = parse(id, value),
      data = parse(categoryEdit, body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const item = await this.finance.category(tx, owner, categoryId);
      if (item.system) throw new ConflictException();
      const normalizedName =
        data.name === undefined ? undefined : normal(data.name);
      if (
        normalizedName &&
        normalizedName !== item.normalizedName &&
        (await tx.financeCategory.findFirst({
          where: {
            userId: owner,
            classification: item.classification,
            normalizedName,
          },
        }))
      )
        throw new ConflictException();
      return tx.financeCategory.update({
        where: { id: categoryId },
        data: { ...data, normalizedName },
        select: { id: true, name: true, colour: true, icon: true },
      });
    });
  }
  @Post("categories/:id/archive")
  archiveCategory(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
  ) {
    const categoryId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if ((await this.finance.category(tx, owner, categoryId)).system)
        throw new ConflictException();
      await tx.financeCategory.update({
        where: { id: categoryId },
        data: { archivedAt: new Date() },
      });
      return { id: categoryId };
    });
  }
  @Post("categories/suggest")
  @JsonBody(suggest)
  suggest(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(suggest, body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const category = await this.finance.suggestion(
        tx,
        owner,
        data.classification,
        data.merchant,
      );
      return { id: category.id, name: category.name };
    });
  }

  @Get("categorisation-rules")
  rules(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, (tx, owner) =>
      tx.financeRule.findMany({
        where: { userId: owner },
        orderBy: [{ priority: "desc" }, { id: "asc" }],
        select: {
          id: true,
          categoryId: true,
          merchantPattern: true,
          priority: true,
          enabled: true,
        },
      }),
    );
  }
  @Post("categorisation-rules")
  @JsonBody(rule)
  rule(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(rule, body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if ((await this.finance.category(tx, owner, data.categoryId)).archivedAt)
        throw new ConflictException();
      return tx.financeRule.create({
        data: {
          ...data,
          merchantPattern: normal(data.merchantPattern),
          userId: owner,
        },
        select: { id: true },
      });
    });
  }
  @Patch("categorisation-rules/:id")
  @JsonBody(rule.partial())
  editRule(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Body() body: unknown,
  ) {
    const ruleId = parse(id, value),
      data = parse(rule.partial(), body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if (
        data.categoryId &&
        (await this.finance.category(tx, owner, data.categoryId)).archivedAt
      )
        throw new ConflictException();
      const result = await tx.financeRule.updateMany({
        where: { id: ruleId, userId: owner },
        data: {
          ...data,
          merchantPattern: data.merchantPattern
            ? normal(data.merchantPattern)
            : undefined,
        },
      });
      if (!result.count) throw new NotFoundException();
      return { id: ruleId };
    });
  }
  @Delete("categorisation-rules/:id")
  deleteRule(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
  ) {
    const ruleId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if (
        !(
          await tx.financeRule.deleteMany({
            where: { id: ruleId, userId: owner },
          })
        ).count
      )
        throw new NotFoundException();
      return { id: ruleId };
    });
  }

  @Get("liabilities")
  liabilities(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, async (tx, owner) =>
      (
        await this.finance.accountViews(
          tx,
          owner,
          await this.finance.today(tx, owner),
        )
      ).filter((account) => account.classification === "liability"),
    );
  }

  @Get("liabilities/:id")
  liability(@CurrentIdentity() identity: Identity, @Param("id") value: string) {
    const liabilityId = parse(id, value);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      const account = await this.finance.account(tx, owner, liabilityId);
      if (account.classification !== "liability") throw new NotFoundException();
      const today = await this.finance.today(tx, owner);
      const balance = await this.finance.accountBalance(
        tx,
        owner,
        account,
        today,
      );
      const totals = await tx.ledgerEntry.groupBy({
        by: ["ledgerAccountId", "direction"],
        where: {
          userId: owner,
          journal: {
            counterpartId: liabilityId,
            kind: { in: ["card_repayment", "loan_repayment"] },
            reversal: null,
          },
        },
        _sum: { amount: true },
      });
      const posted = totals.filter((entry) => entry.direction === "debit");
      const expenseIds = posted
        .filter((entry) => entry.ledgerAccountId !== liabilityId)
        .map((entry) => entry.ledgerAccountId);
      const classifications = await tx.ledgerAccount.findMany({
        where: { userId: owner, id: { in: expenseIds } },
        select: { id: true, name: true },
      });
      const sumFor = (predicate: (accountId: string) => boolean) =>
        posted
          .filter((entry) => predicate(entry.ledgerAccountId))
          .reduce(
            (sum, entry) => sum + minor(entry._sum.amount?.toString() ?? "0"),
            0n,
          );
      const principal = sumFor((accountId) => accountId === liabilityId);
      const interest = sumFor((accountId) =>
        classifications.some(
          (item) => item.id === accountId && item.name === "Interest",
        ),
      );
      const fees = sumFor((accountId) =>
        classifications.some(
          (item) => item.id === accountId && item.name === "Fees and charges",
        ),
      );
      const cardSpend =
        account.kind === "credit_card"
          ? await tx.ledgerEntry.findMany({
              where: {
                userId: owner,
                ledgerAccountId: liabilityId,
                journal: {
                  kind: { in: ["card_purchase", "refund"] },
                  reversal: null,
                },
              },
              select: {
                amount: true,
                journal: {
                  select: { kind: true, category: { select: { name: true } } },
                },
              },
            })
          : [];
      const cardTotal = (kind: string, category?: string) =>
        cardSpend
          .filter(
            (entry) =>
              entry.journal.kind === kind &&
              (!category || entry.journal.category?.name === category),
          )
          .reduce((sum, entry) => sum + minor(entry.amount.toString()), 0n);
      const repayments = {
        principal: decimal(principal),
        interest: decimal(interest + cardTotal("card_purchase", "Interest")),
        fees: decimal(fees + cardTotal("card_purchase", "Fees and charges")),
        total: decimal(principal + interest + fees),
      };
      const cardActivity =
        account.kind === "credit_card"
          ? {
              purchases: decimal(
                cardTotal("card_purchase") -
                  cardTotal("card_purchase", "Interest") -
                  cardTotal("card_purchase", "Fees and charges"),
              ),
              refundsToCard: decimal(cardTotal("refund")),
            }
          : null;
      const data = account.metadata as {
        creditLimit?: string;
        dueDay?: number;
        nextPayment?: string;
      };
      const limit = data.creditLimit ? minor(data.creditLimit) : null;
      return {
        id: account.id,
        name: account.name,
        kind: account.kind,
        metadata: account.metadata,
        balance: decimal(balance),
        currency: account.currency,
        repayments,
        cardActivity,
        nextPaymentDate:
          account.kind === "credit_card" && data.dueDay
            ? nextDayOfMonth(today, data.dueDay)
            : (data.nextPayment ?? null),
        availableCredit: limit === null ? null : decimal(limit - balance),
        utilisation: limit === null ? null : ratio(balance, limit),
      };
    });
  }

  @Patch("liabilities/:id")
  @JsonBody(metadata)
  editLiability(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Body() body: unknown,
  ) {
    const liabilityId = parse(id, value),
      data = parse(accountEdit, body);
    if (!data.metadata) throw new BadRequestException();
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.editAccount(tx, owner, liabilityId, data),
    );
  }

  @Post("liabilities/:id/repayments")
  @keyHeader()
  @JsonBody(repayment)
  repayment(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const liabilityId = parse(id, value),
      data = parse(repayment, body);
    return this.write(
      identity,
      `liability.repayment:${liabilityId}`,
      key,
      data,
      async (tx, owner) => {
        const account = await this.finance.account(
          tx,
          owner,
          liabilityId,
          data.date,
        );
        if (account.classification !== "liability")
          throw new NotFoundException();
        const kind =
          account.kind === "credit_card" ? "card_repayment" : "loan_repayment";
        return this.finance.post(tx, owner, {
          ...data,
          kind,
          destinationId: liabilityId,
        });
      },
    );
  }

  @Get("liabilities/:id/repayments")
  repayments(
    @CurrentIdentity() identity: Identity,
    @Param("id") value: string,
    @Query() query: unknown,
  ) {
    const liabilityId = parse(id, value),
      options = parse(filters, query);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      if (
        (await this.finance.account(tx, owner, liabilityId)).classification !==
        "liability"
      )
        throw new NotFoundException();
      return this.finance.transactions(
        tx,
        owner,
        { ...options, accountId: liabilityId },
        { kind: { in: ["card_repayment", "loan_repayment"] } },
      );
    });
  }

  @Get([
    "dashboard/overview",
    "analytics/summary",
    "analytics/cash-flow",
    "analytics/spending",
    "analytics/income",
    "analytics/net-worth",
    "analytics/merchants",
    "analytics/liabilities",
  ])
  overview(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const options = parse(reporting, query);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.analytics.overview(tx, owner, options),
    );
  }
}
