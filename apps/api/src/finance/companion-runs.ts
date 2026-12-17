import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiExcludeController } from "@nestjs/swagger";
import { Prisma } from "@prisma/client";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import type { Identity } from "../auth/auth";
import { parse } from "../common/validation";
import { Database } from "../database/database";
import { AccountService } from "../users/account.service";
import { financialEvidence } from "./companion-evidence";
import { callCompanion } from "./companion-presentation";
import {
  companionQuery,
  companionTool,
  hasBoundToolOutput,
  CompanionTools,
  type CompanionQuery,
} from "./companion-tools";

const callbackPath = "/api/v1/internal/companion/tool";
const callback = z.strictObject({
  request_id: z.uuid(),
  parent_id: z.uuid().optional(),
  tool: companionTool,
});
type Callback = z.infer<typeof callback>;
type Grant = { id: string; owner: string };
type BatchGrant = { parentId: string; owner: string; grants: Grant[] };

export const companionBatch = z.strictObject({
  tools: z
    .array(companionQuery)
    .min(2)
    .max(3)
    .refine((queries) =>
      queries.every(
        (query) => !query.conversationId && !query.requestKey && !query.runId,
      ),
    ),
});

@Injectable()
export class CompanionRuns implements OnModuleInit, OnModuleDestroy {
  private readonly active = new Map<string, AbortController>();
  private cleanup?: NodeJS.Timeout;

  constructor(
    private readonly database: Database,
    private readonly accounts: AccountService,
    private readonly tools: CompanionTools,
  ) {}

  onModuleInit() {
    const purge = () => {
      void this.database.companionRun
        .deleteMany({
          where: { expiresAt: { lte: new Date() } },
        })
        .catch(() => undefined);
    };
    purge();
    this.cleanup = setInterval(purge, 30_000);
    this.cleanup.unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleanup);
  }

  private async consentVersion(
    tx: Prisma.TransactionClient,
    owner: string,
    query: CompanionQuery,
  ) {
    const types = ["companion_enabled", "companion_financial_context"];
    if (query.requestKey) types.push("companion_history");
    const rows = await tx.consent.findMany({
      where: { userId: owner, type: { in: types } },
      distinct: ["type"],
      orderBy: { sequence: "desc" },
      select: { granted: true, sequence: true },
    });
    if (
      process.env.FINORA_COMPANION_PERSONAL !== "1" ||
      rows.length !== types.length ||
      rows.some((row) => !row.granted)
    )
      throw new ForbiddenException();
    return rows.map((row) => row.sequence.toString()).join(",");
  }

  begin(identity: Identity, query: CompanionQuery) {
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consentVersion = await this.consentVersion(tx, owner, query);
      if (
        query.conversationId &&
        !(await tx.companionConversation.findFirst({
          where: {
            id: query.conversationId,
            userId: owner,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        }))
      )
        throw new NotFoundException();
      const id = query.runId ?? randomUUID();
      const inserted = await tx.companionRun.createMany({
        data: {
          id,
          userId: owner,
          consentVersion,
          query,
          expiresAt: new Date(Date.now() + 25_000),
          state: "accepted",
        },
        skipDuplicates: true,
      });
      if (inserted.count !== 1) throw new ConflictException();
      return { id, owner };
    });
  }

  beginBatch(identity: Identity, queries: CompanionQuery[]) {
    return this.accounts.withExistingAccount(
      identity,
      async (tx, owner): Promise<BatchGrant> => {
        const parentId = randomUUID();
        const expiresAt = new Date(Date.now() + 25_000);
        const consentVersion = await this.consentVersion(tx, owner, queries[0]);
        const records = queries.map((query) => ({
          id: randomUUID(),
          parentId,
          userId: owner,
          consentVersion,
          query,
          expiresAt,
          state: "accepted",
        }));
        await tx.companionRun.createMany({ data: records });
        return {
          parentId,
          owner,
          grants: records.map(({ id }) => ({ id, owner })),
        };
      },
    );
  }

  async executeBatch(
    batch: BatchGrant,
    queries: CompanionQuery[],
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const calls = batch.grants.map(({ id }, index) => ({
      request_id: id,
      tool: queries[index].intent,
    }));
    if (
      /^[a-f0-9]{64}$/i.test(process.env.FINORA_COMPANION_INTERNAL_KEY ?? "")
    ) {
      await callCompanion(
        "orchestrate-batch",
        { request_id: batch.parentId, calls },
        calls.length > 3 ? 12_000 : 8_000,
        signal,
      );
    } else {
      for (const packet of calls) {
        signal.throwIfAborted();
        await this.readBoundTool(
          { ...packet, parent_id: batch.parentId },
          signal,
        );
      }
    }
    signal.throwIfAborted();
    const reports = await Promise.all(
      batch.grants.map(async (grant, index) => ({
        tool: queries[index].intent,
        ...(await this.boundReport(grant, queries[index], batch.parentId)),
      })),
    );
    const result = reports.map(({ tool, report, retrievedAt }, index) => {
      const capabilityId = batch.grants[index].id;
      const evidence = financialEvidence(
        {
          requestId: batch.parentId,
          capabilityId,
          owner: batch.owner,
          retrievedAt,
          evidenceIds: report.metrics.map(
            (_, ordinal) => `${capabilityId}:${ordinal}`,
          ),
        },
        queries[index],
        report,
      ).records;
      return { tool, report, evidence };
    });
    if (Buffer.byteLength(JSON.stringify(result)) > (queries.length > 3 ? 98_304 : 32_768))
      throw new ConflictException(
        "Financial tool output exceeded the request limit",
      );
    return result;
  }

  track(id: string, controller: AbortController) {
    this.active.set(id, controller);
    return () => this.active.delete(id);
  }

  async execute(grant: Grant, query: CompanionQuery, signal: AbortSignal) {
    const packet = { request_id: grant.id, tool: query.intent };
    signal.throwIfAborted();
    if (
      /^[a-f0-9]{64}$/i.test(process.env.FINORA_COMPANION_INTERNAL_KEY ?? "")
    ) {
      await callCompanion("orchestrate", packet, 8_000, signal);
    } else {
      await this.readBoundTool(packet, signal);
    }
    signal.throwIfAborted();
    return this.boundReport(grant, query);
  }

  private async boundReport(
    grant: Grant,
    query: CompanionQuery,
    parentId: string | null = null,
  ) {
    const record = await this.database.companionRun.findFirst({
      where: {
        id: grant.id,
        userId: grant.owner,
        state: "tool_complete",
        parentId,
        expiresAt: { gt: new Date() },
      },
      select: { evidence: true },
    });
    const envelope = z
      .strictObject({ report: z.unknown(), retrievedAt: z.iso.datetime() })
      .safeParse(record?.evidence);
    if (
      !envelope.success ||
      !hasBoundToolOutput(query.intent, envelope.data.report)
    )
      throw new ConflictException("Companion request did not complete");
    return {
      owner: grant.owner,
      report: envelope.data.report,
      retrievedAt: envelope.data.retrievedAt,
    };
  }

  async fail(owner: string, id: string) {
    await this.database.companionRun.updateMany({
      where: {
        id,
        userId: owner,
        state: {
          in: [
            "accepted",
            "executing_tools",
            "tool_complete",
            "generating",
            "validating",
          ],
        },
      },
      data: { state: "failed", evidence: Prisma.DbNull, query: {} },
    });
  }

  async readBoundTool(packet: Callback, signal?: AbortSignal) {
    if (signal?.aborted) throw new ForbiddenException();
    const match = await this.database.companionRun.findUnique({
      where: { id: packet.request_id },
      select: { userId: true },
    });
    if (!match) throw new ForbiddenException();
    const authorize = async (
      tx: Prisma.TransactionClient,
      owner: string,
      expected: "accepted" | "executing_tools",
    ) => {
      const record = await tx.companionRun.findUnique({
        where: { id: packet.request_id },
      });
      if (
        signal?.aborted ||
        !record ||
        record.userId !== owner ||
        record.state !== expected ||
        record.expiresAt <= new Date() ||
        record.parentId !== (packet.parent_id ?? null)
      )
        throw new ForbiddenException();
      const query = companionQuery.parse(record.query);
      if (
        query.intent !== packet.tool ||
        record.consentVersion !== (await this.consentVersion(tx, owner, query))
      )
        throw new ForbiddenException();
      return { record, query };
    };
    await this.accounts.withOwner(match.userId, async (tx, owner) => {
      const { record } = await authorize(tx, owner, "accepted");
      await tx.companionRun.update({
        where: { id: record.id },
        data: { state: "executing_tools" },
      });
    });
    await this.accounts.withOwner(match.userId, async (tx, owner) => {
      const { record, query } = await authorize(tx, owner, "executing_tools");
      const { report } = await this.tools.read(tx, owner, query);
      if (!hasBoundToolOutput(query.intent, report))
        throw new ConflictException(
          "Financial report did not match its tool contract",
        );
      if (signal?.aborted || record.expiresAt <= new Date())
        throw new ForbiddenException();
      await tx.companionRun.update({
        where: { id: record.id, state: "executing_tools" },
        data: {
          state: "tool_complete",
          evidence: { report, retrievedAt: new Date().toISOString() },
        },
      });
    });
  }

  async localModelConsent(
    tx: Prisma.TransactionClient,
    owner: string,
    id?: string,
  ) {
    if (process.env.FINORA_OLLAMA_FINANCIAL !== "1") return undefined;
    if (id) {
      const run = await tx.companionRun.findFirst({
        where: {
          id,
          userId: owner,
          state: "generating",
          expiresAt: { gt: new Date() },
        },
        select: { query: true, consentVersion: true },
      });
      if (
        !run ||
        run.consentVersion !==
          (await this.consentVersion(
            tx,
            owner,
            companionQuery.parse(run.query),
          ))
      )
        return undefined;
    }
    const consent = await tx.consent.findFirst({
      where: { userId: owner, type: "companion_local_model" },
      orderBy: { sequence: "desc" },
      select: { granted: true, sequence: true },
    });
    return consent?.granted ? consent.sequence : undefined;
  }

  async advance(
    grant: Grant,
    from: "tool_complete" | "generating",
    to: "generating" | "validating",
  ) {
    const updated = await this.database.companionRun.updateMany({
      where: {
        id: grant.id,
        userId: grant.owner,
        state: from,
        expiresAt: { gt: new Date() },
      },
      data: { state: to },
    });
    if (!updated.count) throw new ForbiddenException();
  }

  async finish(
    tx: Prisma.TransactionClient,
    owner: string,
    id: string,
    query: CompanionQuery,
  ) {
    const consentVersion = await this.consentVersion(tx, owner, query);
    const result = await tx.companionRun.updateMany({
      where: {
        id,
        userId: owner,
        state: { in: ["tool_complete", "validating"] },
        consentVersion,
        expiresAt: { gt: new Date() },
      },
      data: { state: "completed", evidence: Prisma.DbNull, query: {} },
    });
    if (result.count !== 1) throw new ForbiddenException();
  }

  async cancel(identity: Identity, id: string) {
    const result = await this.accounts.withExistingAccount(
      identity,
      async (tx, owner) => {
        const result = await tx.companionRun.updateMany({
          where: {
            id,
            userId: owner,
            state: {
              in: [
                "accepted",
                "executing_tools",
                "tool_complete",
                "generating",
                "validating",
              ],
            },
          },
          data: { state: "cancelled", evidence: Prisma.DbNull, query: {} },
        });
        if (result.count === 1) return { cancelled: true };
        const previous = await tx.companionRun.findFirst({
          where: { id, userId: owner, state: "completed" },
          select: { id: true },
        });
        return previous
          ? { cancelled: false, state: "completed" as const }
          : { cancelled: false };
      },
    );
    if (result.cancelled) this.active.get(id)?.abort();
    return result;
  }
}

@ApiExcludeController()
@Controller("internal/companion")
export class CompanionInternalController {
  constructor(private readonly runs: CompanionRuns) {}

  // Every user's tool callbacks arrive from the one AI-service address, so the
  // per-address user limit (120 a minute) would throttle the Companion for all
  // users at once. Each callback is HMAC-signed and redeems a single-use run
  // that a throttled user request created (at most 8 per workflow), so this
  // route gets its own bounded limit instead.
  @Throttle({ default: { limit: 3000, ttl: 60_000 } })
  @Post("tool")
  async tool(
    @Req() request: Request & { rawBody?: Buffer },
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const secret = process.env.FINORA_COMPANION_INTERNAL_KEY ?? "";
    const stamp = request.get("x-finora-time") ?? "";
    const signature = request.get("x-finora-signature") ?? "";
    if (
      !/^[a-f0-9]{64}$/i.test(secret) ||
      !/^\d{10}$/.test(stamp) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 25 ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      request.originalUrl !== callbackPath ||
      !request.rawBody ||
      request.rawBody.length > 512
    )
      throw new UnauthorizedException();
    const digest = createHmac("sha256", Buffer.from(secret, "hex"))
      .update(`finora-ai\nfinora-api\nPOST\n${callbackPath}\n${stamp}\n`)
      .update(request.rawBody)
      .digest();
    if (!timingSafeEqual(digest, Buffer.from(signature, "hex")))
      throw new UnauthorizedException();

    const packet = parse(callback, body);
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (response.destroyed) abort();
      await this.runs.readBoundTool(packet, controller.signal);
      return { requestId: packet.request_id };
    } finally {
      response.off("close", abort);
    }
  }
}
