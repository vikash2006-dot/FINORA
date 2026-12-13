# FINORA Phase 1 implementation report

FINORA runs locally with verified email accounts, password recovery, resumable onboarding, a protected dashboard and account settings. The application stack passed its production builds, and the browser suite verified the account lifecycle using synthetic accounts on local Supabase.

## Repository

```text
apps/
  web/                   Next.js, marketing, account UI and browser tests
  api/                   NestJS, Prisma schema, migration and Jest tests
services/
  ai/                    FastAPI, typed contracts and Pytest tests
packages/
  shared-types/          Shared account and onboarding types
  ui/                    Reserved cross-application UI boundary
  config/                Reserved shared configuration boundary
supabase/                Local Auth configuration and mail templates
infrastructure/          Docker build and deployment documentation
scripts/                 Setup, startup, health and migrations
docs/                    Engineering and operating guides
.github/workflows/       CI, audit and secret-scan definitions
```

## Implemented functionality

- Responsive landing page, original FINORA brand assets, preview with fictional data and provisional privacy and terms pages.
- Supabase registration, email confirmation, sign-in, sign-out, recovery, protected navigation and SSR cookies.
- Seven-step onboarding with saved cursor, validated adult profile, optional decimal estimates, multiple objectives, financial experience and optional permissions.
- Responsive dashboard, estimate labels and meaningful empty states, independent sample workspace, and route-level placeholders for the ten planned financial modules.
- Profile and estimate editing, objective changes, light, dark and system themes, optional permissions and consent history, JSON export, and password-confirmed deletion with retry.
- Private AI status service and typed interfaces for future integrations. The development provider runs on synthetic payloads behind a default-deny gate.

## Installed technology

| Area                        | Versions used in verification                                                        |
| --------------------------- | ------------------------------------------------------------------------------------ |
| Runtime                     | Node 24.24.0, pnpm 11.25.0, Python 3.13.18 and 3.14.7                                |
| Web                         | Next.js 16.5.1, React 19.3.1, Tailwind 4.3.5, TypeScript 5.9.3                       |
| UI                          | shadcn-compatible source components, Lucide 0.562.0, Recharts 3.11.3, Motion 12.43.0 |
| Forms                       | React Hook Form 7.93.0, Zod 4.6.7                                                    |
| Backend                     | NestJS 11.2.12, Nest Swagger 11.4.8, Prisma 6.19.3                                   |
| Authentication and database | Supabase CLI 2.122.1, Supabase JS 2.120.0, SSR 0.8.0, local PostgreSQL 17            |
| AI                          | FastAPI 0.168.0, Pydantic 2.14.4, Uvicorn 0.56.0                                     |
| Testing                     | Jest 30.5.2, Playwright 1.66.0, Pytest 9.2.0                                         |

## Database and API

The documented setup command ran successfully on this Mac. The initial migration applied to the private `finora` schema. It provides nine tables for accounts, profile, estimates, objectives, preferences, onboarding, consent history, audit metadata and deletion receipts. PostgreSQL uses UUID identifiers, unique ownership constraints, UTC-capable timestamps and exact decimal columns. A restricted role serves application traffic. Setup uses the same local PostgreSQL instance as Supabase Auth, with application tables in a separate schema. The development-only seed ran using an isolated synthetic account.

The [API reference](api.md) lists all 19 application methods and request examples. It covers health, current user, profile, onboarding, preferences, consent, export and account deletion. Local OpenAPI JSON returned 16 unique paths. AI serves `/health`, `/ready` and `/version`.

## Security and verification

Verified controls include provider-backed token validation, issuer and audience checks, expiry and subject checks, protected route redirects, user-scoped reads, rejection of client-supplied ownership, recent password authentication for deletion, and rejection of a deleted account's bearer token. PostgreSQL confirmed completed deletion receipts had no linked account. Application and web request logging are configured to exclude credentials, action arguments and verification links. See the [security guide](security.md) for deployment requirements and the [privacy guide](privacy.md) for data lifecycle.

| Check                                      | Passed | Failed | Skipped |
| ------------------------------------------ | -----: | -----: | ------: |
| NestJS and validation tests                |      5 |      0 |       0 |
| FastAPI and provider tests                 |      6 |      0 |       0 |
| Playwright with local Supabase and Mailpit |      5 |      0 |       0 |

Lint, strict type checking and production builds passed. The web, API, API readiness and AI readiness endpoints responded successfully. The separate Docker Compose smoke run built all three images, started the services and returned HTTP 200 for the web and both readiness endpoints. The browser suite covered registration validation, login validation, unauthenticated dashboard redirects, responsive navigation, real email confirmation and password reset, onboarding resumption, settings, privacy history, cross-user isolation, export and deletion. Desktop and mobile landing screenshots were inspected.

The updated JavaScript dependency scan found zero critical and zero high advisories. Five moderate advisories affect `glob` and `minimatch` through Jest's development dependency tree. The Python lockfile scan reported no known vulnerabilities.

## Startup and credentials

On this Mac, start or reuse the dedicated Colima profile, use the Node 24 binary, then start FINORA.

```sh
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
colima start --profile finora --vm-type vz --cpu 4 --memory 5 --disk 35
export DOCKER_CONTEXT=colima-finora
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm setup
pnpm db:migrate
pnpm dev
```

Local setup creates ignored environment files and generates the restricted database role. It uses the local Supabase publishable key, a backend-only admin key for account deletion, a JWT issuer and audience, and separate runtime and migration connection URLs. Local development requires no paid service or external AI credentials. For a separately provisioned environment, provide the values in [the environment example](../.env.example) and configure the email templates.

Open [FINORA](http://localhost:3000), verify a new account through [Mailpit](http://localhost:54324), and check services with `pnpm health`. The [development guide](development.md) contains the authenticated test command. Stop the foreground application with Ctrl+C and stop Supabase with `pnpm stop`. To stop the dedicated VM, run `colima stop --profile finora`.

## Decisions, limits and Phase 2

A single local PostgreSQL instance avoids duplicate database containers. Account-domain operations share one NestJS service to keep account-level mutations and deletion coordinated. Zod validates input, while Swagger exposes the local OpenAPI document. The dashboard sample uses application fixtures. The optional development seed uses a separate Auth identity. The AI service is a private foundation with a development-only provider and future agent/tool contracts.

The local foundation is ready for Phase 2 schema and application development. Hosted CI and deployment environments still need separate verification. The authenticated browser suite used the host startup path. Recovery from infrastructure failures during deletion still needs fault-injection coverage. Production also needs distributed rate limits, monitoring, encrypted backup and retention policies, deployed-provider session checks, and review of legal drafts and provisional branding. The current local configuration uses short-lived tokens and inherits Supabase's revocation semantics.
