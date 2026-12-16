import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { type StatementRow } from "@prisma/client";
import type { Identity } from "../auth/auth";
import { parse } from "../common/validation";
import { decimal, minor, posting, refund } from "../finance/domain";
import { FinanceAnalytics } from "../finance/analytics";
import { FinanceService, type Tx } from "../finance/service";
import { AccountService } from "../users/account.service";
import { Database } from "../database/database";
import {
  decrypt,
  encrypt,
  extract,
  validateUpload,
  type Mapping,
} from "./parser";
import {
  effectiveSource,
  payload,
  reconcile,
  review,
  signature,
} from "./domain";
import type { z } from "zod";
import { ledgerCandidate, linkable } from "./matching";

const day = 86400000;
const configuredBatch = Number(process.env.FINORA_IMPORT_BATCH_SIZE ?? 50);
const batchLimit =
  Number.isInteger(configuredBatch) &&
  configuredBatch >= 1 &&
  configuredBatch <= 50
    ? configuredBatch
    : 50;
export const postingLimit = batchLimit;
const withoutDocument = { document: true, userId: true } as const;
const mutable = ["uploaded", "failed", "needs_mapping", "processing"];
const isSensitiveDirection =
  /\b(transfer|repayment|refund|reversal|emi|loan|cash withdrawal)\b/i;

@Injectable()
export class Imports implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(Imports.name);
  private timer?: NodeJS.Timeout;
  private recovering = false;
  constructor(
    private readonly db: Database,
    private readonly accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly analytics: FinanceAnalytics,
  ) {}
  onModuleInit() {
    const maintain = () =>
      void this.recover().catch(() =>
        this.logger.warn({ event: "statement_maintenance_failed" }),
      );
    maintain();
    this.timer = setInterval(maintain, 30_000);
    this.timer.unref();
  }
  private async recover() {
    if (this.recovering) return;
    this.recovering = true;
    try {
      const now = new Date();
      const purged = await this.db.statementImport.updateMany({
        where: { expiresAt: { lte: now }, document: { not: null } },
        data: { document: null },
      });
      if (purged.count)
        this.logger.log({
          event: "statement_sources_purged",
          count: purged.count,
        });
      const jobs = await this.db.statementImport.findMany({
        where: {
          OR: [
            { state: { in: ["uploaded", "processing"] } },
            { state: "failed", failure: "worker_busy" },
          ],
          updatedAt: { lt: new Date(now.getTime() - 25_000) },
          expiresAt: { gt: now },
          document: { not: null },
          user: { status: "active" },
        },
        orderBy: { updatedAt: "asc" },
        take: 2,
        select: { id: true, userId: true, revision: true },
      });
      if (jobs.length)
        this.logger.log({
          event: "statement_recovery_started",
          count: jobs.length,
        });
      await Promise.allSettled(
        jobs.map((job) =>
          this.processJob(
            (work) =>
              this.db.$transaction(async (tx) => {
                const [user] = await tx.$queryRaw<{ status: string }[]>`
              SELECT status FROM users WHERE id = ${job.userId}::uuid FOR UPDATE
            `;
                if (user?.status !== "active") throw new ConflictException();
                return work(tx, job.userId);
              }),
            job.id,
            job.revision,
          ),
        ),
      );
    } finally {
      this.recovering = false;
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  owned<T>(identity: Identity, work: (tx: Tx, owner: string) => Promise<T>) {
    return this.accounts.withAccount(identity, work);
  }
  async job(tx: Tx, owner: string, id: string) {
    const item = await tx.statementImport.findFirst({
      where: { id, userId: owner },
      omit: withoutDocument,
    });
    if (!item) throw new NotFoundException();
    return item;
  }
  private state(
    job: { state: string; revision: number },
    expected: number,
    states: readonly string[],
  ) {
    if (job.revision !== expected || !states.includes(job.state))
      throw new ConflictException("Import revision or state has changed.");
  }
  async upload(
    identity: Identity,
    accountId: string,
    name: string,
    encoded: string,
  ) {
    const upload = validateUpload(name, encoded);
    const job = await this.owned(identity, async (tx, owner) => {
      const account = await this.finance.account(tx, owner, accountId);
      if (
        account.archivedAt ||
        (account.classification !== "asset" && account.kind !== "credit_card")
      )
        throw new BadRequestException();
      const existing = await tx.statementImport.findUnique({
        where: {
          userId_accountId_fingerprint: {
            userId: owner,
            accountId,
            fingerprint: upload.fingerprint,
          },
        },
        omit: withoutDocument,
      });
      if (existing) {
        if (!["failed", "needs_mapping", "cancelled"].includes(existing.state))
          return { ...existing, duplicateDocument: true };
        return tx.statementImport.update({
          where: { id: existing.id },
          data: {
            document: encrypt(upload.bytes, owner),
            expiresAt: new Date(Date.now() + day),
            state: "uploaded",
            failure: null,
            revision: { increment: 1 },
          },
          omit: withoutDocument,
        });
      }
      return tx.statementImport.create({
        data: {
          userId: owner,
          accountId,
          name: upload.name,
          format: upload.format,
          fingerprint: upload.fingerprint,
          document: encrypt(upload.bytes, owner),
          expiresAt: new Date(Date.now() + day),
        },
        omit: withoutDocument,
      });
    });
    if (job.state !== "uploaded") return job;
    return this.process(identity, job.id, job.revision);
  }

  async process(
    identity: Identity,
    id: string,
    expected: number,
    options: { mapping?: Mapping; password?: string } = {},
  ) {
    return this.processJob(
      (work) => this.owned(identity, work),
      id,
      expected,
      options,
    );
  }
  private async processJob(
    run: <T>(work: (tx: Tx, owner: string) => Promise<T>) => Promise<T>,
    id: string,
    expected: number,
    options: { mapping?: Mapping; password?: string } = {},
  ) {
    const claim = await run(async (tx, owner) => {
      const item = await tx.statementImport.findFirst({
        where: { id, userId: owner },
      });
      if (!item) throw new NotFoundException();
      this.state(item, expected, mutable);
      if (
        item.state === "processing" &&
        Date.now() - item.updatedAt.getTime() < 20_000
      )
        throw new ConflictException();
      if (!item.document || item.expiresAt <= new Date())
        throw new ConflictException("The source document has expired.");
      const attempts =
        (item.metadata as { passwordAttempts?: number }).passwordAttempts ?? 0;
      if (options.password && item.format !== "pdf")
        throw new BadRequestException();
      if (options.password && attempts >= 5)
        throw new ConflictException(
          "The document password retry limit was reached.",
        );
      const saved = item.metadata as { mapping?: Mapping };
      const mapping = options.mapping ?? saved.mapping;
      const bytes = decrypt(item.document, owner);
      await tx.statementImport.update({
        where: { id },
        data: {
          state: "processing",
          failure: null,
          metadata: {
            ...(item.metadata as Record<string, string>),
            passwordAttempts: attempts + (options.password ? 1 : 0),
            ...(mapping ? { mapping } : {}),
          },
          revision: { increment: 1 },
        },
      });
      return { bytes, format: item.format, mapping };
    });
    this.logger.log({ event: "statement_processing_started", importId: id });
    const result = await extract(claim.bytes, {
      format: claim.format,
      mapping: claim.mapping,
      password: options.password,
    });
    return run(async (tx, owner) => {
      const job = await this.job(tx, owner, id);
      this.state(job, expected + 1, ["processing"]);
      if (result.state === "review") {
        await tx.statementRow.createMany({
          data: result.rows.map((row) => ({
            userId: owner,
            importId: id,
            position: row.position,
            fingerprint: signature(job.accountId, row),
            reference: row.reference,
            payload: { source: row, review: {} },
          })),
        });
      }
      const { state } = result;
      this.logger.log({
        event: "statement_processing_finished",
        importId: id,
        state,
      });
      const meta =
        state === "review"
          ? {
              parser: result.parser,
              ocrConfidence: result.ocrConfidence ?? null,
              ocrCheckpoints: result.ocrCheckpoints ?? {},
              columns: result.columns,
              warnings: result.warnings,
              invalidRows: result.invalidRows,
              period: {
                from: [...result.rows].sort((a, b) =>
                  a.date.localeCompare(b.date),
                )[0].date,
                to: [...result.rows].sort((a, b) =>
                  b.date.localeCompare(a.date),
                )[0].date,
              },
              reconciliation: reconcile(
                result.rows,
                result.opening,
                result.closing,
                result.invalidRows,
              ),
            }
          : state === "needs_mapping"
            ? { columns: result.columns }
            : {};
      return tx.statementImport.update({
        where: { id },
        data: {
          state,
          metadata: {
            ...meta,
            ...(claim.mapping ? { mapping: claim.mapping } : {}),
            passwordAttempts:
              (job.metadata as { passwordAttempts?: number })
                .passwordAttempts ?? 0,
          },
          failure: state === "failed" ? result.code : null,
          revision: { increment: 1 },
        },
        omit: withoutDocument,
      });
    });
  }

  async details(tx: Tx, owner: string, id: string, page: number) {
    const job = await this.job(tx, owner, id);
    const rows = await tx.statementRow.findMany({
      where: { userId: owner, importId: id },
      orderBy: { position: "asc" },
      skip: (page - 1) * 25,
      take: 25,
      omit: { userId: true },
    });
    const account = await this.finance
      .account(tx, owner, job.accountId)
      .catch((error) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      });
    const retained =
      (await tx.statementImport.count({
        where: {
          id,
          userId: owner,
          document: { not: null },
          expiresAt: { gt: new Date() },
        },
      })) > 0;
    const total = await tx.statementRow.count({
      where: { userId: owner, importId: id },
    });
    if (job.state === "review") await this.finance.categories(tx, owner);
    const counts = await tx.statementRow.groupBy({
      by: ["decision"],
      where: { userId: owner, importId: id },
      _count: { _all: true },
    });
    const posted = await tx.statementRow.count({
      where: { userId: owner, importId: id, journalId: { not: null } },
    });
    return {
      ...job,
      page,
      posted,
      batchLimit,
      decisions: Object.fromEntries(
        counts.map((item) => [item.decision, item._count._all]),
      ),
      total,
      retained,
      accountName: account?.name ?? null,
      accountKind: account?.kind ?? null,
      rows: await Promise.all(
        rows.map(async (row) => {
          if (job.state !== "review") {
            const linkActive = row.linkedJournalId
              ? Boolean(
                  await linkable(
                    tx,
                    owner,
                    job.accountId,
                    effectiveSource(parse(payload, row.payload)),
                    row.linkedJournalId,
                  ),
                )
              : null;
            return {
              ...row,
              candidate: null,
              suggestedCategory: null,
              linkActive,
            };
          }
          const source = effectiveSource(parse(payload, row.payload));
          const candidate = await this.candidate(tx, owner, job.accountId, row);
          const classification =
            source.direction === "credit" ? "income" : "expense";
          const suggestion =
            !isSensitiveDirection.test(source.description) &&
            !(account?.kind === "credit_card" && source.direction === "credit")
              ? await this.finance.suggestion(
                  tx,
                  owner,
                  classification,
                  source.description.slice(0, 80),
                  true,
                )
              : null;
          return {
            ...row,
            candidate,
            suggestedCategory: suggestion?.name ?? null,
          };
        }),
      ),
    };
  }

  private async candidate(
    tx: Tx,
    owner: string,
    accountId: string,
    row: Pick<
      StatementRow,
      "id" | "importId" | "position" | "reference" | "fingerprint" | "payload"
    >,
  ) {
    const hits = await tx.statementRow.findFirst({
      where: {
        userId: owner,
        id: { not: row.id },
        job: { accountId },
        OR: [
          {
            importId: row.importId,
            position: { lt: row.position },
            fingerprint: row.fingerprint,
            decision: { notIn: ["rejected", "duplicate"] },
          },
          {
            importId: { not: row.importId },
            journalId: { not: null },
            job: { accountId, state: { in: ["posted", "posting"] } },
            OR: [
              { fingerprint: row.fingerprint },
              ...(row.reference ? [{ reference: row.reference }] : []),
            ],
          },
        ],
      },
      select: {
        journalId: true,
        importId: true,
        fingerprint: true,
        payload: true,
      },
      orderBy: [{ importId: "asc" }, { position: "asc" }],
    });
    if (hits) {
      const source = effectiveSource(parse(payload, row.payload));
      const other = effectiveSource(parse(payload, hits.payload));
      const conflicts = [
        ...(source.date === other.date ? [] : ["Dates differ"]),
        ...(source.direction === other.direction ? [] : ["Directions differ"]),
        ...(source.amount === other.amount ? [] : ["Amounts differ"]),
      ];
      return {
        kind:
          hits.importId === row.importId
            ? "within_statement"
            : "previous_import",
        journalId: hits.journalId,
        score:
          hits.fingerprint === row.fingerprint
            ? 100
            : conflicts.length
              ? 55
              : 92,
        reasons: [
          "Matching staged fingerprint or available statement reference",
        ],
        conflicts,
        recommendedAction: "inspect",
      };
    }
    const source = effectiveSource(parse(payload, row.payload));
    return ledgerCandidate(tx, owner, accountId, source);
  }

  async edit(
    tx: Tx,
    owner: string,
    id: string,
    rowId: string,
    expected: number,
    input: z.output<typeof review>,
  ) {
    const job = await this.job(tx, owner, id);
    this.state(job, expected, ["review"]);
    const row = await tx.statementRow.findFirst({
      where: { id: rowId, userId: owner, importId: id },
    });
    if (!row) throw new NotFoundException();
    const { decision, duplicateOverride, linkedJournalId, ...fields } = input;
    if (
      ["approved", "linked"].includes(decision) &&
      (job.metadata as { parser?: string }).parser?.startsWith("pdf-ocr") &&
      !fields.verifiedExtraction
    )
      throw new ConflictException("Verify the extracted row against the scan.");

    const value = parse(payload, row.payload);
    if (decision === "linked" && value.review.correction)
      fields.correction ??= value.review.correction;
    const source = { ...value.source, ...fields.correction };
    if (decision === "linked") {
      if (
        !linkedJournalId ||
        !(await linkable(tx, owner, job.accountId, source, linkedJournalId))
      )
        throw new ConflictException(
          "The existing transaction is incompatible or unavailable.",
        );
    } else if (linkedJournalId) {
      throw new BadRequestException();
    }
    await tx.statementRow.update({
      where: { id: rowId },
      data: {
        decision,
        linkedJournalId: linkedJournalId ?? null,
        fingerprint: signature(job.accountId, source),
        duplicateOverride,
        payload: { source: value.source, review: fields },
      },
    });
    return tx.statementImport.update({
      where: { id },
      data: { revision: { increment: 1 } },
      omit: withoutDocument,
    });
  }

  async bulk(
    tx: Tx,
    owner: string,
    id: string,
    expected: number,
    ids: string[],
    decision: "approved" | "rejected",
  ) {
    const job = await this.job(tx, owner, id);
    this.state(job, expected, ["review"]);
    if (
      decision === "approved" &&
      (job.metadata as { parser?: string }).parser?.startsWith("pdf-ocr")
    )
      throw new ConflictException("Review OCR rows individually.");
    const updated = await tx.statementRow.updateMany({
      where: { userId: owner, importId: id, id: { in: ids } },
      data: { decision, linkedJournalId: null },
    });
    if (updated.count !== new Set(ids).size) throw new NotFoundException();
    return tx.statementImport.update({
      where: { id },
      data: { revision: { increment: 1 } },
      omit: withoutDocument,
    });
  }

  private period(job: { metadata: unknown }) {
    const period = (job.metadata as { period?: { from: string; to: string } })
      .period;
    if (!period)
      throw new ConflictException("The statement period is unavailable.");
    return {
      from: new Date(period.from + "T00:00:00Z"),
      to: new Date(period.to + "T00:00:00Z"),
      period: "current" as const,
    };
  }

  async preview(tx: Tx, owner: string, id: string) {
    const job = await this.job(tx, owner, id);
    this.state(job, job.revision, ["review", "posting"]);
    const rows = await tx.statementRow.findMany({
      where: { userId: owner, importId: id },
      orderBy: { position: "asc" },
    });
    const pending = rows.filter((row) => row.decision === "pending").length;
    const approved = rows.filter(
      (row) => row.decision === "approved" && !row.journalId,
    );
    const counts = {
      pending,
      newTransactions: approved.length,
      linked: rows.filter((row) => row.decision === "linked").length,
      excluded: rows.filter((row) => row.decision === "rejected").length,
      skipped: rows.filter((row) => row.decision === "duplicate").length,
    };
    const query = this.period(job);
    const ledgerOpening =
      (
        await this.finance.balances(
          tx,
          owner,
          new Date(query.from.getTime() - day),
        )
      ).get(job.accountId) ?? 0n;
    const ledgerClosing =
      (await this.finance.balances(tx, owner, query.to)).get(job.accountId) ??
      0n;
    const statement = (
      job.metadata as {
        reconciliation?: { opening: string | null; closing: string | null };
      }
    ).reconciliation;
    const ledger = {
      opening: decimal(ledgerOpening),
      closing: decimal(ledgerClosing),
      openingDifference:
        statement?.opening == null
          ? null
          : decimal(ledgerOpening - minor(statement.opening)),
      closingDifference:
        statement?.closing == null
          ? null
          : decimal(ledgerClosing - minor(statement.closing)),
    };
    if (pending || (!counts.newTransactions && !counts.linked))
      return { counts, ledger, projection: null, token: null };
    const target = await this.finance.account(tx, owner, job.accountId);
    if (target.archivedAt) throw new ConflictException();
    const before = await this.analytics.overview(tx, owner, query);
    const batch = approved.slice(0, batchLimit);
    await tx.$executeRaw`SAVEPOINT statement_preview`;
    try {
      await this.postRows(tx, owner, job, target, rows, batch);
      const after = await this.analytics.overview(tx, owner, query);
      const changes = Object.fromEntries(
        (
          [
            "assets",
            "liabilities",
            "netWorth",
            "income",
            "expenses",
            "savings",
            "cashMovement",
          ] as const
        ).map((key) => [key, decimal(minor(after[key]) - minor(before[key]))]),
      );
      const projection = {
        transactions: batch.length,
        closing:
          after.accounts.find((account) => account.id === job.accountId)
            ?.balance ?? "0.00",
        changes,
      };
      const closingDifference =
        statement?.closing == null
          ? null
          : decimal(minor(projection.closing) - minor(statement.closing));
      const token = createHash("sha256")
        .update(JSON.stringify([id, job.revision, counts, ledger, projection]))
        .digest("hex");
      return {
        counts,
        ledger,
        projection: { ...projection, closingDifference },
        token,
      };
    } finally {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT statement_preview`;
      await tx.$executeRaw`RELEASE SAVEPOINT statement_preview`;
    }
  }

  private async postRows(
    tx: Tx,
    owner: string,
    job: { accountId: string },
    target: Awaited<ReturnType<FinanceService["account"]>>,
    rows: StatementRow[],
    batch: StatementRow[],
  ) {
    const posted = new Map(
      rows.flatMap((row) => {
        const journal = row.journalId ?? row.linkedJournalId;
        return journal ? [[row.id, journal] as const] : [];
      }),
    );
    for (const row of batch) {
      const value = parse(payload, row.payload);
      const { review } = value;
      const source = effectiveSource(value);
      if (
        !row.duplicateOverride &&
        (await this.candidate(tx, owner, job.accountId, row))
      )
        throw new ConflictException(
          "An approved row has a possible duplicate.",
        );
      if (
        !review.kind &&
        (isSensitiveDirection.test(source.description) ||
          (target.kind === "credit_card" && source.direction === "credit"))
      )
        throw new ConflictException(
          "An approved row requires explicit classification.",
        );
      const kind =
        review.kind ??
        (source.direction === "credit"
          ? "income"
          : target.kind === "credit_card"
            ? "card_purchase"
            : "expense");
      const moneyIn = [
        "income",
        "refund",
        "card_repayment",
        "loan_disbursement",
      ].includes(kind);
      if (
        kind !== "transfer" &&
        (source.direction === "credit") !== moneyIn &&
        !(
          source.direction === "debit" &&
          kind === "loan_repayment" &&
          target.classification === "asset"
        ) &&
        !(
          kind === "card_repayment" &&
          source.direction === "debit" &&
          target.classification === "asset"
        )
      )
        throw new BadRequestException();
      let journalId: string;
      const base = {
        date: source.date,
        amount: source.amount,
        description: source.description,
      };
      if (kind === "refund") {
        const original = review.originalRowId
          ? posted.get(review.originalRowId)
          : review.originalJournalId;
        if (!original) throw new BadRequestException();
        journalId = (
          await this.finance.refund(
            tx,
            owner,
            original,
            parse(refund, { ...base, destinationId: job.accountId }),
            "statement_import",
          )
        ).id;
      } else {
        const swap =
          (kind === "transfer" && source.direction === "credit") ||
          (kind === "loan_disbursement" && target.classification === "asset") ||
          (kind === "card_repayment" && target.kind === "credit_card");
        const { destinationId, categoryId, principal, interest, fees } = review;
        journalId = (
          await this.finance.post(
            tx,
            owner,
            parse(posting, {
              ...base,
              kind,
              accountId: swap ? destinationId : job.accountId,
              destinationId: swap ? job.accountId : destinationId,
              categoryId,
              principal,
              interest,
              fees,
              merchant: source.description.slice(0, 80),
            }),
            undefined,
            "statement_import",
          )
        ).id;
      }
      posted.set(row.id, journalId);
      await tx.statementRow.update({
        where: { id: row.id },
        data: { journalId },
      });
    }
  }

  async confirm(
    tx: Tx,
    owner: string,
    id: string,
    expected: number,
    key: string,
    acknowledge: boolean,
    previewToken?: string,
  ) {
    return this.finance.operation(
      tx,
      owner,
      `import.confirm:${id}`,
      key,
      { expected, acknowledge, ...(previewToken ? { previewToken } : {}) },
      async () => {
        const job = await this.job(tx, owner, id);
        this.state(job, expected, ["review", "posting"]);
        if (
          previewToken &&
          (await this.preview(tx, owner, id)).token !== previewToken
        )
          throw new ConflictException(
            "The projected financial impact changed.",
          );
        const target = await this.finance.account(tx, owner, job.accountId);
        if (target.archivedAt) throw new ConflictException();
        const rows = await tx.statementRow.findMany({
          where: { userId: owner, importId: id },
          orderBy: { position: "asc" },
        });
        const approved = rows.filter(
          (row) => row.decision === "approved" && !row.journalId,
        );
        const batch = approved.slice(0, batchLimit);
        const linked = rows.filter((row) => row.decision === "linked");
        if (
          new Set(linked.map((row) => row.linkedJournalId)).size !==
          linked.length
        )
          throw new ConflictException(
            "Only one row per statement may link to the same transaction.",
          );
        if (
          rows.some((row) => row.decision === "pending") ||
          !(approved.length + linked.length)
        )
          throw new BadRequestException("Resolve all rows before posting.");
        const metadata = job.metadata as {
          reconciliation?: { status: string };
        };
        if (metadata.reconciliation?.status !== "balanced" && !acknowledge)
          throw new ConflictException(
            "Acknowledge statement reconciliation warnings.",
          );
        for (const row of linked) {
          const source = effectiveSource(parse(payload, row.payload));
          if (
            !row.linkedJournalId ||
            !(await linkable(
              tx,
              owner,
              job.accountId,
              source,
              row.linkedJournalId,
            ))
          )
            throw new ConflictException(
              "A linked transaction is no longer available.",
            );
          if (job.state === "review")
            await this.finance.audit(
              tx,
              owner,
              "import_row_linked",
              "statement_row",
              row.id,
            );
        }
        await this.postRows(tx, owner, job, target, rows, batch);
        const complete = approved.length <= batch.length;
        await tx.statementImport.update({
          where: { id },
          data: {
            state: complete ? "posted" : "posting",
            revision: { increment: 1 },
            document: null,
          },
        });
        await this.finance.audit(
          tx,
          owner,
          complete ? "import_posted" : "import_batch_posted",
          "statement_import",
          id,
        );
        return {
          id,
          posted: batch.length,
          linked: linked.length,
          remaining: approved.length - batch.length,
          complete,
        };
      },
    );
  }

  async reverse(
    tx: Tx,
    owner: string,
    id: string,
    expected: number,
    key: string,
  ) {
    return this.finance.operation(
      tx,
      owner,
      `import.reverse:${id}`,
      key,
      { expected },
      async () => {
        const job = await this.job(tx, owner, id);
        this.state(job, expected, ["posted", "posting"]);
        const rows = await tx.statementRow.findMany({
          where: { importId: id, userId: owner, journalId: { not: null } },
          orderBy: { position: "desc" },
          select: { journalId: true },
        });
        for (const row of rows)
          if (row.journalId)
            await this.finance.reverse(tx, owner, row.journalId);
        await tx.statementImport.update({
          where: { id },
          data: { state: "reversed", revision: { increment: 1 } },
        });
        await this.finance.audit(
          tx,
          owner,
          "import_reversed",
          "statement_import",
          id,
        );
        return { id, reversed: rows.length };
      },
    );
  }

  async discard(
    tx: Tx,
    owner: string,
    id: string,
    expected: number,
    cancel: boolean,
  ) {
    const job = await this.job(tx, owner, id);
    this.state(
      job,
      expected,
      cancel
        ? [...mutable, "review"]
        : [
            "uploaded",
            "failed",
            "needs_mapping",
            "review",
            "posted",
            "posting",
            "cancelled",
            "reversed",
          ],
    );
    if (cancel)
      await tx.statementRow.deleteMany({
        where: { importId: id, userId: owner },
      });
    return tx.statementImport.update({
      where: { id },
      data: {
        document: null,
        revision: { increment: 1 },
        ...(cancel ? { state: "cancelled" } : {}),
      },
      omit: withoutDocument,
    });
  }
}
