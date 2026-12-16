import { publicResult } from "./companion-evidence";
import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Database } from "../database/database";
import { companionQuery, type CompanionQuery } from "./companion-tools";
import type { Tx } from "./service";

const lifetime = 30 * 86_400_000;

@Injectable()
export class CompanionHistory implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly database: Database) {}
  onModuleInit() {
    const purge = () =>
      void this.database.companionConversation
        .deleteMany({
          where: { expiresAt: { lte: new Date() } },
        })
        .catch(() => undefined);
    purge();
    this.timer = setInterval(purge, 60 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  list(tx: Tx, owner: string) {
    return tx.companionConversation.findMany({
      where: { userId: owner, expiresAt: { gt: new Date() } },
      select: { id: true, title: true, updatedAt: true, expiresAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 25,
    });
  }
  async create(tx: Tx, owner: string, title = "Financial conversation") {
    const now = new Date();
    if (
      (await tx.companionConversation.count({
        where: { userId: owner, expiresAt: { gt: now } },
      })) >= 25
    )
      throw new ConflictException("Conversation limit reached.");
    return tx.companionConversation.create({
      data: {
        userId: owner,
        title,
        expiresAt: new Date(now.getTime() + lifetime),
      },
      select: { id: true, title: true, updatedAt: true, expiresAt: true },
    });
  }

  async read(tx: Tx, owner: string, id: string, offset = 0, limit = 50) {
    const record = await tx.companionConversation.findFirst({
      where: { id, userId: owner, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        title: true,
        turns: {
          select: {
            id: true,
            intent: true,
            period: true,
            result: true,
            parentTurnId: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          skip: offset,
          take: limit + 1,
        },
      },
    });
    if (!record) throw new NotFoundException();
    return {
      ...record,
      turns: record.turns.slice(0, limit).map((turn) => ({
        ...turn,
        result: publicResult(turn.result),
      })),
      nextOffset: record.turns.length > limit ? offset + limit : null,
    };
  }

  async rename(tx: Tx, owner: string, id: string, title: string) {
    const result = await tx.companionConversation.updateMany({
      where: { id, userId: owner, expiresAt: { gt: new Date() } },
      data: { title },
    });
    if (!result.count) throw new NotFoundException();
    return { id, title };
  }

  async findTurn(tx: Tx, owner: string, conversationId: string, id: string) {
    const turn = await tx.companionTurn.findFirst({
      where: {
        id,
        userId: owner,
        conversationId,
        conversation: { expiresAt: { gt: new Date() } },
      },
      select: { intent: true, period: true, canonicalQuery: true },
    });
    if (!turn) throw new NotFoundException();
    return turn;
  }

  async regenerationQuery(
    tx: Tx,
    owner: string,
    conversationId: string,
    id: string,
  ) {
    const turn = await this.findTurn(tx, owner, conversationId, id);
    let input: unknown = turn.canonicalQuery;
    if (!input) {
      if (turn.period.startsWith("[")) {
        const values = JSON.parse(turn.period);
        input =
          turn.intent === "comparison" || turn.intent === "spendingChange"
            ? {
                intent: turn.intent,
                from: values[0],
                to: values[1],
                compareFrom: values[2],
                compareTo: values[3],
              }
            : {
                intent: turn.intent,
                period: values[0],
                from: values[1] ?? undefined,
                to: values[2] ?? undefined,
                entity: values[3],
              };
      } else if (turn.period.includes("/")) {
        const [from, to] = turn.period.split("/");
        input = { intent: turn.intent, from, to };
      } else {
        input = { intent: turn.intent, period: turn.period };
      }
    }
    const query = companionQuery.safeParse(input);
    if (!query.success)
      throw new ConflictException("This saved request cannot be regenerated.");
    return query.data;
  }
  async remove(tx: Tx, owner: string, id: string) {
    const deleted = await tx.companionConversation.deleteMany({
      where: { id, userId: owner },
    });
    if (!deleted.count) throw new NotFoundException();
    return { deleted: true };
  }
  async save(
    tx: Tx,
    owner: string,
    input: {
      conversationId?: string;
      requestKey: string;
      intent: string;
      period: string;
      canonicalQuery?: CompanionQuery;
      parentTurnId?: string;
    },
    result: Prisma.InputJsonObject,
  ) {
    const now = new Date();
    const existing = await tx.companionTurn.findUnique({
      where: {
        userId_requestKey: { userId: owner, requestKey: input.requestKey },
      },
      include: { conversation: { select: { expiresAt: true } } },
    });
    if (existing) {
      if (
        existing.intent !== input.intent ||
        existing.period !== input.period ||
        existing.parentTurnId !== (input.parentTurnId ?? null) ||
        (input.conversationId &&
          input.conversationId !== existing.conversationId) ||
        existing.conversation.expiresAt <= now
      )
        throw new ConflictException();
      return {
        conversationId: existing.conversationId,
        turnId: existing.id,
        result: existing.result,
      };
    }
    let id = input.conversationId;
    if (!id) {
      id = (await this.create(tx, owner)).id;
    } else {
      const updated = await tx.companionConversation.updateMany({
        where: { id, userId: owner, expiresAt: { gt: now } },
        data: { updatedAt: now },
      });
      if (!updated.count) throw new NotFoundException();
    }
    if (
      (await tx.companionTurn.count({
        where: { userId: owner, conversationId: id },
      })) >= 50
    )
      throw new ConflictException("Conversation length limit reached.");
    const turn = await tx.companionTurn.create({
      data: {
        userId: owner,
        conversationId: id,
        requestKey: input.requestKey,
        intent: input.intent,
        period: input.period,
        canonicalQuery: input.canonicalQuery,
        parentTurnId: input.parentTurnId,
        result,
      },
    });
    return { conversationId: id, turnId: turn.id, result };
  }
}
