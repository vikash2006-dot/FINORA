# FINORA private preview deployment report

**DEPLOYMENT BLOCKED — ACTION REQUIRED**

## Architecture and cost

The candidate stack uses a single Docker-capable VM for Caddy, standalone Next.js, NestJS, private FastAPI and the isolated statement worker. Supabase Cloud supplies PostgreSQL and Auth. The gateway requires its own tester credentials before exposing any web route. FINORA authentication remains required for user and ledger data. Supabase public sign-up must be disabled independently before testing the preview.

Render Free web services cannot receive private traffic and sleep on idle. The current document worker requires a shared Unix socket, no network and container restrictions, making a single Docker host the candidate for full ingestion. Vercel Hobby offers protected preview URLs for eligible personal, non-commercial use. The proposed single-host setup also keeps web-to-API traffic private.

An existing approved VM has no incremental VM charge. A candidate Hetzner CX23 in Germany or Finland was listed at €5.49/month before IPv4 and VAT. Region, data location, DNS, taxes and total costs require approval. Supabase Free lists 500 MB of database storage, project pausing on inactivity and no automatic backups. No billing was authorized.

- [Render free-tier limitations](https://render.com/docs/free)
- [Vercel Hobby rules](https://vercel.com/docs/plans/hobby)
- [Vercel deployment protection](https://vercel.com/docs/deployment-protection)
- [Hetzner pricing notice](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/)
- [Supabase pricing](https://supabase.com/pricing)

## Build and configuration

GitHub main and the local branch base matched at `a59c3dbcad3440e5dee0241ccbd7ec3114f56d41`. The deployment branch is `deploy/phase-7-preview`. Local changes are uncommitted.

`docker compose --env-file <secure-env-file> -f docker-compose.preview.yml config --quiet` validates configuration. After explicit approval, build with the same options and `build`, then start with `up -d`. Apply Prisma migrations against the fresh private `finora` schema using separate migration credentials before application startup. Configure the HTTPS site and recovery redirects, disable public registration, and invite only synthetic testers.

Required names include `FINORA_PREVIEW_HOST`, `FINORA_PREVIEW_USER`, `FINORA_PREVIEW_PASSWORD_HASH`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `FINORA_IMPORT_STORAGE_KEY` and `FINORA_COMPANION_INTERNAL_KEY`. Only the publishable key and public URLs enter Next.js build arguments. Store the Caddy bcrypt hash with literal dollar signs in a securely stored Compose environment file. Keep that file outside the repository and Docker build context.

## Verification and rollback

Compose configuration validation passed with placeholders. No cloud URL, service IDs, cloud database, deployed screenshots, financial reference results or latency measurements are available at this checkpoint. Personal AI is default-denied and external providers are disabled.

Retain the last verified immutable image tags and configuration for web, API, AI and worker. Roll back by restoring those tags and recreating the affected services. Take a controlled encrypted schema backup before migrations. Database recovery must follow the migration compatibility and tested restore plan. Supabase Free needs independently managed exports. Review access controls, financial reconciliation, resource isolation and recovery using disposable cloud users before issuing a readiness decision.

## Selected architecture update

The user selected Vercel for the web application, Render Free for the API and a new Supabase Free project. The local `render.yaml` and API Dockerfile define the selected backend. The Vercel application requires an independent preview credential and FINORA session authentication for user data. Ingestion routes and provider AI remain disabled in the restricted deployment. The single-VM Compose configuration remains an alternative reference only.

Cloud deployment verification is pending. There are no service URLs, cloud financial results or approved recurring charges to report.
