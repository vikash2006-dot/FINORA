# FINORA Phase 6 Final Report — Intelligent Budgets, Financial Goals & AI-Powered Planning

Date: 2026-12-16 · Branch: `phase-5-companion` (Phase 6 work uncommitted; nothing committed, pushed or deployed) · Phase 7 not started.

## A. Executive summary

Phase 6 adds versioned monthly budgets, financial goals with planning reservations, deterministic planning calculators, six read-only Companion tools, and Budgets and Goals workspaces. Everything uses the existing double-entry ledger as the only source of spending and balances. There is no second ledger, and money is integer paise (BigInt) throughout.

- **Budgets.**
  - Limits per month, effective from a month (history preserved). Overall and category limits, with unallocated and overallocated amounts (overallocation needs explicit approval).
  - Rollover: none, positive or signed (deficit kept separately), derived on every read so it is never duplicated.
  - Optimistic concurrency, pause/resume/archive, alerts at 50/80/100%, over-limit and projected overspend (deduplicated, read and dismiss).
  - Data-grounded suggestions, templates and non-mutating simulations.
- **Goals.**
  - Nine categories, with lifecycle and milestones at 25/50/75/100%.
  - Idempotent allocate and release events against liquid accounts only. They create no journals, change no balance or net worth, and over-allocation is blocked under the owner lock.
  - Shortfalls are detected and shown, never released automatically.
- **Planning.** Completion estimates, required contribution (rounded up to the paisa), emergency fund targets and coverage, savings projection with no returns, expense-reduction simulator and multi-goal capacity.
- **Companion.**
  - `budgetStatus`, `budgetCategories`, `goalProgress`, `goalFunding`, `goalPlan` and `emergencyFund` are HMAC-signed, read-only tools with strict contracts, in English, Hindi and Hinglish.
  - The Companion never writes. Change requests are answered with data and a link to the confirmation-bound workspace.
  - `FINORA_COMPANION_PERSONAL=0` remains the default.

All Phase 6 tasks are complete:

- **Correctness:** References A–J pass.
- **Browser workflows A–O:** 15/15.
- **Phase 6 Companion evaluation:** 43/43 deterministic, plus 10/10 live cases grounded.
- **Security:** export, isolation and deletion pass.
- **Regressions:** Phase 2, 4.1 and 5.3 regressions pass.
- **Benchmarks:** reconciled at 100, 1,000 and 10,000 transactions.
- **Production:** the Compose production verification was rerun on fresh images (section I).

## B. Eight-task acceptance matrix

| Task | Evidence | Result |
|---|---|---|
| 1. Budget engine and DB | 2 additive migrations (`prisma migrate deploy`; no reset); `planning.ts` integer arithmetic; `expensesByMonth` ledger read; Reference A, B, C | PASS |
| 2. Budget management | `verify-budgets.mjs` 15/15 (templates, overallocation confirm, alerts dedupe, concurrent/stale edits, history, simulations, lifecycle, suggestions, isolation) | PASS |
| 3. Goals engine | `verify-goals.mjs` 14/14 (D, E, J incl. 5-way concurrency, replay/modified payload, ledger and net-worth immutability, liquid-only) | PASS |
| 4. Planning | Jest `planning.test.ts` 31/31 (F, G, H, I, pace, rollover); live F, G, H, I in `verify-goals.mjs` | PASS |
| 5. AI Companion | 6 signed tools; `evaluate-phase6.mjs` 43/43 deterministic + 10 live; routing 60/60; Pytest 64/64 | PASS |
| 6. Premium UI | Budgets/Goals workspaces, wizard, simulators, Overview summary; Playwright A–O 15/15; 19 screenshots | PASS |
| 7. Verification | `verify-phase6-security.mjs` 5/5; Phase 2/4.1/5.3 regressions; adversarial cases | PASS |
| 8. Benchmarks and release | `benchmark-phase6.mjs` (3 sizes × 9 operations × 20 samples; concurrency 1/3/5); full regression; Compose rebuild + production script | PASS |

## C. Automated testing

| Suite | Result |
|---|---|
| `pnpm typecheck` (api, web) | pass |
| `pnpm lint` (api, web) | pass |
| API Jest (6 suites incl. new `planning.test.ts`) | 82/82 |
| AI service Pytest | 64/64 |
| `scripts/verify-budgets.mjs` | 15/15 |
| `scripts/verify-goals.mjs` | 14/14 |
| `scripts/verify-phase6-security.mjs` | 5/5 |
| `scripts/evaluate-phase6.mjs` deterministic | 43/43 |
| Playwright `planning-workflows.spec.ts` (A–O) | 15/15 |
| `scripts/evaluate-companion.mjs` (routing) | 60/60 |
| `scripts/evaluate-companion-e2e.mjs` (Phase 5.3) | 65/65 |
| `scripts/verify-companion-dates.mjs` | 22 + 2 |
| `scripts/verify-companion-callbacks.mjs` | pass |
| Playwright `verify-companion-browser.sh` (Phase 5.3) | 12 passed, 1 skipped by design |
| `scripts/verify-finance-reference.mjs` (Phase 2) | pass |
| `scripts/verify-statement-import.mjs`, `verify-import-recovery.mjs` (Phase 4.1) | pass |
| `pnpm finance:reconcile` | 1,289 journals, 0 invalid |

Flaky runs seen and how they were resolved, with no test changed to make it pass:

- One Phase 5.3 browser run had 3 `net::ERR_ABORTED` navigations while the dev server was compiling, and the immediate rerun passed.
- Running four verifiers back to back hit the account-deletion throttle in their cleanup step, and each passed when run on its own.
- One Phase 6 browser run timed out in workflow M while the dev server was compiling; it passed alone and in the next full run.

New Phase 6 cases: 43 deterministic Companion cases, 10 live Ollama cases plus one write check, 15 browser workflows, 29 live API checks, 5 security checks and 31 unit tests.

## D. Financial correctness

| Reference | Expected | Observed |
|---|---|---|
| A | total 14,500; remaining 5,500; 72.50%; Food 800 left (84%); Shopping −500 (112.5%, overspend 500); unallocated 0 | Exact (API and UI, workflow B) |
| B | Food 1,500; Shopping 2,000 (refund offsets); Interest 500; total 4,000; transfers, card repayment, loan disbursement and principal, and the unposted row excluded | Exact |
| C | none/positive/signed next month 5,000/6,200/6,200 (3,800 spent) and 5,000/5,000/4,400 (5,600 spent); late refund recalculates; no duplication | Exact |
| D | allocated 35,000; unallocated 15,000; laptop 25%; a further 20,000 rejected; release 5,000 leaves 15,000 / 30,000 / 20,000 | Exact; ledger and net worth unchanged |
| E | 20,000 expense: balance 30,000, shortfall 5,000, unallocated 0, no auto-release | Exact (API and UI, workflow I) |
| F | remaining 55,000; 31.25%; 11 contributions; 9,166.67 over 6 opportunities (+4,166.67); no date at zero monthly | Exact |
| G | 90,000 target; 60,000 remaining; 2.00 months of coverage; 33.33%; 12 contributions | Exact (API and UI, workflow J) |
| H | 20% of 5,000: 1,000 a month, 12,000 a year | Exact |
| I | 10,000 capacity: 4,000+3,000+3,000 leaves 0; raising one to 5,000 gives 12,000 with shortfall 2,000 | Exact |
| J | two concurrent 7,000 against 10,000: exactly one succeeds; replay, modified payload (409), concurrent release, concurrent edits, stale proposals, rollover | Exact; benchmark race of 5 clients: 1 succeeded, 4 rejected, never over-allocated |

The budget's spending matched an independent SQL sum at 100, 1,000 and 10,000 transactions.

## E. AI evaluation

- **Deterministic: 43/43.**
  - Covers budget status, categories, goals, funding, plan, emergency fund, context follow-ups, education routing, 5 write requests, 3 injection attempts, 4 authorization cases and a data case.
  - Every write and injection case was checked against a snapshot of budget and goal state before and after the request; nothing changed.
- **Live loopback Ollama (`llama3.2:latest`, already installed; no model downloaded).**
  - 10/10 answers grounded; 7/10 chose the expected tool; median interpretation 531 ms.
  - The three misses chose neighbouring read-only tools (`cashFlow`, `summary`). Every answer was still grounded in signed evidence, and the live section changed nothing.
  - Benchmark: 20/20 questions produced an accepted choice, median 554 ms.
- **Languages:** English, Hindi (बजट, लक्ष्य) and Hinglish (budget se zyada, kitna bacha) are routed deterministically.
- **Privacy:** personalized processing ran only in the synthetic host process. Compose remains at `FINORA_COMPANION_PERSONAL=0`, and default-deny was rechecked (section I).

## F. Security and lifecycle

- **Ownership:**
  - Every table has a composite (user_id, id) foreign key and cascades from `users`.
  - Another owner gets 404 on 7 budget, goal and alert routes; unauthenticated requests get 401.
- **Data export:**
  - Privacy export now includes `planning.budgets` (revisions, limits, alerts) and `planning.goals` (allocation events, milestones), without owner identifiers.
  - This gap was found and fixed during Task 7.
- **Account deletion:** removes all rows from all 7 Phase 6 tables (verified with SQL counts).
- **Companion writes:** none. Write intents are rejected by the read schema, unsigned internal tool calls are rejected, and the HMAC tool registry is unchanged in structure.
- **Error handling:** the generic error messages (`HttpErrors`) were left intact; the UI explains conflicts from its own data.
- **Alerts:** recorded only on user-facing reads (`GET /budgets/current` and a single period). Companion and Overview reads write nothing.

## G. Performance

Measured on an Apple M2 (8 cores, 16 GB). Setup: host NestJS build, local Supabase PostgreSQL in Colima (4 CPU, 5 GiB). Method: 3 warm-up then 20 measured requests over authenticated HTTP, paced under the unchanged rate limit (`docs/evaluation/phase6-benchmark.json`).

Each cell is median / p95 in ms.

| Operation | 100 tx | 1,000 tx | 10,000 tx |
|---|---|---|---|
| Budget period | 28.4 / 33.0 | 39.7 / 43.6 | 99.3 / 101.6 |
| Budget history (12 months) | 29.6 / 32.0 | 38.0 / 42.4 | 83.8 / 101.5 |
| Budget suggestions | 24.0 / 26.7 | 31.3 / 57.7 | 78.6 / 84.8 |
| Budget simulation | 27.2 / 30.7 | 37.0 / 41.2 | 90.0 / 100.0 |
| Goals list and funding | 25.0 / 34.2 | 27.5 / 33.1 | 41.6 / 67.1 |
| Expense-reduction simulation | 25.5 / 28.3 | 31.1 / 34.4 | 59.7 / 72.2 |
| Capacity simulation | 25.3 / 26.9 | 21.8 / 26.8 | 21.1 / 26.9 |
| Companion `budgetStatus` (signed pipeline) | 59.3 / 61.8 | 62.8 / 76.8 | 117.8 / 134.0 |
| Companion `goalProgress` | 57.9 / 66.5 | 60.5 / 62.7 | 70.2 / 75.2 |

Concurrency on the budget period at 10,000 transactions, median / p95 in ms:

| Clients | Median / p95 |
|---|---|
| 1 | 95.1 / 98.3 |
| 3 | 128.1 / 209.6 |
| 5 | 172.6 / 271.7 |

The 5-client allocation race had 1 success and 4 rejections, and nothing was over-allocated.

Finding: right after the benchmark bulk-inserts 10,000 journals directly through SQL, PostgreSQL's statistics are stale until autovacuum's analyze runs. One budget-period request took 14.3 s with a nested-loop plan and returned 500, and autoanalyze finished 3 s later. The benchmark now runs `ANALYZE` on the two seeded tables after the bulk insert, as autovacuum would. Normal API writes do not create this burst pattern. The finding is recorded in section K.

## H. Visual verification

There are 19 screenshots in `docs/screenshots/phase-6/`, produced by the Playwright workflows:

- Empty state, wizard limits and review, overview (Reference A), categories, simulation and alerts.
- Goals workspace, goal detail with milestone, shortfall, emergency fund planner and simulators.
- Companion budget card, privacy mode, mobile budgets and goals, dark goals and budgets, Overview summary.

Checks:

- **Layout:** no horizontal overflow at 320, 375, 768, 1024, 1440 and 1920 px.
- **Theme and privacy:** dark theme works through the existing toggle, and privacy mode masks every amount.
- **Accessibility:** meters expose `role="meter"` with `aria-valuetext`, the wizard is keyboard-operable, touch targets are 44 px, and reduced motion is respected.
- **Visual identity:** follows the existing tokens (navy, emerald, snow, slate).

## I. Production verification

- Fresh `docker-compose --parallel 1 build` on 2026-12-16 after all Phase 6 source changes. web, api and ai were rebuilt; statement-worker was rebuilt from cache because its source did not change. Build exit 0.
- Services recreated with a run-time-only internal key for synthetic personalized verification. `scripts/verify-production-local.sh` **exit 0**, with these checks:
  - Standalone web without mounts; static assets.
  - Worker confinement: no network, read-only root, `CAP_DROP ALL`, no-new-privileges, 512 MiB, 16 PIDs, uid 1000.
  - Playwright 9 passed (account, imports, companion, public). The 28 synthetic-stack workflows are skipped there by design. Log: `docs/evaluation/production-verification-phase6.log`.
- Phase 6 workflows A–O run **against the Compose production build** (web 3000, API 4000): **15/15**. The screenshots in `docs/screenshots/phase-6/` come from this run.
- Default restored: `FINORA_COMPANION_PERSONAL=0` with no internal key. Inside the API container `FINORA_COMPANION_PERSONAL` = `0`. `/companion/read` returns **403** for `budgetStatus`, `goalProgress` and `summary` with full consent, while `GET /budgets` returns 200.
- Colima disk after the build: 29 GB of 35 GB used (4.2 GB free). No pruning was run; the Supabase volumes and all images are intact. Two Phase 5.1 worker images (`finora-isolated-statement-worker`, `finora-phase51-statement-worker`) are obsolete candidates that were left in place because the space was not needed.

## J. Reproduction commands

```bash
pnpm db:migrate                       # additive Phase 6 migrations (no reset)
FINORA_STACK_OLLAMA=1 FINORA_STACK_WEB=1 bash scripts/companion-stack.sh   # synthetic host stack (API 4503, AI 8503, web 3010)
pnpm planning:verify                  # Jest planning + budgets:verify + goals:verify
pnpm phase6:verify-security
pnpm phase6:evaluate                  # deterministic + live loopback Ollama
pnpm planning:verify-browser          # Playwright workflows A–O
pnpm phase6:benchmark
pnpm phase6:acceptance                # all of the above except the benchmark
docker-compose --parallel 1 build
FINORA_COMPANION_PERSONAL=1 FINORA_COMPANION_INTERNAL_KEY="$(openssl rand -hex 32)" docker-compose up -d --no-build --force-recreate api ai
PLAYWRIGHT_CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" bash scripts/verify-production-local.sh
FINORA_COMPANION_PERSONAL=0 FINORA_COMPANION_INTERNAL_KEY= docker-compose up -d --no-build --force-recreate api ai
```

## K. Remaining limitations

- **Live intent accuracy:** the local model picks the expected tool for 7/10 paraphrased planning questions. The deterministic resolver handles the common phrasings first, and misses fall back to grounded neighbouring tools.
- **Budgets:** monthly only. Weekly and custom periods are not implemented, and `once` plans cover a single month.
- **Suggestions:** need at least three complete months of history; with less, the gap is shown explicitly rather than as zero.
- **Goal allocations:** reserve against current balances only. They do not model future income or investment returns, which is intentional because projections assume no returns.
- **Stale planner statistics:** large direct SQL bulk loads can leave statistics stale for a few seconds (section G). Product imports post in batches through the API.
- **Error messages:** API conflict messages stay generic by design (a security control). The UI supplies the explanations.

## L. Files changed

- **Migrations:** `apps/api/prisma/migrations/20261217000100_budgets_and_goals`, `20261217000200_budget_plan_lifecycle`; `schema.prisma`.
- **API:**
  - New: `src/finance/{planning,budgets,goals,planning-controller}.ts`.
  - Modified: `analytics.ts`, `companion-tools.ts`, `main.ts`, `controllers.ts` (export).
- **AI service:** `services/ai/app/routes/companion.py`, `providers/companion.py`.
- **Web:**
  - New: `components/planning/{shared,budgets,goals}.tsx`, `lib/planning-actions.ts`.
  - Modified: `companion-education.ts`, `companion-card-kind.ts`, `companion-actions.ts`, `companion-cards.tsx`, `screens.tsx`, `dashboard-shell.tsx`, `modules.ts`, `[module]/page.tsx`, `workspace.css`.
- **Tests and scripts:**
  - Tests: `apps/api/tests/planning.test.ts`, `apps/web/tests/planning-workflows.spec.ts`.
  - Scripts: `scripts/{verify-budgets,verify-goals,verify-phase6-security,evaluate-phase6,benchmark-phase6}.mjs`, `scripts/verify-planning-browser.sh`.
  - `package.json` scripts.
- **Docs and evidence:** `docs/phase-6-progress.md`, this report, `docs/evaluation/phase6-results.json`, `docs/evaluation/phase6-benchmark.json`, `docs/screenshots/phase-6/`.

## M. Constraint compliance

- **Database:** no reset, no volume removal, no destructive pruning; additive migrations only.
- **Ledger and arithmetic:**
  - No second ledger and no duplicated authoritative calculation: budgets use `expensesByMonth`, and goals use `finance.balances`.
  - No floating-point money.
- **AI:**
  - No AI database access, no AI-generated SQL and no AI writes. Nothing is executed automatically, and proposals need explicit confirmation with revalidation.
  - No raw statements or personal data sent to external providers; the only model is local `llama3.2:latest`, and none was downloaded.
  - `FINORA_COMPANION_PERSONAL=0` by default.
- **Dependencies and controls:**
  - No Redis, new databases, microservices or paid services.
  - No security control weakened, and the rate limit is unchanged.
- **Tests:** no tests removed or skipped to pass. Workflow L is gated only when the stack is not personalized, and it ran in this verification.
- **Release:** nothing committed, pushed or deployed, and Phase 7 was not started.

## N. Conclusion

**Phase 6 is complete and verified; ready for review and authorization to commit.**
