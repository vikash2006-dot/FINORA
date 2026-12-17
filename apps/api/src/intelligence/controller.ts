import { Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiTags } from "@nestjs/swagger";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "../auth/auth";
import { JsonBody } from "../common/openapi";
import { parse } from "../common/validation";
import { id, keySchema } from "../finance/domain";
import { FinanceService, type Tx } from "../finance/service";
import { AccountService } from "../users/account.service";
import { IntelligenceStore, preferencesInput } from "./common";
import { insightBulk, insightQuery, insightUpdate, InsightService } from "./insights";
import { pulseCompare, pulseSimulation, PulseService } from "./pulse";
import { recurringCreate, recurringSimulation, recurringUpdate, RecurringService } from "./recurring";
import { reportCreate, reportSchedule, ReportService } from "./reports";

const empty = z.strictObject({});
const forceBody = z.strictObject({ force: z.boolean().optional() });
const exportQuery = z.strictObject({ privacy: z.enum(["true", "false"]).optional() });

abstract class OwnerController {
  constructor(protected readonly accounts: AccountService) {}
  protected run<T>(identity: Identity, work: (tx: Tx, owner: string) => Promise<T>) {
    return this.accounts.withAccount(identity, work);
  }
}

@ApiTags("FINORA Pulse")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("pulse")
export class PulseController extends OwnerController {
  constructor(accounts: AccountService, private readonly pulse: PulseService) {
    super(accounts);
  }

  @Get("methodology")
  methodology() {
    return this.pulse.methodology();
  }

  @Get()
  current(@CurrentIdentity() identity: Identity) {
    return this.run(identity, (tx, owner) => this.pulse.current(tx, owner));
  }

  @Post("assessments")
  @HttpCode(200)
  @JsonBody(empty)
  generate(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    parse(empty, body ?? {});
    return this.run(identity, (tx, owner) => this.pulse.generate(tx, owner));
  }

  @Get("assessments")
  history(@CurrentIdentity() identity: Identity) {
    return this.run(identity, (tx, owner) => this.pulse.history(tx, owner));
  }

  @Get("assessments/:assessmentId")
  detail(@CurrentIdentity() identity: Identity, @Param("assessmentId") assessmentId: string) {
    const target = parse(id, assessmentId);
    return this.run(identity, (tx, owner) => this.pulse.detail(tx, owner, target));
  }

  @Delete("assessments/:assessmentId")
  remove(@CurrentIdentity() identity: Identity, @Param("assessmentId") assessmentId: string) {
    const target = parse(id, assessmentId);
    return this.run(identity, (tx, owner) => this.pulse.remove(tx, owner, target));
  }

  @Delete("assessments")
  removeAll(@CurrentIdentity() identity: Identity) {
    return this.run(identity, (tx, owner) => this.pulse.remove(tx, owner));
  }

  @Post("compare")
  @HttpCode(200)
  @JsonBody(pulseCompare)
  compare(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(pulseCompare, body);
    return this.run(identity, (tx, owner) => this.pulse.compare(tx, owner, data.from, data.to));
  }

  @Post("simulate")
  @HttpCode(200)
  @JsonBody(pulseSimulation)
  simulate(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(pulseSimulation, body);
    return this.run(identity, (tx, owner) => this.pulse.simulate(tx, owner, data));
  }
}

@ApiTags("Recurring payments")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("recurring")
export class RecurringController extends OwnerController {
  constructor(
    accounts: AccountService,
    private readonly finance: FinanceService,
    private readonly recurring: RecurringService,
  ) {
    super(accounts);
  }

  @Get()
  list(@CurrentIdentity() identity: Identity) {
    return this.run(identity, (tx, owner) => this.recurring.list(tx, owner));
  }

  @Post("detect")
  @HttpCode(200)
  @JsonBody(forceBody)
  detect(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const { force } = parse(forceBody, body ?? {});
    return this.run(identity, (tx, owner) => this.recurring.detect(tx, owner, force));
  }

  @Post("simulate")
  @HttpCode(200)
  @JsonBody(recurringSimulation)
  simulate(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(recurringSimulation, body);
    return this.run(identity, (tx, owner) => this.recurring.simulate(tx, owner, data));
  }

  @Post()
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @JsonBody(recurringCreate)
  create(@CurrentIdentity() identity: Identity, @Headers("idempotency-key") key: string, @Body() body: unknown) {
    const token = parse(keySchema, key);
    const data = parse(recurringCreate, body);
    return this.run(identity, (tx, owner) =>
      this.finance.operation(tx, owner, "recurring.create", token, data, async () => (await this.recurring.create(tx, owner, data)) as unknown as Prisma.InputJsonObject),
    );
  }

  @Get(":recurringId")
  detail(@CurrentIdentity() identity: Identity, @Param("recurringId") recurringId: string) {
    const target = parse(id, recurringId);
    return this.run(identity, (tx, owner) => this.recurring.detailOf(tx, owner, target));
  }

  @Patch(":recurringId")
  @JsonBody(recurringUpdate)
  update(@CurrentIdentity() identity: Identity, @Param("recurringId") recurringId: string, @Body() body: unknown) {
    const target = parse(id, recurringId);
    const data = parse(recurringUpdate, body);
    return this.run(identity, (tx, owner) => this.recurring.update(tx, owner, target, data));
  }
}

@ApiTags("Insights")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("insights")
export class InsightController extends OwnerController {
  constructor(accounts: AccountService, private readonly insights: InsightService) {
    super(accounts);
  }

  @Get()
  list(@CurrentIdentity() identity: Identity, @Query() query: unknown) {
    const data = parse(insightQuery, query);
    return this.run(identity, (tx, owner) => this.insights.list(tx, owner, data));
  }

  @Post("generate")
  @HttpCode(200)
  @JsonBody(forceBody)
  generate(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const { force } = parse(forceBody, body ?? {});
    return this.run(identity, (tx, owner) => this.insights.generate(tx, owner, force));
  }

  @Post("bulk")
  @HttpCode(200)
  @JsonBody(insightBulk)
  bulk(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(insightBulk, body);
    return this.run(identity, (tx, owner) => this.insights.bulk(tx, owner, data));
  }

  @Patch(":insightId")
  @JsonBody(insightUpdate)
  update(@CurrentIdentity() identity: Identity, @Param("insightId") insightId: string, @Body() body: unknown) {
    const target = parse(id, insightId);
    const data = parse(insightUpdate, body);
    return this.run(identity, (tx, owner) => this.insights.update(tx, owner, target, data));
  }
}

@ApiTags("Financial reports")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("reports")
export class ReportController extends OwnerController {
  constructor(accounts: AccountService, private readonly reports: ReportService) {
    super(accounts);
  }

  @Get()
  list(@CurrentIdentity() identity: Identity) {
    return this.run(identity, (tx, owner) => this.reports.list(tx, owner));
  }

  @Post()
  @HttpCode(200)
  @JsonBody(reportCreate)
  create(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(reportCreate, body);
    return this.run(identity, (tx, owner) => this.reports.generate(tx, owner, data));
  }

  @Put("schedule")
  @JsonBody(reportSchedule)
  schedule(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(reportSchedule, body);
    return this.run(identity, (tx, owner) => this.reports.schedule(tx, owner, data));
  }

  @Get(":reportId")
  detail(@CurrentIdentity() identity: Identity, @Param("reportId") reportId: string) {
    const target = parse(id, reportId);
    return this.run(identity, (tx, owner) => this.reports.detail(tx, owner, target));
  }

  @Get(":reportId/export")
  exportReport(@CurrentIdentity() identity: Identity, @Param("reportId") reportId: string, @Query() query: unknown) {
    const target = parse(id, reportId);
    const { privacy } = parse(exportQuery, query);
    return this.run(identity, (tx, owner) => this.reports.exportReport(tx, owner, target, privacy === "true"));
  }

  @Delete(":reportId")
  remove(@CurrentIdentity() identity: Identity, @Param("reportId") reportId: string) {
    const target = parse(id, reportId);
    return this.run(identity, (tx, owner) => this.reports.remove(tx, owner, target));
  }
}

@ApiTags("Intelligence settings")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("intelligence/preferences")
export class IntelligencePreferencesController extends OwnerController {
  constructor(accounts: AccountService, private readonly store: IntelligenceStore) {
    super(accounts);
  }

  @Get()
  get(@CurrentIdentity() identity: Identity) {
    return this.run(identity, async (tx, owner) => this.store.preferenceView(await this.store.preferences(tx, owner)));
  }

  @Patch()
  @JsonBody(preferencesInput)
  update(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(preferencesInput, body);
    return this.run(identity, async (tx, owner) => {
      const current = await this.store.preferences(tx, owner);
      if (current.revision !== data.expectedRevision) throw new ConflictException("Settings changed since you opened them. Reload and try again.");
      const { expectedRevision, confirmNoDebt, ...rest } = data;
      void expectedRevision;
      const next = await tx.intelligencePreference.update({
        where: { userId: owner },
        data: {
          ...rest,
          ...(confirmNoDebt !== undefined ? { noDebtConfirmedAt: confirmNoDebt ? new Date() : null } : {}),
          revision: { increment: 1 },
        },
      });
      // Turning history off removes saved Pulse snapshots.
      if (data.pulseHistory === false) await tx.wellnessAssessment.deleteMany({ where: { userId: owner } });
      if (data.reportHistory === false) await tx.financialReport.deleteMany({ where: { userId: owner, source: "manual" } });
      return this.store.preferenceView(next);
    });
  }
}
