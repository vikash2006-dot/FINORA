# FINORA

**Your Money. Your Future. Your AI.**

FINORA is a personal finance workspace for adults in India. Phase 1 establishes the account, profile, consent and application foundations for future spending, budgeting, goals and intelligence tools.

## Run locally

Use Node 24 LTS, pnpm 11.25.0, Python 3.13 and a running Docker runtime. The [development guide](docs/development.md) includes an Apple Silicon setup.

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm setup
pnpm dev
```

Open [FINORA](http://localhost:3000) and [local test mail](http://localhost:54324). Setup creates ignored environment files from the local Supabase project and migrates PostgreSQL. The CLI manages the shared local PostgreSQL instance. FINORA application tables live in the private `finora` schema. No paid service or AI key is required.

```sh
pnpm health
pnpm db:migrate
pnpm lint
pnpm typecheck
pnpm build
pnpm --filter @finora/web exec playwright install chromium
pnpm test
pnpm format
```

Stop the foreground application with Ctrl+C, then run `pnpm stop` to stop local Supabase while retaining local database volumes.

## Repository

| Location                                  | Purpose                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `apps/web`                                | Next.js App Router, React, Tailwind, shadcn-style components, React Hook Form, Lucide, Motion and Recharts |
| `apps/api`                                | Modular NestJS REST API, Supabase identity verification, Zod and Prisma                                    |
| `services/ai`                             | FastAPI service with typed provider, agent and tool interfaces                                             |
| `packages/shared-types`                   | Shared web and API contract types                                                                          |
| `supabase`                                | Local Auth and email templates                                                                             |
| `infrastructure` and `docker-compose.yml` | Container definitions and developing deployment boundary                                                   |
| `.github/workflows`                       | Build, test, dependency and secret checks                                                                  |
| `docs` and `scripts`                      | Architecture, local operation and tooling                                                                  |

The live workspace provides verified accounts, seven-step onboarding, profile and theme settings, per-feature consent, export and deletion. The sample dashboard uses fictional data rendered independently of personal records. Accounts, transactions, liabilities and analytics use the financial engine. Budgets, goals, investment intelligence, AI Companion, Simulator, Health Score, Insights and Learn remain planned.

## Engineering guides

- [Architecture](docs/architecture.md)
- [Database and migrations](docs/database.md)
- [REST API](docs/api.md)
- [Security](docs/security.md)
- [Privacy and deletion](docs/privacy.md)
- [Development and testing](docs/development.md)
- [Phase 1 implementation report](docs/phase-1-report.md)

Phase 2 is the Core Financial Engine, including user-owned accounts, categorised transactions and derived balances. Phase 1 legal pages and branding are provisional. Production requires deployment hardening, operational retention and recovery procedures, and professional legal review.

## Phase 2 financial engine

The dashboard, Accounts, Transactions, Liabilities and Analytics views use the INR ledger. Apply the additive migration with `pnpm db:migrate`. The [finance guide](docs/financial-engine.md), [testing guide](docs/financial-testing.md) and [Phase 2 report](docs/phase-2-report.md) document behavior and verification.

## Phase 3 workspace

The protected workspace groups financial and future tools, adds temporary financial privacy mode, and provides interactive charts with exact data tables. See the [design system](docs/design-system.md), [frontend architecture](docs/frontend-architecture.md) and [Phase 3 report](docs/phase-3-report.md).

## Statement imports

The [statement import guide](docs/financial-ingestion.md) describes CSV and PDF review, reconciliation and posting. With the development stack running, `pnpm imports:verify` exercises the synthetic import against the local API and `pnpm imports:benchmark` measures extraction.
