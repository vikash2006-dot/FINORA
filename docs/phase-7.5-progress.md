# FINORA Phase 7.5 progress

| Task | Status | Evidence and next action |
|---|---|---|
| 1. Repository and preparation | VERIFYING | GitHub main and the clean starting checkout matched at `a59c3dbc`. Created `deploy/phase-7-preview` locally. A pattern scan of six reachable commits found zero matching credential paths. The Compose configuration passed `config --quiet` with placeholders. Commit and push permission and cloud runtime verification remain open. |
| 2. Supabase Cloud | WAITING_FOR_PERMISSION | Requires an approved dedicated project and authorized access. Disable public sign-up, configure preview redirects and invite synthetic testers after the HTTPS hostname is assigned. |
| 3. Backend | WAITING_FOR_PERMISSION | Compose keeps the NestJS API private and enables production configuration. Requires the approved host and restricted TLS database credentials. |
| 4. AI service | WAITING_FOR_PERMISSION | FastAPI and signed callbacks are on the internal application network. Provider defaults remain disabled. Verify from within the cloud stack. |
| 5. Document worker | WAITING_FOR_PERMISSION | Retains the isolated worker and shared socket with a read-only API mount. Verify runtime isolation and synthetic CSV, PDF and OCR on the approved host. |
| 6. Frontend | WAITING_FOR_PERMISSION | Standalone Next.js is behind a separate HTTPS authentication gateway. Requires a hostname, TLS and synthetic tester access. |
| 7. Integration | NOT_STARTED | Requires deployed services and cloud Auth configuration. |
| 8. End-to-end verification | NOT_STARTED | Requires an authorized synthetic account on the cloud stack. |
| 9. Security and operations | IN_PROGRESS | Reviewed deployment topology and ran a limited Git history credential pattern scan. Runtime access controls, backups and dependency review remain open. |
| 10. Deployment report | IN_PROGRESS | Recorded the blocked checkpoint and architecture in the deployment report. |

Changes are confined to the deployment branch. No cloud resources were created and no local financial data was copied.

## Free-only hosting decision

The user authorized a new Supabase Free project and limited the preview to free infrastructure. Oracle Cloud Ampere A1 Flex is the candidate Docker host. Oracle lists 1,500 OCPU-hours and 9,000 GB-hours per month for Always Free, equivalent to 2 OCPUs and 12 GB of RAM. Capacity in the home region and runtime isolation remain unverified. Provider sign-in is required before creating any resources. Use an Always Free shape and Free Supabase organization, and stop if the console offers only paid or trial-credit resources.

- [Oracle Always Free compute limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Oracle Cloud sign-in](https://cloud.oracle.com/)
- [Supabase Dashboard](https://supabase.com/dashboard)

## Restricted Vercel and Render preview

The approved target is Vercel for Next.js, one free Render Docker web service for NestJS, and a new Supabase Free project for the database and Auth. Ingestion and provider AI are disabled. The previous single-VM configuration is outside the selected deployment path.

- Vercel project settings use Next.js, root directory `apps/web`, Node 24 and source files outside the project root. Build with the package's existing webpack command and keep the pnpm workspace lockfile. Set `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL` with the Render HTTPS address and `/api/v1`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The application also requires server-only `FINORA_PREVIEW_USER` and `FINORA_PREVIEW_PASSWORD` (at least 24 characters) on Vercel. Verify anonymous access fails before distributing the URL.
- The Render Blueprint specifies one free API service, manual deployments and a database readiness check. The restricted entry point removes ingestion and signed internal tool routes and blocks provider dispatch. Use the Render dashboard for server-only values. The database URL must belong to the restricted runtime role.
- Create a separate Supabase project in a Free organization. Keep registrations disabled and use invited synthetic testers. After the Vercel hostname is known, configure the site and exact email confirmation and recovery redirects. Apply migrations separately with migration credentials and TLS before the API starts.

Cloud provisioning requires dashboard sign-in and authorization to commit and push the deployment branch. No paid resources or cloud projects have been activated.
