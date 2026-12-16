# FINORA Phase 5.3 — Final Engineering Report

Date: 2026-12-16. Environment: Apple M2 (8 cores, 16 GB), macOS, Colima profile `finora` (4 CPU, 5 GiB), local Supabase PostgreSQL 17, Node.js 26, Python 3.13, Ollama `llama3.2:latest` on loopback. Nothing was committed, pushed or deployed. Phase 6 was not started.

## A. Executive summary

**Completed functionality.** Tasks 6, 7 and 8 were completed on top of the Task 1–5 work recorded in `docs/phase-5.3-progress.md`:

- **Companion workspace.** Evidence-bound financial cards, deterministic follow-up questions, validated streaming states, evidence transparency, a mobile saved-conversation drawer, and stripping of internal identifiers from browser payloads, saved reads and exports.
- **End-to-end evaluation.** 65 cases through the real API, signed tools and a scripted provider, plus 14 live Ollama questions.
- **Browser workflows.** 13 dedicated workflows (A–M).
- **Benchmarks.** 100, 1,000 and 10,000 transactions, plus concurrency at 1, 3 and 5 owners.
- **Final checks.** Full regression, a fresh Compose build, production verification, and restoration of the default-deny runtime.

**Previous gaps resolved.** The evaluation found and fixed several real defects:

- **Dates and Hinglish.** The resolver missed "last N days/weeks", spoken date ranges, quarters, bare years, Hinglish month postpositions and first-person markers, and the period of "compare with last month".
- **Partial account names** returned "no match" instead of offering a choice.
- **The data export** exposed internal capability identifiers.
- **Live Ollama intent classification** improved from 3/14 to 7/14 after intent definitions were added to its prompt.
- **On phones,** the new drawer hid "New saved conversation". The button now stays visible.

**Existing functionality preserved.**

- The 60 original routing cases, the 22 date and 2 context assertions, 45 Jest tests and 64 Pytest tests all pass.
- The production script's signed financial, statement, Phase 4.1 and reconciliation checks also pass.
- The worker isolation and FastAPI single-instance replay boundary are unchanged.
- No ledger, migration, schema or security control was changed.

**Remaining limitations.**

- Gemini was not verified live because no approved key is configured.
- The small local model still chooses the wrong intent for half of the open-ended questions that the deterministic resolver does not handle. Those answers stay grounded in verified evidence, never invented.

**Readiness decision.** See the single conclusion at the end of section K.

## B. Eight-task acceptance matrix

| Task                         | Implementation                                                                                                                                                                         | Verification evidence                                                                                                                                                                  | Gate |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1. Production infrastructure | Standalone web artifact, confined Tailwind sources, Compose services (see progress file)                                                                                               | Fresh `docker-compose --parallel 1 build` on 2026-12-16; web rebuilt after the drawer fix; `scripts/verify-production-local.sh` exit 0 (`docs/evaluation/production-verification.log`) | PASS |
| 2. Financial intelligence    | Signed tool registry, bounded orchestration, date, entity and context resolution (`companion-tools.ts`, `companion-runs.ts`, `lib/companion-education.ts`, `lib/companion-resolve.ts`) | Routing 60/60; dates 22 + context 2; end-to-end intent 50/50, date 33/33, entity 6/6, tool 4/4                                                                                         | PASS |
| 3. Grounding and security    | Evidence records, strict plan schema, `publicResult` and `browserReply` identifier stripping                                                                                           | Grounding 56/56, hallucination 5/5, injection 2/2, privacy 4/4; `pnpm ai:verify-security` pass                                                                                         | PASS |
| 4. Conversation management   | Saved conversations, rename, branch, regenerate, retention, export                                                                                                                     | Workflows D, E, F, M; production lifecycle check "creation, rename, pagination, regeneration, branching, expiry and export verified"                                                   | PASS |
| 5. Lifecycle reliability     | Cancellation, restart recovery, late-result protection, deletion                                                                                                                       | `pnpm imports:verify-recovery` pass; signed callback harness (cross-owner cancellation, late results, revoke and regrant) pass; workflow H                                             | PASS |
| 6. Companion workspace       | `companion.tsx`, `companion-cards.tsx`, `lib/companion-card-kind.ts`, `lib/companion-reply.ts`, `app/api/companion/route.ts`, `workspace.css`                                          | Workflows A–M 13/13; axe: no serious or critical findings; screenshots in `docs/screenshots/phase-5.3/`                                                                                | PASS |
| 7. End-to-end evaluation     | `scripts/evaluate-companion-e2e.mjs`, `scripts/lib/companion-fixtures.mjs`                                                                                                             | 65/65 cases, ledger immutability true, live Ollama 7/14 correct intent with 0 grounding problems (`docs/evaluation/companion-e2e-results.json`)                                        | PASS |
| 8. Final verification        | `scripts/benchmark-companion.mjs`, `ai:*` package scripts, Colima cleanup                                                                                                              | Benchmarks and concurrency (`docs/evaluation/companion-benchmark.json`); full regression; production verification; default-deny verified                                               | PASS |

## C. Automated testing

Final counts, each test counted once:

| Test suite          | Passed | Failed | Skipped |
| ------------------- | -----: | -----: | ------: |
| Jest (API)          |     45 |      0 |       0 |
| Pytest (AI service) |     64 |      0 |       0 |
| Playwright          |     22 |      0 |       0 |

Playwright has 22 distinct tests in five files:

- **9 tests (Compose stack).** `account`, `imports`, `companion` and `public`, run by `verify-production-local.sh` against port 3000. 9 passed; the 13 workflow tests were skipped there by design.
- **13 workflow tests (host stack).** Workflows A–M ran against the host stack with `scripts/verify-companion-browser.sh`. 12 passed in the full run. Workflow I (provider failure) passed separately with Ollama unreachable, which its flag requires.

Other checks, reported separately:

| Check                                                              | Result                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Original routing evaluation (`scripts/evaluate-companion.mjs`)     | 60/60                                                                     |
| Date and context assertions (`scripts/verify-companion-dates.mjs`) | 22 + 2                                                                    |
| End-to-end evaluation                                              | 65/65 cases, 9 categories                                                 |
| Live Ollama questions                                              | 14 asked, 7 correct intent, 7 grounded wrong-intent, 0 grounding problems |
| Signed callback harness (`ai:verify-security`)                     | pass                                                                      |
| Local Companion verifier (`ai:verify`)                             | pass                                                                      |
| Import recovery (`imports:verify-recovery`)                        | pass                                                                      |

## D. Financial correctness

- **Phase 2 reference (12 metrics).** Verified through the signed reference, end-to-end user A (Reference A) and workflow A:
  - net worth ₹82,000.00, assets ₹1,78,000.00, liabilities ₹96,000.00;
  - savings ₹32,000.00 and savings rate 80.00%;
  - remaining values as in the signed reference script, which passed in production verification.
- **Phase 4 statement metrics.** Production verification reported "7 rows, ₹42,500 bank, ₹3,000 cash, ₹45,500 net worth, ₹40,000 income, ₹4,500 expenses, ₹35,500 savings, 88.75% savings rate, and zero ledger imbalance".
- **Comparison fixture.** "Companion comparison verified rupee deltas, percentages and percentage points separately." End-to-end Reference C and workflow B also passed.
- **Partial import fixture.** "Companion partial-import reference passed. Financial reads reflected committed rows only."
- **Phase 4.1 scenarios.** "Phase 4.1 linking, transfer and repayment matching, preview and interrupted multi-batch recovery passed." Import recovery covered deletion during extraction, deletion during posting, deletion while awaiting batch continuation, replay after deletion, restart recovery and expiry purge.
- **Financial immutability.** Each end-to-end fixture user's ledger export, compared record by record, was unchanged after every read, provider failure and injection case.
- **Independent ledger reconciliation.**
  - Production verification: debits equal credits, `differencePaise: "0"`.
  - Benchmark seeds: API income and expense totals matched an independent SQL sum at every size, with zero imbalance.

## E. AI evaluation

- **Original routing evaluation:** 60/60.
- **New end-to-end evaluation:** 65/65 cases.

  | Category     | Passed |
  | ------------ | ------ |
  | Summaries    | 8/8    |
  | Spending     | 8/8    |
  | Savings      | 8/8    |
  | Dates        | 6/6    |
  | Context      | 6/6    |
  | Liabilities  | 6/6    |
  | Missing data | 7/7    |
  | Injection    | 6/6    |
  | Provider     | 10/10  |
  - Languages covered: 61 English, 2 Hinglish, 2 Hindi.
  - Natural-language resolution: 50/50.

- **Live Ollama (`llama3.2:latest`, loopback).** 14 open-ended questions that bypass the deterministic resolver:
  - The final prompt chose the right intent for 7. The earlier prompt managed 3 (`companion-e2e-results-baseline-prompt.json`).
  - The 7 misses answered a neighbouring question (for example a summary instead of savings) from verified evidence.
  - No values were invented and no grounding problems occurred.
- **Mock-provider results.** A controlled provider returned:
  - out-of-range focus, foreign request IDs, invalid JSON, a hang, HTTP 503, and foreign evidence;
  - a valid plan, which was applied;
  - interpret failures.

  Each invalid output fell back to the deterministic ledger response (fallback 7/7, hallucination 5/5). The hang fell back after the 3-second limit (3,545 ms).

- **Deterministic results.** 48 deterministic replies, median 32 ms end to end through the signed pipeline.
- **Gemini live results.** Not available: `GEMINI_API_KEY` is empty and no real financial data may be sent to it. Case HAL-10 confirmed no external provider is used without consent.

Accuracy by dimension:

| Dimension      | Result |
| -------------- | ------ |
| Intent         | 50/50  |
| Date           | 33/33  |
| Entity         | 6/6    |
| Tool selection | 4/4    |
| Evidence       | 54/54  |
| Grounding      | 56/56  |
| Clarification  | 2/2    |
| Card           | 14/14  |
| Authorization  | 14/14  |

**Failed cases and reasons.** None in the final run. Earlier runs failed for these reasons, fixed as noted:

- The scripted provider did not perform the signed `orchestrate` callback. Fixed in the harness.
- Plan cases lacked `companion_local_model` consent. Fixed in the fixtures.
- Ledger snapshots compared unordered records. They are now sorted by ID.
- An empty conversation list without consent was treated as failure. It is the product's documented default-deny behaviour, and the check now requires an empty list or 403 with no data.

None of these changes loosened what the tests assert.

## F. Security and lifecycle

| Area                       | Result                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed authorization       | Signed callback harness passed: authorization, tampering, wrong issuer or audience, and timestamps                                                                                              |
| Replay protection          | Concurrent replay and replay after NestJS restart rejected; FastAPI replay cache remains single-process (documented boundary)                                                                   |
| Prompt injection rejection | Unsafe questions rejected before any provider call (INJ-01, INJ-02); an injection-like merchant label rendered as literal text, with no fixture markup in the DOM (INJ-03, `companion.spec.ts`) |
| Hallucination rejection    | Fabricated focus, foreign IDs, invalid JSON and foreign evidence rejected (HAL-01 to HAL-09)                                                                                                    |
| Provider privacy           | Provider receives only metric units and directions (plan) or the question (interpret); no owner IDs, capability IDs or amounts in browser payloads, saved reads or exports                      |
| Consent revocation         | Revoke and regrant harness passed; history revocation verified in production                                                                                                                    |
| Conversation retention     | 30-day expiry; workflow F; production lifecycle check                                                                                                                                           |
| Cancellation               | Workflow H (no late content or saved response); cross-owner cancellation rejected                                                                                                               |
| Restart recovery           | `imports:verify-recovery` pass                                                                                                                                                                  |
| Late-response protection   | Signed harness "late results" pass                                                                                                                                                              |
| Conversation deletion      | Workflows D and M                                                                                                                                                                               |
| Account deletion           | Workflow M; every synthetic user deleted through `/privacy/account-deletion`                                                                                                                    |
| Sensitive logging          | Controlled logs excluded credentials, tokens and fabricated amounts; production log scanned, no keys or tokens                                                                                  |
| Financial immutability     | Section D                                                                                                                                                                                       |

Cross-owner access (INJ-04) returned 403 or 404 with no data. Reads and interpretation without consent (INJ-05) returned 403.

## G. Performance

Method:

- Disposable synthetic users and a balanced double-entry history inserted into the local ledger.
- Totals checked against independent SQL.
- 3 warm-up requests, then 20 measured `/companion/read` requests per intent and size.
- Requests paced at no more than 2 per second, to respect the unchanged 120/min rate limit.
- Host NestJS build plus FastAPI on loopback; deterministic presentation unless noted.
- Hardware as stated at the top of this report.

Median and p95 in ms, from `docs/evaluation/companion-benchmark.json`:

| Intent         | 100          | 1,000       | 10,000        |
| -------------- | ------------ | ----------- | ------------- |
| summary        | 70.5 / 238.8 | 66.2 / 82.2 | 163.1 / 170.2 |
| netWorth       | 71.8 / 204.1 | 75.3 / 83.3 | 158.2 / 165.5 |
| categories     | 57.0 / 71.3  | 78.8 / 84.0 | 156.2 / 162.8 |
| merchants      | 61.0 / 71.1  | 78.7 / 85.7 | 156.2 / 162.0 |
| spendingChange | 69.0 / 85.9  | 82.1 / 85.7 | 142.4 / 145.8 |
| savingsHistory | 57.5 / 69.3  | 79.9 / 88.0 | 161.2 / 168.8 |

- **Deterministic latency.** In-browser intent, date and entity resolution takes under 1 ms (1,800 samples, max 0.8 ms). Browser reply construction rounds to 0 ms.
- **Financial retrieval latency.** As in the table above. The 100-transaction p95 values reflect a few cold-start outliers, with a maximum of 1.3 s on the first summary.
- **Streaming and cancellation latency.** Not separately timed. Workflows G and H verify the stage order, completion, Stop and retry behaviour.
- **Fallback latency.**
  - Rejected plans fall back in 28–44 ms.
  - A hung provider falls back after the 3-second limit (3,545 ms).
  - A 503 from interpretation falls back to deterministic resolution immediately.
- **Live Ollama latency** (20 samples).
  - Presentation with plan accepted 20/20: median 694 ms, p95 738 ms.
  - Interpretation: median 517 ms, p95 546 ms.
  - Live evaluation questions took 522–1,368 ms.
- **Concurrent workload.** Five owners with distinct ledgers; every reply matched its own owner.

  | Concurrent requests | Median (ms) | p95 (ms) |
  | ------------------- | ----------- | -------- |
  | 1                   | 66.5        | 88.8     |
  | 3                   | 79.3        | 87.5     |
  | 5                   | 95.6        | 100.5    |

- **API memory.** Resident memory was 141 MB at start and 123 MB at end.

## H. Visual verification

Screenshots were regenerated on 2026-12-16 from the final source, as clean viewport captures in `docs/screenshots/phase-5.3/`:

| Topic                      | Files                                                                          |
| -------------------------- | ------------------------------------------------------------------------------ |
| Welcome                    | `01-welcome.png`                                                               |
| Financial cards            | `02-net-worth-card.png`, `03-savings-card.png`                                 |
| Evidence details           | `04-evidence-details.png`                                                      |
| Conversation               | `05-financial-conversation.png`                                                |
| Charts                     | `06-comparison-chart.png`                                                      |
| Saved history              | `07-saved-history-regeneration.png`                                            |
| Streaming and cancellation | `08-streaming-complete.png`, `09-streaming-pending.png`, `10-cancellation.png` |
| Provider fallback          | `11-provider-fallback.png`                                                     |
| Spending breakdown         | `12-spending-breakdown.png`                                                    |
| Data quality               | `13-data-quality.png`                                                          |
| Privacy mode               | `14-privacy-mode.png`                                                          |
| Layout                     | `15-layout-320.png`, `15-layout-1024.png`                                      |
| Mobile                     | `16-mobile.png`                                                                |
| Dark theme                 | `17-dark-mode.png`                                                             |

- **Desktop and mobile.** No horizontal overflow at 320, 390, 768, 1024, 1440 and 1920 px. The mobile drawer has `aria-expanded` and `aria-controls`, and "New saved conversation" stays visible.
- **Light and dark themes.** Both verified in workflow L.
- **Financial cards.** Exact amounts in integer paise, tied ranks, refund tags and comparison tables (workflows A, B, J).
- **Financial charts.** Existing `FinanceChart` with exact tooltips and an accessible data table (workflow J).
- **Evidence details.** Source, calculation, period, scope, retrieval time, limitations and page links (workflows A and J, `companion.spec.ts`).
- **Privacy masking.** Regions are replaced rather than blurred: text, tables, ARIA labels and titles are hidden (workflow K).
- **Accessibility.**
  - axe on the Companion `main` region in light and dark themes: no serious or critical findings.
  - Keyboard operation, focus return and reduced motion verified (workflow L).

## I. Production verification

| Check                     | Result                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint                      | `pnpm lint` pass (API and web); files added in this phase pass Prettier                                                                                                   |
| Type checking             | `pnpm typecheck` pass; web `tsc --noEmit` and API `tsconfig.verify.json` pass                                                                                             |
| API build                 | `pnpm build` (NestJS) pass; `apps/api/dist` newer than all API sources                                                                                                    |
| Web build                 | Next.js webpack production build inside the Compose web image, rebuilt 2026-12-16 after the final web change                                                              |
| Standalone artifact       | Web container has zero mounts and runs `/app/apps/web/server.js`; CSS, JS and the CSV template served; protected route redirects                                          |
| FastAPI readiness         | `scripts/health.sh` pass                                                                                                                                                  |
| Database migrations       | 17 migrations, "Database schema is up to date!"; no reset, no volume removed                                                                                              |
| Fresh Compose runtime     | `docker-compose --parallel 1 build`, then `up --no-build`; production script exit 0                                                                                       |
| Document worker isolation | Script asserts no network, non-root user 1000:1000, read-only root filesystem, dropped capabilities, 512 MB memory and 16-process limits; `socket_worker.py --check` pass |

- **Default-deny runtime.** After verification the Compose `api` and `ai` services were recreated with `FINORA_COMPANION_PERSONAL=0` and an empty internal key. A synthetic user holding every Companion consent then received 403 for read, interpret and conversation creation, and an empty conversation list.
- **Colima housekeeping.**
  - Removed 45 untagged, unused FINORA build images and the obsolete `finora-phase51-ai` tag. Each was removed individually without `-f`, and no prune commands were used.
  - The data disk went from 4.5 GB to 12 GB free.
  - Supabase containers and all volumes were untouched.

## J. Reproduction commands

Run from the repository root.

```bash
# Start FINORA (Supabase, migrations, Compose; Companion personalization off)
pnpm deps:up
pnpm db:migrate
docker-compose --parallel 1 build
docker-compose up -d --no-build

# Start the AI Companion host verification stack (synthetic users only: web 3010, API 4503, AI 8503)
pnpm build
pnpm ai:stack

# With local Ollama (llama3.2:latest already installed)
FINORA_STACK_OLLAMA=1 pnpm ai:stack

# Synthetic personalized verification on Compose, then restore default-deny
FINORA_COMPANION_PERSONAL=1 FINORA_COMPANION_INTERNAL_KEY="$(openssl rand -hex 32)" docker-compose up -d --no-build --force-recreate api ai
PLAYWRIGHT_CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" bash scripts/verify-production-local.sh
FINORA_COMPANION_PERSONAL=0 FINORA_COMPANION_INTERNAL_KEY= docker-compose up -d --no-build --force-recreate api ai

# Optional Gemini: set FINORA_GEMINI_ENABLED=1 and an approved GEMINI_API_KEY in .env (education only, never personal data)

# End-to-end evaluation (routing, dates, 65 cases and live Ollama; needs the ai:stack running)
pnpm ai:evaluate

# Security verification (signed callbacks, tampering, replay, revocation)
pnpm ai:verify-security

# Lifecycle verification (browser workflows A–M; needs the ai:stack running)
pnpm ai:verify-lifecycle
pnpm imports:verify-recovery

# Performance benchmarks (needs the ai:stack running)
pnpm ai:benchmark

# Complete final acceptance
pnpm lint
pnpm typecheck
pnpm --filter @finora/api test
pnpm test:ai
# ai:verify binds ports 4503 and 8503, so stop the ai:stack first
pnpm ai:verify
```

## K. Remaining limitations

- **Critical blockers.** None.
- **Non-critical local limitations.**
  - Playwright's bundled Chromium is not installed; runs use system Chrome via `PLAYWRIGHT_CHROME_PATH`.
  - Supabase's email confirmation links point to port 3000, so the account test runs against the Compose stack.
  - Ollama does not start automatically after a reboot.
  - The host Node.js 26 is outside the declared engine range (>=22 <25); this produces warnings only.
- **Optional credential limitations.** Live Gemini verification was not possible because no approved key is configured.
- **Production infrastructure limitations.**
  - FastAPI replay tracking is per process, so multiple replicas need shared replay state.
  - The internal key must be rotated on both services together.
  - Benchmarks were measured on a single local machine.
- **Future product scope.**
  - Local-model intent accuracy for open-ended phrasing (7/14 with `llama3.2`) could improve with a larger model or more deterministic patterns.
  - Streaming and cancellation latency could be measured directly.
  - The welcome subtitle still describes education-only mode when personalized mode is on.

**Conclusion: Phase 5.3 is complete and ready for authorized review, with no critical blockers; live Gemini verification remains a conditional limitation pending approved credentials.**
