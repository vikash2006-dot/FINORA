import "reflect-metadata";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { FastJsonLogger } from "./common/logger";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import express from "express";
import helmet from "helmet";
import { AuthGuard, AuthProvider } from "./auth/auth";
import {
  CompanionInternalController,
  CompanionRuns,
} from "./finance/companion-runs";
import { CompanionTools } from "./finance/companion-tools";
import { CompanionHistory } from "./finance/companion-history";
import { CompanionController } from "./finance/companion";
import { FinanceController } from "./finance/controller";
import { FinanceService } from "./finance/service";
import { FinanceAnalytics } from "./finance/analytics";
import { BudgetService } from "./finance/budgets";
import { GoalService } from "./finance/goals";
import {
  BudgetController,
  GoalController,
} from "./finance/planning-controller";
import { CompanionProposalController } from "./finance/companion-proposals";
import { ImportController } from "./imports/controller";
import { IntelligenceStore } from "./intelligence/common";
import { PulseService } from "./intelligence/pulse";
import { RecurringService } from "./intelligence/recurring";
import { InsightService } from "./intelligence/insights";
import { IntelligenceCompanionTools } from "./intelligence/companion-intel";
import { IntelligenceScheduler, ReportService } from "./intelligence/reports";
import {
  InsightController,
  IntelligencePreferencesController,
  PulseController,
  RecurringController,
  ReportController,
} from "./intelligence/controller";
import { Imports } from "./imports/service";
import { Database } from "./database/database";
import { AccountService } from "./users/account.service";
import { DeletionReconciler } from "./privacy/reconcile";
import { DeletionThrottle } from "./privacy/deletion-throttle";
import {
  UsersController,
  ProfileController,
  PreferencesController,
  OnboardingController,
  PrivacyController,
} from "./controllers";
import { HealthController } from "./health/health";
import { loadEnv } from "./config/env";
import { correlation, HttpErrors } from "./common/http";

const restrictedPreview = process.env.FINORA_RESTRICTED_PREVIEW === "1";

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
  controllers: [
    HealthController,
    FinanceController,
    BudgetController,
    GoalController,
    PulseController,
    RecurringController,
    InsightController,
    ReportController,
    IntelligencePreferencesController,
    CompanionController,
    CompanionProposalController,
    ...(restrictedPreview
      ? []
      : [ImportController, CompanionInternalController]),
    UsersController,
    ProfileController,
    PreferencesController,
    OnboardingController,
    PrivacyController,
  ],
  providers: [
    Database,
    FinanceService,
    ...(restrictedPreview ? [] : [Imports]),
    FinanceAnalytics,
    BudgetService,
    GoalService,
    IntelligenceStore,
    PulseService,
    RecurringService,
    InsightService,
    ReportService,
    IntelligenceScheduler,
    IntelligenceCompanionTools,
    CompanionHistory,
    CompanionTools,
    CompanionRuns,
    AuthProvider,
    AuthGuard,
    AccountService,
    DeletionReconciler,
    DeletionThrottle,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
class Application {}

async function bootstrap() {
  const env = loadEnv();
  const app = await NestFactory.create(Application, {
    bodyParser: false,
    logger: new FastJsonLogger(),
  });
  app.use(correlation);
  app.use(
    helmet({
      strictTransportSecurity:
        env.NODE_ENV === "production" ? { maxAge: 31536000 } : false,
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    }),
  );
  const statementUpload = express.json({ limit: "3mb" });
  app.use(
    (
      request: express.Request,
      response: express.Response,
      next: express.NextFunction,
    ) =>
      request.method === "POST" && /^\/api\/v1\/imports\/?$/.test(request.path)
        ? statementUpload(request, response, next)
        : next(),
  );

  app.use(
    express.json({
      limit: "24kb",
      verify(request, _response, buffer) {
        if (request.url === "/api/v1/internal/companion/tool")
          (request as express.Request & { rawBody?: Buffer }).rawBody = buffer;
      },
    }),
  );
  app.enableCors({
    origin: env.origins,
    methods: ["GET", "PATCH", "PUT", "POST", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    exposedHeaders: ["X-Request-ID"],
  });
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new HttpErrors());
  app.enableShutdownHooks();
  if (env.NODE_ENV !== "production") {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("FINORA API")
        .setVersion("1")
        .addBearerAuth()
        .build(),
    );
    // Serve the JSON specification without allowing inline Swagger UI assets.
    app
      .getHttpAdapter()
      .get(
        "/api/v1/openapi.json",
        (_request: unknown, response: express.Response) =>
          response.json(document),
      );
  }
  await app.listen(env.API_PORT, process.env.BIND_HOST ?? "127.0.0.1");
}
void bootstrap().catch(() => {
  console.error(JSON.stringify({ event: "api_startup_failed" }));
  process.exitCode = 1;
});
