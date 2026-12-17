import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { AuthProvider, Identity } from "../auth/auth";
import { consentTypes } from "../common/validation";
import { Database } from "../database/database";

const profileFields = {
  fullName: true,
  ageRange: true,
  occupation: true,
  preferredCurrency: true,
  timezone: true,
  financialExperience: true,
  onboardingCompletedAt: true,
} as const;
const financeFields = {
  estimatedMonthlyIncome: true,
  estimatedMonthlyExpenses: true,
  estimatedSavings: true,
  estimatedOutstandingDebt: true,
  currency: true,
  source: true,
} as const;
type ConsentType = (typeof consentTypes)[number];
/** One-way marker of a deleted identity (the subject itself is not kept). */
export const subjectHash = (subject: string) =>
  createHash("sha256").update("finora-deleted-subject:" + subject).digest("hex");

@Injectable()
export class AccountService {
  constructor(
    private readonly db: Database,
    private readonly auth: AuthProvider,
  ) {}

  async provision(identity: Identity) {
    const existing = await this.db.user.findUnique({
      where: { authProviderId: identity.subject },
    });
    if (existing) return existing;
    // A request authenticated just before deletion must not re-create the
    // account after its records were removed.
    const deleted = await this.db.accountDeletionRequest.findUnique({
      where: { subjectHash: subjectHash(identity.subject) },
      select: { id: true },
    });
    if (deleted) throw new ForbiddenException();
    try {
      return await this.db.user.create({
        data: {
          authProviderId: identity.subject,
          email: identity.email,
          profile: { create: { fullName: identity.name } },
          preferences: { create: {} },
          progress: { create: {} },
          auditLogs: {
            create: { action: "provisioned", resourceType: "account" },
          },
        },
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002"
      )
        throw error;
      const concurrent = await this.db.user.findUnique({
        where: { authProviderId: identity.subject },
      });
      if (!concurrent) throw new ConflictException();
      return concurrent;
    }
  }

  async withAccount<T>(
    identity: Identity,
    work: (tx: Prisma.TransactionClient, userId: string) => Promise<T>,
  ) {
    const user = await this.provision(identity);
    return this.withOwner(user.id, work);
  }

  async withExistingAccount<T>(
    identity: Identity,
    work: (tx: Prisma.TransactionClient, userId: string) => Promise<T>,
  ) {
    const user = await this.db.user.findUnique({
      where: { authProviderId: identity.subject },
      select: { id: true },
    });
    if (!user) throw new ForbiddenException();
    return this.withOwner(user.id, work);
  }

  withOwner<T>(
    owner: string,
    work: (tx: Prisma.TransactionClient, userId: string) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      const [record] = await tx.$queryRaw<
        { status: string }[]
      >`SELECT status FROM users WHERE id = ${owner}::uuid FOR UPDATE`;
      if (record?.status !== "active") throw new ConflictException();
      // The interactive transaction expires after Prisma's 5 s default; stop
      // any statement before then so PostgreSQL does not keep running work
      // whose transaction has already been abandoned.
      await tx.$executeRaw`SET LOCAL statement_timeout = 4500`;
      return work(tx, owner);
    });
  }

  async consentSnapshot(tx: Prisma.TransactionClient, userId: string) {
    const records = await tx.consent.findMany({
      where: { userId },
      distinct: ["type"],
      orderBy: { sequence: "desc" },
    });
    return Object.fromEntries(
      consentTypes.map((type) => [
        type,
        records.find((record) => record.type === type)?.granted ?? false,
      ]),
    );
  }

  async setConsents(
    tx: Prisma.TransactionClient,
    userId: string,
    changes: Partial<Record<ConsentType, boolean>>,
  ) {
    const current = await this.consentSnapshot(tx, userId);
    for (const type of consentTypes) {
      const granted = changes[type];
      if (granted === undefined || current[type] === granted) continue;
      await tx.consent.create({
        data: {
          userId,
          type,
          granted,
          ...(type.startsWith("companion_") ? { version: "phase5-v1" } : {}),
        },
      });
      if (type === "companion_history" && !granted)
        await tx.companionConversation.deleteMany({ where: { userId } });
      await tx.auditLog.create({
        data: {
          userId,
          action: granted ? "consent_granted" : "consent_revoked",
          resourceType: "consent",
          safeMetadata: { type },
        },
      });
    }
    return this.consentSnapshot(tx, userId);
  }

  async state(tx: Prisma.TransactionClient, userId: string) {
    const result = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        profile: { select: profileFields },
        financial: { select: financeFields },
        objectives: {
          select: { objectiveType: true },
          orderBy: { objectiveType: "asc" },
        },
        progress: { select: { currentStep: true, completedAt: true } },
        preferences: { select: { theme: true, language: true } },
      },
    });
    return {
      profile: result.profile,
      financial: result.financial,
      objectives: result.objectives.map((row) => row.objectiveType),
      preferences: result.preferences,
      consents: await this.consentSnapshot(tx, userId),
      currentStep: result.progress?.currentStep ?? 1,
      completed: Boolean(result.progress?.completedAt),
    };
  }

  async setStep(
    tx: Prisma.TransactionClient,
    userId: string,
    currentStep: number,
  ) {
    const progress = await tx.onboardingProgress.findUniqueOrThrow({
      where: { userId },
    });
    if (progress.completedAt) return;
    const completedSteps =
      currentStep === progress.currentStep + 1
        ? [...new Set([...progress.completedSteps, progress.currentStep])]
        : progress.completedSteps;
    await tx.onboardingProgress.update({
      where: { userId },
      data: { currentStep, completedSteps },
    });
  }

  async complete(tx: Prisma.TransactionClient, userId: string) {
    const profile = await tx.userProfile.findUniqueOrThrow({
      where: { userId },
    });
    if (profile.onboardingCompletedAt) return;
    if (
      profile.fullName.length < 2 ||
      !profile.ageRange ||
      !profile.occupation ||
      !profile.financialExperience
    )
      throw new ConflictException();
    const completedAt = new Date();
    await tx.userProfile.update({
      where: { userId },
      data: { onboardingCompletedAt: completedAt },
    });
    await tx.onboardingProgress.update({
      where: { userId },
      data: {
        completedAt,
        currentStep: 7,
        completedSteps: [1, 2, 3, 4, 5, 6, 7],
      },
    });
  }

  async deleteAccount(identity: Identity) {
    if (!identity.recentPassword) throw new ForbiddenException();
    if (!this.auth.admin) throw new ServiceUnavailableException();
    const user = await this.provision(identity);
    const request = await this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id },
        data: { status: "deleting" },
      });
      if (!updated.count) return null;
      return tx.accountDeletionRequest.upsert({
        where: { userId: user.id },
        create: { userId: user.id, subjectHash: subjectHash(identity.subject) },
        update: { subjectHash: subjectHash(identity.subject) },
      });
    });
    if (request)
      await this.finishDeletion(request.id, user.id, identity.subject);
    return { status: "deleted" };
  }

  async finishDeletion(requestId: string, userId: string, subject: string) {
    const admin = this.auth.admin;
    if (!admin) throw new ServiceUnavailableException();
    // Delete the provider identity before local records, so it cannot sign in again.
    const { error } = await admin.deleteUser(subject);
    if (error && error.code !== "user_not_found") {
      await this.db.accountDeletionRequest.updateMany({
        where: { id: requestId, status: "pending" },
        data: { failureReasonCode: "AUTH_PROVIDER_UNAVAILABLE" },
      });
      throw new ServiceUnavailableException();
    }
    await this.db.$transaction(async (tx) => {
      await tx.accountDeletionRequest.update({
        where: { id: requestId },
        data: {
          status: "completed",
          completedAt: new Date(),
          failureReasonCode: null,
          userId: null,
        },
      });
      await tx.user.deleteMany({ where: { id: userId, status: "deleting" } });
    });
  }
}
