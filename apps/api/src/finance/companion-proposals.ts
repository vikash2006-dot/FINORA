import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiTags } from "@nestjs/swagger";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "../auth/auth";
import { parse } from "../common/validation";
import { AccountService } from "../users/account.service";
import { budgetEdit, BudgetService } from "./budgets";
import { decimal, id, keySchema, minor } from "./domain";
import { allocation, GoalService } from "./goals";
import { FinanceService, type Tx } from "./service";

// Gate A · structured proposal confirmation.
//
// The Companion never changes records. A plainly worded change request is
// parsed deterministically in the browser (companion-domain.ts), resolved here
// against the owner's own budgets or goals into a typed proposal, shown as a
// card the person can edit, and applied only when they press Confirm. Confirm
// re-checks the revision the proposal was built from (stale → 409) and goes
// through the same budget and goal services, idempotency and audit as the
// Budgets and Goals pages. No AI output is ever an input to either route.

const amount = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/);
const target = z.string().trim().min(2).max(40).regex(/^[\p{L}\p{M}\p{N} &'-]+$/u);
export const proposalInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("budgetLimit"), target, change: z.enum(["set", "increase", "decrease"]), amount }),
  z.strictObject({ kind: z.literal("goalAllocation"), target, amount }),
]);
export const proposalConfirm = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("budgetLimit"),
    planId: id,
    expectedRevision: z.number().int().positive(),
    categoryId: id,
    limit: amount,
  }),
  z.strictObject({
    kind: z.literal("goalAllocation"),
    goalId: id,
    expectedRevision: z.number().int().positive(),
    allocatedBefore: amount,
    accountId: id,
    amount,
  }),
]);

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Exact name first, then a unique containing match; otherwise the choices. */
function pick<T extends { name: string }>(items: T[], wanted: string) {
  const key = normalize(wanted);
  const exact = items.filter((item) => normalize(item.name) === key);
  if (exact.length === 1) return { item: exact[0] };
  const near = items.filter((item) => normalize(item.name).includes(key) || key.includes(normalize(item.name)));
  if (near.length === 1) return { item: near[0] };
  return { choices: (near.length ? near : items).slice(0, 8).map((item) => item.name) };
}

@ApiTags("Companion")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("companion/proposals")
export class CompanionProposalController {
  constructor(
    private readonly accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly budgets: BudgetService,
    private readonly goals: GoalService,
  ) {}

  private async consented(tx: Tx, owner: string) {
    const types = ["companion_enabled", "companion_financial_context"];
    const rows = await tx.consent.findMany({
      where: { userId: owner, type: { in: types } },
      distinct: ["type"],
      orderBy: { sequence: "desc" },
      select: { granted: true },
    });
    if (rows.length !== types.length || rows.some((row) => !row.granted)) throw new ForbiddenException();
  }

  /** Builds a proposal. Reads only; nothing is written. */
  @Post()
  propose(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const input = parse(proposalInput, body);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      await this.consented(tx, owner);
      return input.kind === "budgetLimit" ? this.budgetProposal(tx, owner, input) : this.goalProposal(tx, owner, input);
    });
  }

  /** Applies a confirmed proposal through the ordinary budget or goal service. */
  @Post("confirm")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  confirm(@CurrentIdentity() identity: Identity, @Headers("idempotency-key") key: string, @Body() body: unknown) {
    const input = parse(proposalConfirm, body);
    const token = parse(keySchema, key);
    return this.accounts.withAccount(identity, async (tx, owner) => {
      await this.consented(tx, owner);
      const operation = input.kind === "budgetLimit" ? "companion.proposal.budget" : "companion.proposal.goal";
      return this.finance.operation(tx, owner, operation, token, input, async () => {
        const result = input.kind === "budgetLimit" ? await this.applyBudget(tx, owner, input) : await this.applyGoal(tx, owner, input);
        return result as Prisma.InputJsonObject;
      });
    });
  }

  private async activePlan(tx: Tx, owner: string) {
    const plan = await tx.budgetPlan.findFirst({
      where: { userId: owner, status: "active" },
      orderBy: [{ updatedAt: "desc" }],
      select: { id: true },
    });
    return plan ? this.budgets.plan(tx, owner, plan.id) : null;
  }

  private async budgetProposal(tx: Tx, owner: string, input: Extract<z.output<typeof proposalInput>, { kind: "budgetLimit" }>) {
    const plan = await this.activePlan(tx, owner);
    if (!plan) return { status: "unavailable", message: "You have no active budget. Create one in Budgets first." };
    const latest = plan.revisions.at(-1)!;
    const categories = await tx.financeCategory.findMany({
      where: { userId: owner, classification: "expense", archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const found = pick(categories, input.target);
    if (!found.item) return { status: "needs_choice", message: `Which category did you mean?`, choices: found.choices };
    const current = latest.limits.find((limit) => limit.categoryId === found.item.id);
    const before = current ? minor(current.limitAmount.toString()) : 0n;
    const change = minor(input.amount);
    const after = input.change === "set" ? change : input.change === "increase" ? before + change : before - change;
    if (after < 0n) return { status: "invalid", message: `The ${found.item.name} limit is ${decimal(before)}; it cannot go below zero.` };
    const others = latest.limits.filter((limit) => limit.categoryId !== found.item.id).reduce((sum, limit) => sum + minor(limit.limitAmount.toString()), 0n);
    const overall = minor(latest.overallLimit.toString());
    return {
      status: "ready",
      proposal: {
        kind: "budgetLimit",
        planId: plan.id,
        planName: plan.name,
        expectedRevision: plan.revision,
        categoryId: found.item.id,
        categoryName: found.item.name,
        currentLimit: current ? decimal(before) : null,
        limit: decimal(after),
        overall: decimal(overall),
        categoryTotalAfter: decimal(others + after),
        exceedsOverall: others + after > overall && !latest.allowOverallocation,
      },
      note: "Nothing changes until you confirm. The change applies from this month in the same way as an edit on the Budgets page.",
    };
  }

  private async goalProposal(tx: Tx, owner: string, input: Extract<z.output<typeof proposalInput>, { kind: "goalAllocation" }>) {
    const goals = (await this.goals.list(tx, owner, false)).goals.filter((goal: { status: string }) => goal.status === "active");
    if (!goals.length) return { status: "unavailable", message: "You have no active goals. Create one in Goals first." };
    const found = pick(goals as { id: string; name: string; revision: number; allocated: string; target: string }[], input.target);
    if (!found.item) return { status: "needs_choice", message: "Which goal did you mean?", choices: found.choices };
    const goal = found.item;
    const value = minor(input.amount);
    if (value <= 0n) return { status: "invalid", message: "Enter an amount above zero." };
    const funding = await this.goals.funding(tx, owner);
    const accounts = funding.items.filter((item) => !item.archived).sort((a, b) => (b.unallocated > a.unallocated ? 1 : b.unallocated < a.unallocated ? -1 : 0));
    const account = accounts.find((item) => item.unallocated >= value);
    return {
      status: account ? "ready" : "insufficient",
      ...(account ? {} : { message: `No single account has ${decimal(value)} unallocated. The most available is ${decimal(accounts[0]?.unallocated ?? 0n)}.` }),
      proposal: {
        kind: "goalAllocation",
        goalId: goal.id,
        goalName: goal.name,
        expectedRevision: goal.revision,
        allocatedBefore: goal.allocated,
        target: goal.target,
        amount: decimal(value),
        allocatedAfter: decimal(minor(goal.allocated) + value),
        accountId: account?.id ?? null,
        accounts: accounts.map((item) => ({ id: item.id, name: item.name, unallocated: decimal(item.unallocated) })),
      },
      note: "Allocating reserves money you already hold for this goal. No money moves between accounts and nothing changes until you confirm.",
    };
  }

  private async applyBudget(tx: Tx, owner: string, input: Extract<z.output<typeof proposalConfirm>, { kind: "budgetLimit" }>) {
    const plan = await this.budgets.plan(tx, owner, input.planId);
    if (plan.revision !== input.expectedRevision) throw new ConflictException("This budget changed after the proposal was made. Ask again to get a fresh proposal.");
    const latest = plan.revisions.at(-1)!;
    const category = await tx.financeCategory.findFirst({ where: { userId: owner, id: input.categoryId, classification: "expense", archivedAt: null }, select: { id: true } });
    if (!category) throw new ConflictException("That category is no longer available.");
    const categories = latest.limits
      .filter((limit) => limit.categoryId !== input.categoryId)
      .map((limit) => ({ categoryId: limit.categoryId, limit: decimal(minor(limit.limitAmount.toString())), rollover: limit.rollover, thresholds: limit.thresholds }));
    categories.push({ categoryId: input.categoryId, limit: input.limit, rollover: latest.limits.find((limit) => limit.categoryId === input.categoryId)?.rollover ?? "none", thresholds: latest.limits.find((limit) => limit.categoryId === input.categoryId)?.thresholds ?? [50, 80, 100] });
    const edit = parse(budgetEdit, { expectedRevision: input.expectedRevision, categories });
    await this.budgets.edit(tx, owner, input.planId, edit);
    return { applied: true, kind: "budgetLimit", planId: input.planId, categoryId: input.categoryId, limit: input.limit };
  }

  private async applyGoal(tx: Tx, owner: string, input: Extract<z.output<typeof proposalConfirm>, { kind: "goalAllocation" }>) {
    const goal = (await this.goals.list(tx, owner, false)).goals.find((item: { id: string }) => item.id === input.goalId) as
      | { revision: number; allocated: string; status: string }
      | undefined;
    if (!goal) throw new ConflictException("That goal is no longer available.");
    if (goal.revision !== input.expectedRevision || minor(goal.allocated) !== minor(input.allocatedBefore))
      throw new ConflictException("This goal changed after the proposal was made. Ask again to get a fresh proposal.");
    const data = parse(allocation, { accountId: input.accountId, amount: input.amount, note: "Confirmed from a Companion proposal" });
    await this.goals.allocate(tx, owner, input.goalId, data);
    return { applied: true, kind: "goalAllocation", goalId: input.goalId, amount: input.amount };
  }
}
