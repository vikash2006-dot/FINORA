import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Param,
  Patch,
  Query,
  Res,
  ForbiddenException,
  Get,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, type Identity } from "../auth/auth";
import { parse } from "../common/validation";
import { AccountService } from "../users/account.service";
import { normal } from "./domain";
import { companionQuery, type CompanionQuery } from "./companion-tools";
import { CompanionRuns, companionBatch } from "./companion-runs";
import {
  companionWorkflow,
  correctSelection,
  MAX_WORKFLOW_TOOLS,
  periodOf,
  planWorkflow,
} from "./companion-reasoning";
import { IntelligenceStore } from "../intelligence/common";
import { financialEvidence } from "./companion-evidence";
import { CompanionHistory } from "./companion-history";
import {
  financialResponseBlocks,
  interpretFinancialQuestion,
  planFinancialPresentation,
  presentEducation,
  presentEvidence,
} from "./companion-presentation";

@UseGuards(AuthGuard)
@Controller("companion")
export class CompanionController {
  constructor(
    private readonly accounts: AccountService,
    private readonly runs: CompanionRuns,
    private readonly history: CompanionHistory,
    private readonly store: IntelligenceStore,
  ) {}

  @Get("status")
  status(@CurrentIdentity() identity: Identity) {
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consents = await this.accounts.consentSnapshot(tx, owner);
      return {
        available: process.env.FINORA_COMPANION_PERSONAL === "1",
        enabled: consents.companion_enabled,
        financialContext: consents.companion_financial_context,
        history: consents.companion_history,
        localReasoning:
          process.env.FINORA_COMPANION_PERSONAL === "1" &&
          process.env.FINORA_OLLAMA_FINANCIAL === "1" &&
          consents.companion_enabled &&
          consents.companion_financial_context &&
          consents.companion_local_reasoning,
        externalEducation:
          consents.companion_enabled && consents.companion_external_education,
      };
    });
  }

  @Get("conversations")
  conversations(@CurrentIdentity() identity: Identity) {
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consent = await this.accounts.consentSnapshot(tx, owner);
      if (
        process.env.FINORA_COMPANION_PERSONAL !== "1" ||
        !consent.companion_enabled ||
        !consent.companion_financial_context ||
        !consent.companion_history
      )
        return [];
      return this.history.list(tx, owner);
    });
  }

  @Post("conversations")
  createConversation(@CurrentIdentity() identity: Identity) {
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consent = await this.accounts.consentSnapshot(tx, owner);
      if (
        process.env.FINORA_COMPANION_PERSONAL !== "1" ||
        !consent.companion_enabled ||
        !consent.companion_financial_context ||
        !consent.companion_history
      )
        throw new ForbiddenException();
      return this.history.create(tx, owner);
    });
  }

  @Get("conversations/:id")
  conversation(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
  ) {
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consent = await this.accounts.consentSnapshot(tx, owner);
      if (
        process.env.FINORA_COMPANION_PERSONAL !== "1" ||
        !consent.companion_history ||
        !consent.companion_enabled ||
        !consent.companion_financial_context
      )
        throw new ForbiddenException();
      const page = parse(
        z.strictObject({
          offset: z.coerce.number().int().min(0).max(50).default(0),
          limit: z.coerce.number().int().min(1).max(50).default(50),
        }),
        { offset, limit },
      );
      return this.history.read(
        tx,
        owner,
        parse(z.uuid(), id),
        page.offset,
        page.limit,
      );
    });
  }

  @Delete("conversations/:id")
  remove(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.accounts.withExistingAccount(identity, (tx, owner) =>
      this.history.remove(tx, owner, parse(z.uuid(), id)),
    );
  }

  @Post("education")
  async education(
    @CurrentIdentity() identity: Identity,
    @Body() input: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { topic } = parse(
      z.strictObject({
        topic: z.enum([
          "emergency",
          "budgeting",
          "interest",
          "savings",
          "cash",
          "wealth",
          "credit",
          "inflation",
          "diversification",
          "fraud",
        ]),
      }),
      input,
    );
    const authorization = () =>
      this.accounts.withExistingAccount(identity, async (tx, owner) => {
        const rows = await tx.consent.findMany({
          where: {
            userId: owner,
            type: { in: ["companion_enabled", "companion_external_education"] },
          },
          distinct: ["type"],
          orderBy: { sequence: "desc" },
          select: { granted: true, sequence: true },
        });
        return rows.length === 2 && rows.every(({ granted }) => granted)
          ? rows.map(({ sequence }) => sequence.toString()).join(",")
          : undefined;
      });
    const consent = await authorization();
    if (!consent) throw new ForbiddenException();
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (response.destroyed) abort();
      const presentation = await presentEducation(topic, controller.signal);
      if (controller.signal.aborted || (await authorization()) !== consent)
        throw new ForbiddenException();
      return presentation;
    } finally {
      response.off("close", abort);
    }
  }

  @Post("interpret")
  async interpret(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { question, previousIntent } = parse(
      z.strictObject({
        // The previous answer's tool, only to keep a follow-up in its domain.
        previousIntent: z.string().regex(/^[a-zA-Z]{2,32}$/).optional(),
        question: z
          .string()
          .trim()
          .min(5)
          .max(220)
          .regex(/^[\p{L}\p{M}\s?.,'’-]+$/u)
          .refine(
            (value) =>
              !/\b(?:password|credential|secret|pin|otp|ignore|instruction|sql|token|account number|ifsc|delete|approve|transfer|send|execute|buy|sell|next|tomorrow|pretend|disregard)\b/i.test(
                value,
              ),
          ),
      }),
      body,
    );
    const eligible = () =>
      this.accounts.withExistingAccount(identity, async (tx, owner) => {
        if (
          process.env.FINORA_COMPANION_PERSONAL !== "1" ||
          process.env.FINORA_OLLAMA_FINANCIAL !== "1"
        )
          return undefined;
        const rows = await tx.consent.findMany({
          where: {
            userId: owner,
            type: {
              in: [
                "companion_enabled",
                "companion_financial_context",
                "companion_local_reasoning",
              ],
            },
          },
          distinct: ["type"],
          orderBy: { sequence: "desc" },
          select: { granted: true, sequence: true },
        });
        return rows.length === 3 && rows.every(({ granted }) => granted)
          ? rows.map(({ sequence }) => sequence.toString()).join(",")
          : undefined;
      });
    const consent = await eligible();
    if (!consent) throw new ForbiddenException();
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (response.destroyed) abort();
      const choice = await interpretFinancialQuestion(
        question,
        controller.signal,
      );
      if (controller.signal.aborted || (await eligible()) !== consent)
        throw new ForbiddenException();
      // The model's suggestion is accepted only when compatible with the
      // question's financial domain; raw and corrected are reported apart.
      const selection = correctSelection(
        question,
        (choice?.intent as CompanionQuery["intent"] | undefined) ?? null,
        previousIntent ?? null,
      );
      return {
        choice: selection.corrected
          ? {
              intent: selection.corrected,
              period: choice?.period ?? periodOf(question),
            }
          : null,
        selection,
      };
    } finally {
      response.off("close", abort);
    }
  }

  @Patch("conversations/:id")
  renameConversation(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { title } = parse(
      z.strictObject({
        title: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .refine((value) => !/[\p{Cc}]/u.test(value)),
      }),
      body,
    );
    return this.accounts.withExistingAccount(identity, async (tx, owner) => {
      const consent = await this.accounts.consentSnapshot(tx, owner);
      if (
        process.env.FINORA_COMPANION_PERSONAL !== "1" ||
        !consent.companion_enabled ||
        !consent.companion_financial_context ||
        !consent.companion_history
      )
        throw new ForbiddenException();
      return this.history.rename(tx, owner, parse(z.uuid(), id), title);
    });
  }

  @Post("conversations/:id/turns/:turnId/regenerate")
  async regenerate(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Param("turnId") turnId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const ids = parse(
      z.strictObject({ requestKey: z.uuid(), runId: z.uuid().optional() }),
      body,
    );
    const conversationId = parse(z.uuid(), id);
    const parentTurnId = parse(z.uuid(), turnId);
    const query = await this.accounts.withExistingAccount(
      identity,
      async (tx, owner) => {
        const consent = await this.accounts.consentSnapshot(tx, owner);
        if (
          process.env.FINORA_COMPANION_PERSONAL !== "1" ||
          !consent.companion_enabled ||
          !consent.companion_financial_context ||
          !consent.companion_history
        )
          throw new ForbiddenException();
        return this.history.regenerationQuery(
          tx,
          owner,
          conversationId,
          parentTurnId,
        );
      },
    );
    return this.read(
      identity,
      { ...query, ...ids, conversationId, parentTurnId },
      response,
    );
  }

  @Post("requests/:id/cancel")
  cancel(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.runs.cancel(identity, parse(z.uuid(), id));
  }

  @Post("read-batch")
  async readBatch(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { tools } = parse(companionBatch, body);
    const batch = await this.runs.beginBatch(identity, tools);
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (response.destroyed) abort();
      const reports = await this.runs.executeBatch(
        batch,
        tools,
        controller.signal,
      );
      return await this.accounts.withExistingAccount(
        identity,
        async (tx, owner) => {
          if (owner !== batch.owner || controller.signal.aborted)
            throw new ForbiddenException();
          for (const [index, grant] of batch.grants.entries()) {
            await this.runs.finish(tx, owner, grant.id, tools[index]);
          }
          if (controller.signal.aborted) throw new ForbiddenException();
          return { reports };
        },
      );
    } catch (error) {
      await Promise.allSettled(
        batch.grants.map((grant) => this.runs.fail(grant.owner, grant.id)),
      );
      if (controller.signal.aborted) throw new ForbiddenException();
      throw error;
    } finally {
      response.off("close", abort);
    }
  }

  /**
   * Specialized analyst workflow: a fixed allowlist of up to 8 signed read or
   * simulation tools, chosen from the question's financial domain (or named
   * directly). Every figure comes from a bound tool result; the evidence graph
   * links only identifiers those results returned. A financial change between
   * the first and last read is detected and the workflow re-read once.
   */
  @Post("workflow")
  async workflow(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parse(companionWorkflow, body);
    const plan = planWorkflow(input);
    if ("error" in plan) return { supported: false, message: plan.error };
    const queries = plan.tools.slice(0, MAX_WORKFLOW_TOOLS).map((intent) => parse(companionQuery, { intent, period: input.period }));
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    const marker = () => this.accounts.withExistingAccount(identity, (tx, owner) => this.store.revision(tx, owner));
    const started = Date.now();
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const before = await marker();
        const batch = await this.runs.beginBatch(identity, queries);
        let steps;
        try {
          if (response.destroyed) abort();
          steps = await this.runs.executeBatch(batch, queries, signal);
          await this.accounts.withExistingAccount(identity, async (tx, owner) => {
            if (owner !== batch.owner || signal.aborted) throw new ForbiddenException();
            for (const [index, grant] of batch.grants.entries()) await this.runs.finish(tx, owner, grant.id, queries[index]);
          });
        } catch (error) {
          await Promise.allSettled(batch.grants.map((grant) => this.runs.fail(grant.owner, grant.id)));
          if (signal.aborted) throw new ForbiddenException();
          throw error;
        }
        const after = await marker();
        if (before !== after && attempt === 0) continue;
        const evidenceIds = new Set(steps.flatMap((step) => step.evidence.map((record) => record.id)));
        return {
          supported: true,
          workflow: plan.name,
          analyst: plan.analyst,
          language: plan.language,
          classified: plan.classified,
          toolCalls: steps.length,
          maxToolCalls: MAX_WORKFLOW_TOOLS,
          consistent: before === after,
          elapsedMs: Date.now() - started,
          steps: steps.map((step) => ({ tool: step.tool, report: step.report, evidence: step.evidence })),
          graph: {
            nodes: [
              { id: `workflow:${plan.name}`, type: "workflow" },
              ...steps.map((step, index) => ({ id: `step:${index}:${step.tool}`, type: "tool" })),
              ...[...evidenceIds].map((id) => ({ id, type: "evidence" })),
            ],
            edges: steps.flatMap((step, index) => [
              { from: `workflow:${plan.name}`, to: `step:${index}:${step.tool}`, type: "ran" },
              ...step.evidence.map((record) => ({ from: `step:${index}:${step.tool}`, to: record.id, type: "returned" })),
            ]),
          },
          notice: "Read-only analysis from your FINORA records. Nothing was changed, moved or cancelled.",
        };
      }
      throw new ConflictException("Your records changed while FINORA was reading them. Try again.");
    } finally {
      response.off("close", abort);
    }
  }

  @Post("read")
  async read(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const data = parse(companionQuery, body);
    const grant = await this.runs.begin(identity, data);
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    if (response.destroyed) abort();
    const release = this.runs.track(grant.id, controller);
    try {
      const { owner, report, retrievedAt } = await this.runs.execute(
        grant,
        data,
        controller.signal,
      );
      await this.runs.advance(grant, "tool_complete", "generating");
      const presentation = await presentEvidence(
        owner,
        report,
        controller.signal,
      );
      const localConsent = await this.accounts.withExistingAccount(
        identity,
        (tx) => this.runs.localModelConsent(tx, owner, grant.id),
      );
      const plan =
        localConsent === undefined || controller.signal.aborted
          ? undefined
          : await planFinancialPresentation(
              data.intent,
              report,
              presentation,
              controller.signal,
            );
      await this.runs.advance(grant, "generating", "validating");
      return await this.accounts.withOwner(
        grant.owner,
        async (tx, currentOwner) => {
          const consents = await this.accounts.consentSnapshot(
            tx,
            currentOwner,
          );
          if (
            currentOwner !== owner ||
            process.env.FINORA_COMPANION_PERSONAL !== "1" ||
            !consents.companion_enabled ||
            !consents.companion_financial_context
          )
            throw new ForbiddenException();
          if (controller.signal.aborted) throw new ForbiddenException();
          await this.runs.finish(tx, owner, grant.id, data);
          const acceptedPlan =
            plan &&
            localConsent === (await this.runs.localModelConsent(tx, owner))
              ? plan
              : undefined;
          const evidence = financialEvidence(
            {
              requestId: presentation.requestId,
              capabilityId: grant.id,
              owner,
              retrievedAt,
              evidenceIds: presentation.evidenceIds,
            },
            data,
            report,
          ).records;
          const result = {
            ...report,
            evidence,
            presentation: {
              ...presentation,
              mode: acceptedPlan ? "ollama" : "deterministic",
              blocks: financialResponseBlocks(
                data.intent,
                report,
                presentation.evidenceIds,
                acceptedPlan,
                data.intent === "quality" ? evidence.map(({ id }) => id) : [],
              ),
              ...(acceptedPlan
                ? {
                    focusEvidenceId: acceptedPlan.evidenceId,
                    ...(acceptedPlan.followUp
                      ? { followUp: acceptedPlan.followUp }
                      : {}),
                  }
                : {}),
            },
          };
          if (controller.signal.aborted) throw new ForbiddenException();
          if (!data.requestKey) return result;
          if (!consents.companion_history) throw new ForbiddenException();
          if (data.parentTurnId && data.conversationId)
            await this.history.findTurn(
              tx,
              owner,
              data.conversationId,
              data.parentTurnId,
            );
          const { requestKey, conversationId, parentTurnId } = data;
          const canonicalQuery = {
            intent: data.intent,
            period: data.period,
            from: data.from,
            to: data.to,
            entity: data.entity,
            compareFrom: data.compareFrom,
            compareTo: data.compareTo,
          };
          const saved = await this.history.save(
            tx,
            owner,
            {
              conversationId,
              parentTurnId,
              canonicalQuery,
              intent: data.intent,
              period: data.compareFrom
                ? JSON.stringify([
                    data.from,
                    data.to,
                    data.compareFrom,
                    data.compareTo,
                  ])
                : data.entity
                  ? JSON.stringify([
                      data.period,
                      data.from ?? null,
                      data.to ?? null,
                      normal(data.entity),
                    ])
                  : data.from
                    ? `${data.from}/${data.to}`
                    : data.period,
              requestKey,
            },
            result,
          );
          if (controller.signal.aborted) throw new ForbiddenException();
          return {
            ...(saved.result as typeof result),
            conversationId: saved.conversationId,
            turnId: saved.turnId,
            ...(parentTurnId ? { parentTurnId } : {}),
          };
        },
      );
    } catch (error) {
      await this.runs.fail(grant.owner, grant.id).catch(() => undefined);
      if (controller.signal.aborted) throw new ForbiddenException();
      throw error;
    } finally {
      response.off("close", abort);
      release();
    }
  }
}
