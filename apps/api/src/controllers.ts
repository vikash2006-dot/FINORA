import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import { DeletionThrottle } from "./privacy/deletion-throttle";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "./auth/auth";
import {
  consent,
  consentPatch,
  financial,
  objectives,
  parse,
  preference,
  profile,
  step,
} from "./common/validation";
import { JsonBody } from "./common/openapi";
import { AccountService } from "./users/account.service";
import { publicResult } from "./finance/companion-evidence";

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("users/me")
export class UsersController {
  constructor(private readonly accounts: AccountService) {}
  @Get() me(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, async (tx, userId) => ({
      email: identity.email,
      profile: (await this.accounts.state(tx, userId)).profile,
    }));
  }
  @JsonBody(profile.pick({ fullName: true }))
  @Patch()
  update(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(profile.pick({ fullName: true }), body);
    return this.accounts.withAccount(identity, async (tx, userId) => {
      await tx.userProfile.update({ where: { userId }, data });
      return {
        email: identity.email,
        profile: (await this.accounts.state(tx, userId)).profile,
      };
    });
  }
}

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("profile")
export class ProfileController {
  constructor(private readonly accounts: AccountService) {}
  @Get() get(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(
      identity,
      async (tx, userId) => (await this.accounts.state(tx, userId)).profile,
    );
  }
  @JsonBody(profile)
  @Patch()
  update(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(profile, body);
    return this.accounts.withAccount(identity, async (tx, userId) => {
      await tx.userProfile.update({ where: { userId }, data });
      return (await this.accounts.state(tx, userId)).profile;
    });
  }
}

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("preferences")
export class PreferencesController {
  constructor(private readonly accounts: AccountService) {}
  @Get() get(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(
      identity,
      async (tx, userId) => (await this.accounts.state(tx, userId)).preferences,
    );
  }
  @JsonBody(preference)
  @Patch()
  update(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const data = parse(preference, body);
    return this.accounts.withAccount(identity, (tx, userId) =>
      tx.userPreference.update({
        where: { userId },
        data,
        select: { theme: true, language: true },
      }),
    );
  }
}

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("onboarding")
export class OnboardingController {
  constructor(private readonly accounts: AccountService) {}
  @Get() get(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, (tx, userId) =>
      this.accounts.state(tx, userId),
    );
  }
  @JsonBody(profile.extend(step.partial().shape))
  @Patch("profile")
  profile(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const { currentStep, ...data } = parse(
      profile.extend(step.partial().shape),
      body,
    );
    return this.accounts.withAccount(identity, async (tx, userId) => {
      await tx.userProfile.update({ where: { userId }, data });
      if (currentStep !== undefined)
        await this.accounts.setStep(tx, userId, currentStep);
      return this.accounts.state(tx, userId);
    });
  }
  @JsonBody(financial.extend(step.partial().shape))
  @Patch("financial-profile")
  financial(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    const { currentStep, ...data } = parse(
      financial.extend(step.partial().shape),
      body,
    );
    return this.accounts.withAccount(identity, async (tx, userId) => {
      const { preferredCurrency: currency } =
        await tx.userProfile.findUniqueOrThrow({ where: { userId } });
      await tx.financialProfile.upsert({
        where: { userId },
        update: { ...data, currency },
        create: { ...data, userId, currency },
      });
      if (currentStep !== undefined)
        await this.accounts.setStep(tx, userId, currentStep);
      return this.accounts.state(tx, userId);
    });
  }
  @Put("objectives") objectives(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
  ) {
    const data = parse(
      z.strictObject({
        objectives: z.array(z.enum(objectives)).max(objectives.length),
        ...step.partial().shape,
      }),
      body,
    );
    return this.accounts.withAccount(identity, async (tx, userId) => {
      await tx.financialObjective.deleteMany({
        where: { userId, objectiveType: { notIn: data.objectives } },
      });
      await tx.financialObjective.createMany({
        data: [...new Set(data.objectives)].map((objectiveType) => ({
          userId,
          objectiveType,
        })),
        skipDuplicates: true,
      });
      if (data.currentStep !== undefined)
        await this.accounts.setStep(tx, userId, data.currentStep);
      return this.accounts.state(tx, userId);
    });
  }
  @Patch("preferences") preferences(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
  ) {
    const { currentStep, consents } = parse(
      z.strictObject({
        ...step.partial().shape,
        consents: consentPatch.optional(),
      }),
      body,
    );
    return this.accounts.withAccount(identity, async (tx, userId) => {
      if (consents) await this.accounts.setConsents(tx, userId, consents);
      if (currentStep !== undefined)
        await this.accounts.setStep(tx, userId, currentStep);
      return this.accounts.state(tx, userId);
    });
  }
  @Post("complete") complete(
    @CurrentIdentity() identity: Identity,
    @Body() body: unknown,
  ) {
    parse(z.strictObject({}), body);
    return this.accounts.withAccount(identity, async (tx, userId) => {
      await this.accounts.complete(tx, userId);
      return this.accounts.state(tx, userId);
    });
  }
}

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("privacy")
export class PrivacyController {
  constructor(private readonly accounts: AccountService) {}
  @Get("consents") consents(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, (tx, userId) =>
      this.accounts.consentSnapshot(tx, userId),
    );
  }
  @Put("consents/:type") change(
    @CurrentIdentity() identity: Identity,
    @Param("type") type: string,
    @Body() body: unknown,
  ) {
    const key = parse(consent, type);
    const { granted } = parse(z.strictObject({ granted: z.boolean() }), body);
    return this.accounts.withAccount(identity, (tx, userId) =>
      this.accounts.setConsents(tx, userId, { [key]: granted }),
    );
  }
  @Get("export")
  @Header("Content-Disposition", 'attachment; filename="finora-data.json"')
  @Header("Cache-Control", "no-store")
  export(@CurrentIdentity() identity: Identity) {
    return this.accounts.withAccount(identity, async (tx, userId) => ({
      email: identity.email,
      ...(await this.accounts.state(tx, userId)),
      companionConversations: (
        await tx.companionConversation.findMany({
          where: { userId, expiresAt: { gt: new Date() } },
          omit: { userId: true },
          include: { turns: { omit: { userId: true, requestKey: true } } },
        })
      ).map((conversation) => ({
        ...conversation,
        turns: conversation.turns.map((turn) => ({
          ...turn,
          result: publicResult(turn.result),
        })),
      })),
      imports: await tx.statementImport.findMany({
        where: { userId },
        omit: { document: true, userId: true },
        include: { rows: { omit: { userId: true } } },
      }),
      finance: {
        currency: "INR",
        accounts: await tx.ledgerAccount.findMany({
          where: { userId },
          omit: { userId: true },
        }),
        categories: await tx.financeCategory.findMany({
          where: { userId },
          omit: { userId: true },
        }),
        rules: await tx.financeRule.findMany({
          where: { userId },
          omit: { userId: true },
        }),
        journals: await tx.financialJournal.findMany({
          where: { userId },
          omit: { userId: true },
          include: { entries: { omit: { userId: true } } },
          orderBy: [{ effectiveDate: "asc" }, { id: "asc" }],
        }),
      },
      planning: {
        budgets: await tx.budgetPlan.findMany({
          where: { userId },
          omit: { userId: true },
          include: {
            revisions: {
              omit: { userId: true },
              include: { limits: { omit: { userId: true } } },
              orderBy: { revision: "asc" },
            },
            alerts: { omit: { userId: true }, orderBy: { createdAt: "asc" } },
          },
          orderBy: { createdAt: "asc" },
        }),
        goals: await tx.goal.findMany({
          where: { userId },
          omit: { userId: true },
          include: {
            allocations: {
              omit: { userId: true },
              orderBy: { createdAt: "asc" },
            },
            milestones: { omit: { userId: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
      },
      intelligence: {
        preferences: await tx.intelligencePreference.findUnique({
          where: { userId },
          omit: { userId: true, scanState: true },
        }),
        pulseAssessments: await tx.wellnessAssessment.findMany({
          where: { userId },
          omit: { userId: true },
          include: { components: { omit: { userId: true } } },
          orderBy: { createdAt: "asc" },
        }),
        recurringPayments: await tx.recurringPayment.findMany({
          where: { userId },
          omit: { userId: true },
          include: {
            occurrences: { omit: { userId: true } },
            events: { omit: { userId: true }, orderBy: { createdAt: "asc" } },
          },
          orderBy: { createdAt: "asc" },
        }),
        insights: await tx.financialInsight.findMany({
          where: { userId, state: { not: "expired" }, expiresAt: { gt: new Date() } },
          omit: { userId: true },
          orderBy: { createdAt: "asc" },
        }),
        reports: await tx.financialReport.findMany({
          where: { userId, expiresAt: { gt: new Date() } },
          omit: { userId: true },
          orderBy: { createdAt: "asc" },
        }),
      },
      consentHistory: await tx.consent.findMany({
        where: { userId },
        orderBy: { sequence: "asc" },
        select: { type: true, granted: true, version: true, createdAt: true },
      }),
    }));
  }
  @Post("account-deletion")
  @UseGuards(DeletionThrottle)
  delete(@CurrentIdentity() identity: Identity, @Body() body: unknown) {
    parse(z.strictObject({ confirmation: z.literal("DELETE") }), body);
    if (!identity.recentPassword) throw new ForbiddenException();
    return this.accounts.deleteAccount(identity);
  }
  @Get("account-deletion/status") async status(
    @CurrentIdentity() identity: Identity,
  ) {
    const account = await this.accounts.provision(identity);
    return {
      status: account.status === "deleting" ? "pending" : "not_requested",
    };
  }
}
