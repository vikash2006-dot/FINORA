# FINORA Phase 5.3 progress

| Task                                                | Gate state |
| --------------------------------------------------- | ---------- |
| 1. Production build, packaging and Compose recovery | PASSED     |
| 2. Financial reasoning and signed tool intelligence | PASSED     |
| 3. Evidence, grounding and security                 | PASSED     |
| 4. Conversation management                          | PASSED     |
| 5. Lifecycle reliability and deletion               | PASSED     |
| 6. Companion workspace                              | PASSED     |
| 7. End-to-end evaluation                            | PASSED     |
| 8. Performance and final verification               | PASSED     |

## Task 1

| Requirement                         | State  | Source and actual verification                                                                                                                                                                                                                                                         |
| ----------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1 Build diagnosis                 | PASSED | The earlier Tailwind sample identified blocked reads from the Desktop parent repository. The initial Compose attempt hit Colima `ERR_PNPM_ENOSPC` with 468 MB free. Removing identified obsolete FINORA build artifacts left 8.5 GB free. No Supabase container or volume was removed. |
| 1.2 Tailwind source confinement     | PASSED | `apps/web/app/globals.css` uses explicit frontend and shared UI patterns. The supported Compose build ran outside the Desktop parent and compiled successfully with webpack.                                                                                                           |
| 1.3 Independent standalone artifact | PASSED | `apps/web/next.config.ts` uses monorepo tracing. `infrastructure/docker/node.Dockerfile` runs the standalone server from a clean image. The verification script asserted zero mounts and checked CSS, JS and the public CSV template.                                                  |
| 1.4 Fresh Compose services          | PASSED | `docker-compose --parallel 1 build` and fresh `up --no-build` passed. Web, API readiness, FastAPI and the networkless worker passed. The worker isolation assertions and scanned PDF workflow passed.                                                                                  |
| 1.5 Production browser workflows    | PASSED | `bash scripts/verify-production-local.sh` passed nine Playwright tests against the published local Compose ports, including authenticated Companion and Stop. Signed Phase 2, Phase 4 and 4.1 reference checks and independent balance reconciliation passed.                          |

Host checks passed with `pnpm lint`, `pnpm typecheck`, 18 Jest tests and 42 Pytest tests. The direct macOS production build inside the Desktop parent was not used for acceptance. The verified build path is the isolated Compose build.

Local reproduction after Supabase is healthy and the existing additive migrations are applied:

```sh
docker-compose --parallel 1 build
FINORA_COMPANION_PERSONAL=1 FINORA_COMPANION_INTERNAL_KEY="$(openssl rand -hex 32)" docker-compose up -d --no-build
bash scripts/verify-production-local.sh
FINORA_COMPANION_PERSONAL=0 FINORA_COMPANION_INTERNAL_KEY= docker-compose up -d --no-build --force-recreate api ai
```

## Task 2

| Requirement                                               | State  | Source and verification                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1–2.2 Signed contracts and bounded orchestration        | PASSED | Tool registry and output validation in `companion-tools.ts`; owner and parent-bound grants in `companion-runs.ts`. The signed harness and synthetic two- and three-tool requests passed during implementation.                                                                                                                                                            |
| 2.3–2.7 Local reasoning, plans and provider fallback      | PASSED | Cloud-disabled loopback Ollama selected savings from a synthetic question. The signed tool returned ₹32,000. Trusted date resolution corrected a conflicting model period. Live Gemini verification requires approved credentials.                                                                                                                                        |
| 2.8–2.12 Language, dates, entities, context and semantics | PASSED | 60 legacy routing, 22 date and two context assertions passed. The signed reference matched all 12 values and zero ledger imbalance. Exact account and merchant/category clarification passed. Recorded merchant alias suggestions passed against the signed synthetic ledger. The updated contextual comparison and category follow-up passed in the Compose browser run. |

Last completed step. Added owner-scoped alias suggestions that ask for confirmation before calculating any merchant total. Fixed the response-plan type narrowing for statement-quality reports.

The local Colima profile and existing Supabase services are healthy. The current checkout passed lint, type checking, the NestJS build, 43 Jest tests and 48 Pytest tests. Live cloud-disabled Ollama and an unavailable-model fallback both passed the signed synthetic references.

The rebuilt Compose stack passed all nine Playwright tests and returned to default-denied Companion access.

## Task 3

Started attaching trusted evidence records to signed reports. The records carry request and capability bindings, ledger source, exact decimal values, periods, filters and retrieval timestamps. Owner identifiers stay within the service boundary. Added controlled provider cases for all fifteen fabricated claim classes. Gate 3 also requires broader authorization, privacy, immutability and logging verification.

| Requirement                                   | State  | Source and verification                                                                                                                                                                                                                                                                              |
| --------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 Evidence records                          | PASSED | `companion-evidence.ts` binds decimal metrics and coverage counts to the request and tool capability. The signed fixtures checked retrieval timestamps, independent capability identifiers, period, source and absence of owner identifiers in replies.                                              |
| 3.2–3.3 Claim grounding and fabricated values | PASSED | Strict presentation plans rejected 15 fabricated claim classes in Pytest. The signed harness verified deterministic fallback for invented values and inspected the saved conversation.                                                                                                               |
| 3.4–3.6 Authorization and provider privacy    | PASSED | The controlled provider received only units and directions for an account with an instruction-like label. Unsafe questions were rejected before dispatch. Concurrent replay and replay after NestJS restart were rejected. FastAPI's in-memory replay cache is scoped to a single process.           |
| 3.7–3.8 Ledger immutability and rendering     | PASSED | Exported journals and entries matched before and after signed reads and conversation removal. Controlled logs excluded the fixture credentials, tokens, label and fabricated amount. The literal HTML-like label rendered as text in the rebuilt Compose browser run. All nine browser tests passed. |

## Task 4

| Requirement                                     | State  | Source and verification                                                                                                                                                                                                                                    |
| ----------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1–4.3 Conversations, editing and regeneration | PASSED | Added owner-scoped creation, rename, message pagination and distinct attempts. The signed fixture kept the original ₹81,825 result and regenerated ₹81,800 after a synthetic expense. The retry returned the same saved turn. The browser workflow passed. |
| 4.4 Temporary mode                              | PASSED | The page labels temporary access and keeps bounded local context. Existing signed reference checks confirm reads create no history without consent.                                                                                                        |
| 4.5 Retention                                   | PASSED | Expired conversations were absent from list, retrieval and export. Expiry rejected a tool-complete response before it could be saved. A fake clock verified 30-day lifetime, startup cleanup and retries.                                                  |
| 4.6 Authorized export                           | PASSED | Signed fixtures verified original and branched results in export, owner isolation, and exclusion of submission keys and original question wording.                                                                                                         |

The additive migration `20261216000100_companion_turn_attempts` was applied to the existing local database. The latest server checks passed 45 Jest tests and the signed conversation scenario. The rebuilt Compose runtime passed all nine browser tests, including the saved-conversation controls.

## Task 5

Added request-scoped cancellation across the browser, Next.js, NestJS and FastAPI. Companion operations use existing-account lookups so a pending response cannot reprovision a deleted account. Signed tool execution, model generation and validation now have durable states. Startup removes expired grants. Cancellation reports when completion already committed.

The controlled signed harness passed downstream disconnect, consent regrant, conversation and account deletion, expiry during generation, crash recovery and database checks for cancelled and deleted requests. The current lint and NestJS build passed, and Pytest passed 64 tests. The latest nine-browser Compose run covers Task 4. The rebuilt Task 5 Compose runtime passed all nine browser tests and the signed reference fixtures after unused image layers were removed to restore PostgreSQL write capacity. Volumes were retained.

## Task 6

| Requirement                      | State  | Source and verification                                                                                                                                                                                                                                                                                                                           |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 Controls                     | PASSED | `companion.tsx`: composer, new saved conversation, sidebar, temporary mode, rename, edit/branch, regenerate, delete, Stop, Retry, deterministic suggested follow-ups (`companion-cards.tsx`), evidence details, permissions link, response-mode line. Workflows A, D, E, H.                                                                       |
| 6.2 Financial cards              | PASSED | `companion-cards.tsx` + `lib/companion-card-kind.ts`: summary, net worth (effective date), accounts, breakdown (integer-paise shares, tied ranks, net-refund tag), merchants, comparison table (difference, %, pp), liabilities, utilization (missing-limit note), data quality. Values come only from evidence-bound metrics. Workflows A, B, J. |
| 6.3 Charts                       | PASSED | Existing `FinanceChart` (exact tooltips, data table, privacy mask, empty state). Workflow J checks the accessible table.                                                                                                                                                                                                                          |
| 6.4 Evidence                     | PASSED | Source, period, scope, calculation, retrieval time, availability, limitations, page links. Browser payloads drop request and capability IDs (`lib/companion-reply.ts`); saved reads and export drop them in the API (`publicResult` in `companion-evidence.ts`). Workflows A, G, M.                                                               |
| 6.5 Streaming                    | PASSED | Route emits accepted → interpreting → reading → result; UI states Request accepted, Resolving, Retrieving and verifying, Financial response ready. Completed, Cancelled, Failed. Workflows G, H.                                                                                                                                                  |
| 6.6 Privacy                      | PASSED | Region replacement (not blur); workflow K checks text, tables and aria/title labels.                                                                                                                                                                                                                                                              |
| 6.7–6.8 Design, responsive, a11y | PASSED | Card CSS in `workspace.css`, mobile drawer toggle with aria-expanded. Workflow L: 320–1920 px no overflow, keyboard, focus return, reduced motion, dark theme, axe on `main` with zero serious/critical findings.                                                                                                                                 |
| 6.9 Screenshots                  | PASSED | `docs/screenshots/phase-5.3/` (17 images from workflows).                                                                                                                                                                                                                                                                                         |

## Task 7 (in progress)

- Dedicated browser workflows A–M: `apps/web/tests/companion-workflows.spec.ts`, run `bash scripts/verify-companion-browser.sh` with `scripts/companion-stack.sh` running. 12 pass on the live stack; I passes with `FINORA_VERIFY_PROVIDER_FAILURE=1` against a stack started with `OLLAMA_BASE_URL=http://127.0.0.1:11999`.
- Resolver fixes found by evaluation: "last N days/weeks", spoken date ranges, quarters, bare years, Hinglish month postpositions and first-person markers, "compare with last month" period, partial account names now ask for confirmation (API `companion-tools.ts`).
- Existing routing evaluation still 60/60, dates 22 and context 2.
- End-to-end evaluation: `node --env-file=.env scripts/evaluate-companion-e2e.mjs` (63 cases + 14 live Ollama questions); results in `docs/evaluation/companion-e2e-results.json`. Fixtures retry on the API's 120/min rate limit.

Next step: finish the evaluation run, fix genuine failures, then Task 8 benchmarks.

## Status update — 2026-12-16

Task 7 results:

- `scripts/evaluate-companion-e2e.mjs`: 65/65 cases pass (9 categories), natural-language resolution 50/50, ledger unchanged for every fixture user. Results: `docs/evaluation/companion-e2e-results.json`.
- Live `llama3.2:latest` interpretation: 7/14 correct intent after adding intent definitions to the prompt (`services/ai/app/providers/companion.py`); 3/14 before (`companion-e2e-results-baseline-prompt.json`). The 7 misses still answered from verified evidence; no grounding problems.
- Evaluator fixes (not weakening): the scripted provider now performs the signed `orchestrate` callback; plan cases grant `companion_local_model`; ledger snapshots compare records sorted by ID; clients wait out the 120/min rate limit.
- `pnpm ai:verify-security` (signed callbacks, tamper, replay, cross-owner cancel, late results, revoke/regrant): pass.

Task 8 results (`docs/evaluation/companion-benchmark.json`, Apple M2, 20 samples after 3 warm-ups):

- /companion/read median 57–72 ms at 100, 66–82 ms at 1,000, 142–163 ms at 10,000 transactions; p95 ≤ 239 ms except one 1.3 s outlier (first summary at 100).
- Concurrency 1/3/5: median 67/79/96 ms, owner isolation held.
- Live Ollama: presentation plan accepted 20/20, median 694 ms; interpretation median 517 ms.
- Regression so far: lint, typecheck, API Jest 45/45, Pytest 64/64, routing 60/60, dates 22+2, Playwright 18 pass on stack plus companion/imports specs pass; account spec needs web on port 3000 (Compose).

Next: local verifiers, Colima cleanup, Compose build, production verification, default-deny restore, final report.

## Checkpoint — 2026-12-16 (after machine restart)

- Colima restarted (`colima start finora`); Supabase healthy, no data lost.
- Colima cleanup: removed 45 untagged, unused FINORA build images (`/srv/ai`, `/workspace`, `/app`, `/opt/finora-statement`) one by one without `-f`, plus the obsolete `finora-phase51-ai` tag. Data disk 4.5 GB → 12 GB free. Supabase containers and all volumes untouched; no prune commands.
- `docker-compose --parallel 1 build`: passed; web image rebuilt again after the drawer fix below.
- Production verification (`bash scripts/verify-production-local.sh`, `PLAYWRIGHT_CHROME_PATH` = system Chrome, `FINORA_COMPANION_PERSONAL=1` + fresh internal key for synthetic users): PASSED. All signed data checks, references, Phase 4.1 scenarios, reconciliation difference 0 paise, 9 browser tests (13 workflow tests skipped there by design; they run on the host stack). Log: `docs/evaluation/production-verification.log`.
- Fixes found during production verification:
  - Mobile drawer hid "New saved conversation"; moved it beside the drawer toggle (`companion.tsx`, `workspace.css`). Only the saved list collapses below 736 px.
  - `tests/companion.spec.ts` selectors updated for the new cards (heading/card-scoped; same values asserted) and opens the drawer when it is shown.
  - Workflow screenshots now use clean viewport captures (`snap()` helper).
- Default-deny restored: `FINORA_COMPANION_PERSONAL=0`, empty internal key on Compose `api`/`ai`. A user with every Companion consent received 403 for read, interpret and conversation creation; conversation list `[]`.
- Benchmarks: Ollama section rerun after fixing field names (`presentation.mode`, `choice.intent`); plan accepted 20/20.

Screenshots regenerated (workflows A–M 13/13 on the host stack; I with Ollama unreachable). Host stack stopped.

## Final state

All eight tasks PASSED. Final report: `docs/phase-5.3-final-report.md`. Runtime left default-deny on Compose. Nothing committed, pushed or deployed; Phase 6 not started.
