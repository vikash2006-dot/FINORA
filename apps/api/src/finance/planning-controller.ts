import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiTags } from "@nestjs/swagger";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "../auth/auth";
import { JsonBody } from "../common/openapi";
import { parse } from "../common/validation";
import { AccountService } from "../users/account.service";
import {
  budgetArchive,
  budgetCreate,
  budgetEdit,
  budgetSimulation,
  BudgetService,
  monthField,
  templatePreview,
} from "./budgets";
import { id, keySchema } from "./domain";
import {
  allocation,
  capacity,
  essentials,
  goalClose,
  goalCreate,
  goalEdit,
  GoalService,
  projection,
  reduction,
  release,
} from "./goals";
import { FinanceService, type Tx } from "./service";

const keyHeader = () => ApiHeader({ name: "Idempotency-Key", required: true });
const monthQuery = z.strictObject({ month: monthField.optional() });
const historyQuery = z.strictObject({
  months: z.coerce.number().int().min(1).max(24).default(6),
});
const alertQuery = z.strictObject({
  planId: id.optional(),
  unread: z.enum(["true", "false"]).optional(),
});
const alertAction = z.strictObject({ action: z.enum(["read", "dismiss"]) });
const lookbackQuery = z.strictObject({
  months: z.coerce.number().int().min(3).max(12).default(6),
});
const json = (value: unknown) => value as Prisma.InputJsonObject;

@ApiTags("Budgets")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("budgets")
export class BudgetController {
  constructor(
    private readonly accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly budgets: BudgetService,
  ) {}

  private write(
    identity: Identity,
    operation: string,
    key: string,
    body: unknown,
    work: (tx: Tx, owner: string) => Promise<unknown>,
  ) {
    const token = parse(keySchema, key);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.operation(tx, owner, operation, token, body, async () =>
        json(await work(tx, owner)),
      ),
    );
  }

  private read<T>(identity: Identity, work: (tx: Tx, owner: string) => Promise<T>) {
    return this.accounts.withAccount(identity, work);
  }

  @Get()
  list(@CurrentIdentity() identity: Identity) {
    return this.read(identity, (tx, owner) => this.budgets.list(tx, owner));
  }

  @Get("current")
  current(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const { month } = parse(monthQuery, query);
    return this.read(identity, (tx, owner) => this.budgets.current(tx, owner, month, true));
  }

  @Get("alerts")
  alerts(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const data = parse(alertQuery, query);
    return this.read(identity, (tx, owner) =>
      this.budgets.alerts(tx, owner, { planId: data.planId, unread: data.unread === "true" }),
    );
  }

  @Post("alerts/:alertId")
  @JsonBody(alertAction)
  markAlert(
    @CurrentIdentity() identity: Identity,
    @Param("alertId") alertId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, alertId);
    const { action } = parse(alertAction, body);
    return this.read(identity, (tx, owner) => this.budgets.markAlert(tx, owner, target, action));
  }

  @Get("suggestions")
  suggestions(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const { months } = parse(lookbackQuery, query);
    return this.read(identity, (tx, owner) => this.budgets.suggestions(tx, owner, months));
  }

  @Post("templates/preview")
  @JsonBody(templatePreview)
  template(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(templatePreview, body);
    return this.read(identity, (tx, owner) => this.budgets.templatePreview(tx, owner, data));
  }

  @Post()
  @keyHeader()
  @JsonBody(budgetCreate)
  create(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(budgetCreate, body);
    return this.write(identity, "budget.create", key, data, (tx, owner) =>
      this.budgets.create(tx, owner, data),
    );
  }

  @Get(":planId")
  plan(@CurrentIdentity() identity: Identity, @Param("planId") planId: string) {
    const target = parse(id, planId);
    return this.read(identity, async (tx, owner) =>
      this.budgets.view(await this.budgets.plan(tx, owner, target)),
    );
  }

  @Patch(":planId")
  @keyHeader()
  @JsonBody(budgetEdit)
  edit(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, planId);
    const data = parse(budgetEdit, body);
    return this.write(identity, "budget.edit", key, { target, data }, (tx, owner) =>
      this.budgets.edit(tx, owner, target, data),
    );
  }

  @Post(":planId/archive")
  @keyHeader()
  @JsonBody(budgetArchive)
  archive(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, planId);
    const data = parse(budgetArchive, body);
    return this.write(identity, "budget.archive", key, { target, data }, (tx, owner) =>
      this.budgets.archive(tx, owner, target, data.expectedRevision),
    );
  }

  @Get(":planId/period")
  period(
    @CurrentIdentity() identity: Identity,
    @Param("planId") planId: string,
    @Query() query: unknown,
  ) {
    const target = parse(id, planId);
    const { month } = parse(monthQuery, query);
    return this.read(identity, async (tx, owner) => {
      const today = await this.finance.today(tx, owner);
      const chosen = month ?? today.toISOString().slice(0, 7) + "-01";
      return this.budgets.period(tx, owner, target, chosen, true);
    });
  }

  @Get(":planId/history")
  history(
    @CurrentIdentity() identity: Identity,
    @Param("planId") planId: string,
    @Query() query: unknown,
  ) {
    const target = parse(id, planId);
    const { months } = parse(historyQuery, query);
    return this.read(identity, (tx, owner) => this.budgets.history(tx, owner, target, months));
  }

  @Post(":planId/simulate")
  @JsonBody(budgetSimulation)
  simulate(
    @CurrentIdentity() identity: Identity,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, planId);
    const data = parse(budgetSimulation, body);
    return this.read(identity, (tx, owner) => this.budgets.simulate(tx, owner, target, data));
  }
}

@ApiTags("Goals")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("goals")
export class GoalController {
  constructor(
    private readonly accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly goals: GoalService,
  ) {}

  private write(
    identity: Identity,
    operation: string,
    key: string,
    body: unknown,
    work: (tx: Tx, owner: string) => Promise<unknown>,
  ) {
    const token = parse(keySchema, key);
    return this.accounts.withAccount(identity, (tx, owner) =>
      this.finance.operation(tx, owner, operation, token, body, async () =>
        json(await work(tx, owner)),
      ),
    );
  }

  private read<T>(identity: Identity, work: (tx: Tx, owner: string) => Promise<T>) {
    return this.accounts.withAccount(identity, work);
  }

  @Get()
  list(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const { closed } = parse(z.strictObject({ closed: z.enum(["true", "false"]).optional() }), query);
    return this.read(identity, (tx, owner) => this.goals.list(tx, owner, closed === "true"));
  }

  @Get("funding")
  funding(@CurrentIdentity() identity: Identity) {
    return this.read(identity, async (tx, owner) => (await this.goals.list(tx, owner)).funding);
  }

  @Get("capacity-hint")
  hint(@CurrentIdentity() identity: Identity) {
    return this.read(identity, (tx, owner) => this.goals.capacityHint(tx, owner));
  }

  @Post()
  @keyHeader()
  @JsonBody(goalCreate)
  create(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(goalCreate, body);
    return this.write(identity, "goal.create", key, data, (tx, owner) => this.goals.create(tx, owner, data));
  }

  @Post("simulations/projection")
  @JsonBody(projection)
  projection(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(projection, body);
    return this.read(identity, async () => this.goals.projection(data));
  }

  @Post("simulations/expense-reduction")
  @JsonBody(reduction)
  reduction(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(reduction, body);
    return this.read(identity, (tx, owner) => this.goals.reduction(tx, owner, data));
  }

  @Post("simulations/capacity")
  @JsonBody(capacity)
  capacity(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(capacity, body);
    return this.read(identity, (tx, owner) => this.goals.capacity(tx, owner, data));
  }

  @Post("simulations/emergency-essentials")
  @JsonBody(essentials)
  essentials(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(essentials, body);
    return this.read(identity, (tx, owner) => this.goals.essentials(tx, owner, data));
  }

  @Get(":goalId")
  detail(@CurrentIdentity() identity: Identity, @Param("goalId") goalId: string) {
    const target = parse(id, goalId);
    return this.read(identity, (tx, owner) => this.goals.detail(tx, owner, target));
  }

  @Patch(":goalId")
  @keyHeader()
  @JsonBody(goalEdit)
  edit(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("goalId") goalId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, goalId);
    const data = parse(goalEdit, body);
    return this.write(identity, "goal.edit", key, { target, data }, (tx, owner) => this.goals.edit(tx, owner, target, data));
  }

  @Post(":goalId/close")
  @keyHeader()
  @JsonBody(goalClose)
  close(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("goalId") goalId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, goalId);
    const data = parse(goalClose, body);
    return this.write(identity, "goal.close", key, { target, data }, (tx, owner) => this.goals.close(tx, owner, target, data));
  }

  @Post(":goalId/allocations")
  @keyHeader()
  @JsonBody(allocation)
  allocate(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("goalId") goalId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, goalId);
    const data = parse(allocation, body);
    return this.write(identity, "goal.allocate", key, { target, data }, (tx, owner) => this.goals.allocate(tx, owner, target, data));
  }

  @Post(":goalId/releases")
  @keyHeader()
  @JsonBody(release)
  release(
    @CurrentIdentity() identity: Identity,
    @Headers("idempotency-key") key: string,
    @Param("goalId") goalId: string,
    @Body() body: unknown,
  ) {
    const target = parse(id, goalId);
    const data = parse(release, body);
    return this.write(identity, "goal.release", key, { target, data }, (tx, owner) => this.goals.release(tx, owner, target, data));
  }
}
