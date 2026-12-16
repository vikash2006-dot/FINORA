# Local development

On Apple Silicon, use Docker Desktop or a dedicated Colima profile. With Homebrew, one option is:

```sh
brew install colima docker docker-compose node@24 python@3.13
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
colima start --profile finora --vm-type vz --cpu 4 --memory 5 --disk 35
export DOCKER_CONTEXT=colima-finora
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm setup
pnpm dev
```

Setup starts official Supabase containers, generates `.env` and `apps/web/.env.local`, installs locked Python dependencies and migrates the private application schema. Keep those environment files outside version control. When using custom local infrastructure, copy `.env.example` to `.env` and provide migration/runtime PostgreSQL URLs, Supabase URL, publishable key, JWT issuer and audience, backend-only service-role key, and allowed web origin. Put only the four `NEXT_PUBLIC_*` web variables in `apps/web/.env.local`. Set the Supabase email templates under `supabase/templates` and use the same web URL in Auth and Next.js.

Default ports are web 3000, API 4000, AI 8000, Supabase gateway 54321, PostgreSQL 54322 and Mailpit 54324. Visit Mailpit to verify email or reset passwords in local development. Use `pnpm health` after startup. For a port conflict, stop the conflicting process or update the port and all corresponding URL and Auth redirect configuration together.

Run `pnpm --filter @finora/api test` and `pnpm test:ai` for service tests. Run `pnpm --filter @finora/web exec playwright install chromium` once, then `pnpm test:e2e` for the isolated public suite. For account integration, use a fresh local Supabase project with synthetic accounts. Start `pnpm dev`, then run:

```sh
set -a
source .env
set +a
FINORA_TEST_WEB_URL=http://localhost:3000 FINORA_TEST_AUTH_KEY="$SUPABASE_PUBLISHABLE_KEY" pnpm test:e2e
```

Use `pnpm build`, `pnpm lint`, `pnpm typecheck` and `pnpm audit` for verification. A browser installation can be selected for Playwright through `PLAYWRIGHT_CHROME_PATH`. Use Ctrl+C to stop the development processes and `pnpm stop` to stop Supabase without resetting its data. Run `colima stop --profile finora` to stop the dedicated VM when finished.

The optional Compose configuration runs the FINORA application containers on the local Supabase Docker network. Run setup and migrations on the host first. Stop the host application services, then use `docker-compose up --build`. Setup writes the restricted container database URL. For an existing local environment, set `FINORA_COMPOSE_DATABASE_URL` to a copy of `DATABASE_URL` with host and port `supabase_db_finora:5432`.

To seed an isolated synthetic profile, provide a local-only password via the `FINORA_SEED_PASSWORD` environment variable and run `FINORA_SEED_EMAIL=finora-seed@example.com pnpm db:seed`. The seed command only connects to loopback development services.

Apply the additive finance migration with `pnpm db:migrate`. Existing accounts, onboarding and privacy preferences remain available after the migration. Run `pnpm finance:perf` for the rollback-only synthetic benchmark. See [financial verification](financial-testing.md).

Run `pnpm finance:reconcile` to count incomplete or unbalanced journals without changing records. Set `FINORA_SEED_EMAIL=finora-seed-phase2@example.com` and supply `FINORA_SEED_PASSWORD` in your environment before running `pnpm finance:seed`. Finance fixtures are opt-in and isolated to the marked local synthetic Auth account.

## Statement import production verification

`pnpm build` uses Next.js webpack for the web and the normal NestJS build for the API. This configuration also runs in the Compose web service. Turbopack reported a worker socket bind error with `Operation not permitted` in this environment. Next.js itself was retained at the existing version.

Start Supabase with `pnpm deps:up`, update the local schema with `pnpm db:migrate`, and run `docker compose up --build` to start the Compose stack instead of `pnpm dev`. To exercise the ingestion paths and large-batch recovery run `FINORA_VERIFY_RELIABILITY=1 pnpm imports:verify`. After `pnpm build`, run `pnpm imports:verify-recovery` for the local failure-injection lifecycle check. See the [worker guide](worker-isolation.md) for the Compose worker restrictions and deployment configuration.
