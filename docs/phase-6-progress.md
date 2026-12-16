# FINORA Phase 6 Progress — Intelligent Budgets & Financial Goals

States: NOT_STARTED · IN_PROGRESS · IMPLEMENTED · VERIFYING · PASSED · BLOCKED

| Task | State |
|---|---|
| 1. Budget engine and database | PASSED |
| 2. Budget management | PASSED |
| 3. Goals engine | PASSED |
| 4. Financial planning | PASSED |
| 5. AI Companion integration | PASSED |
| 6. Budget and Goals UI | PASSED |
| 7. Correctness, security and acceptance | PASSED |
| 8. Performance, production and final report | PASSED |

## Handover (2026-12-16)

- Baseline: branch `phase-5-companion` at `63d4800` (Phase 4–5.3 committed); working tree clean. Phase 5.3 report records all eight gates passed; its production verification was re-run on 2026-12-16 (exit 0).
- Ledger semantics reused: budget spending is the net of debits minus credits on expense-classified ledger accounts (categories), exactly as `FinanceAnalytics.overview` computes expenses. Transfers, card repayments, loan principal and disbursements touch only asset/liability accounts, so they are excluded by construction; refunds and reversals credit the expense account; unposted statement rows never reach the ledger.
- Concurrency: `AccountService.withOwner` takes `SELECT … FOR UPDATE` on the owner's `users` row for every request, so an owner's writes are serialized. Allocation capacity checks run inside that transaction.
- Idempotency: existing `financial_operations` (`FinanceService.operation`) — same key + same payload returns the stored result; same key + different payload → 409.
- Database role: `finora_app` has default privileges on new tables in schema `finora`; new tables cascade from `users` for account deletion.

## Design decisions

- **Budget configuration is versioned.** `budget_plans` hold identity, status and optimistic `revision`; `budget_revisions` hold the overall limit effective from a month; `budget_revision_limits` hold category limits, rollover policy and alert thresholds. A month uses the latest revision whose effective month ≤ that month, so historical configuration is preserved when current or future limits change.
- **Periods and carryover are derived, not stored.** Effective limits and carryover are recomputed from configuration plus the ledger on each read, so repeated processing cannot duplicate carryover and late refunds, corrections and reversals are reflected automatically (documented recalculation strategy). Carryover into a month settles only after the previous month has ended.
- **Goal allocations are planning events** (`goal_allocation_events`: allocate/release) against liquid asset accounts; they never create journals.

## Implementation (2026-12-16)

- Migrations (additive, applied with `pnpm db:migrate` = `prisma migrate deploy`; no reset): `20261217000100_budgets_and_goals`, `20261217000200_budget_plan_lifecycle`. Tables: `budget_plans`, `budget_revisions`, `budget_revision_limits`, `budget_alerts`, `goals`, `goal_allocation_events`, `goal_milestones`.
- `apps/api/src/finance/planning.ts`: pure integer-paise arithmetic (usage, rollover chain, pace, contributions, emergency fund, projection, reduction, multi-goal capacity, median).
- `FinanceAnalytics.expensesByMonth` / `incomeByMonth`: the one ledger read for budget spending (same recognition rule as `overview`).
- `apps/api/src/finance/budgets.ts` (BudgetService), `goals.ts` (GoalService), `planning-controller.ts` (`/budgets…`, `/goals…`).
- API errors keep the existing generic messages (security control unchanged); the UI explains conflicts from its own data.

## Verification evidence

| Check | Result |
|---|---|
| `apps/api` typecheck | exit 0 |
| `jest tests/planning.test.ts` (References A, C, F, G, H, I arithmetic) | 31/31 |
| `scripts/verify-budgets.mjs` live (A, B incl. unposted import row, C incl. late refund, alerts dedupe, optimistic concurrency, history preservation, simulation immutability, lifecycle, suggestions, templates, isolation, validation) | 15/15 |
| `scripts/verify-goals.mjs` live (D, E, F, G, H, I, J incl. concurrent allocation and release, idempotent replay/modified payload, ledger and net-worth immutability, isolation, lifecycle) | 14/14 |

| Companion: six signed read-only tools (`budgetStatus`, `budgetCategories`, `goalProgress`, `goalFunding`, `goalPlan`, `emergencyFund`); Python contracts and intent guide extended | API tsc 0; Pytest 64/64 |
| `scripts/evaluate-companion.mjs` routing regression | 60/60 |
| `scripts/evaluate-phase6.mjs` deterministic (budgets, categories, goals, funding, plan, emergency, context, education, write refusals, injection, authorization, data) | 43/43; state snapshot unchanged for every write/injection case |
| `scripts/evaluate-phase6.mjs` live loopback Ollama (`llama3.2:latest`) | 10/10 grounded; 7/10 chose the expected tool; median interpret ≈590 ms; no state changes |
| Playwright `planning-workflows.spec.ts` A–O (wizard, Reference A in UI, edit history, simulate→stale→apply, alerts, lifecycle, reserve/milestone, over-allocation, shortfall, emergency planner, simulators, Companion cards, privacy, 320–1920 px + dark, overview + keyboard/meters) | 15/15 (latest run 18 s, 3 workers); screenshots in `docs/screenshots/phase-6/` |
| `scripts/verify-phase6-security.mjs` (export includes budgets/goals without owner ids; cross-owner 404 on 7 routes; unauthenticated 401; Companion cannot write; account deletion clears all 7 tables) | 5/5 |
| Phase 5 regression: `verify-companion-dates.mjs` | 22 + 2 passed |
| Phase 5 regression: `evaluate-companion-e2e.mjs` | 65/65 deterministic; live 7/14 intent, 0 grounding problems (unchanged from Phase 5.3) |
| Phase 5 regression: `verify-companion-browser.sh` | 12 passed, 1 skipped (by design); one earlier run had 3 `net::ERR_ABORTED` navigation failures while the dev server was compiling, then passed on rerun |

### Defects found and fixed during Task 6–7

- Alerts were only recorded when a single budget period was opened; the budgets page now reads current periods first (`GET /budgets/current` evaluates thresholds once, deduplicated), so alerts appear on first visit. Internal callers (Companion, Overview) do not write alerts.
- Privacy export did not include Phase 6 data; `GET /privacy/export` now includes `planning.budgets` (revisions, limits, alerts) and `planning.goals` (allocation events, milestones) without owner identifiers.
- Goal chip text casing and button wrapping polished.

| `scripts/benchmark-phase6.mjs` (100 / 1,000 / 10,000 tx; 9 operations × 20 samples; concurrency 1/3/5; 5-way allocation race) | reconciled at every size; budget period median 28 / 40 / 99 ms; race 1 success, 4 rejected, no over-allocation; `docs/evaluation/phase6-benchmark.json` |
| Full regression: typecheck, lint, API Jest 82/82, Pytest 64/64, finance reference, imports and recovery, companion callbacks, `finance:reconcile` (0 invalid) | pass |
| Compose rebuild + `scripts/verify-production-local.sh` | exit 0 (9 passed); Phase 6 A–O against Compose 15/15 |
| Default-deny restored (`FINORA_COMPANION_PERSONAL=0`) | Companion 403; budgets API 200 |

Benchmark finding: a 14.3 s request (500) right after a direct 10,000-journal SQL bulk insert, caused by stale planner statistics until autoanalyze ran. The benchmark now runs `ANALYZE` after seeding; recorded in the final report.

## Last completed step

All eight tasks passed. Final report: `docs/phase-6-final-report.md`. The synthetic host stack is stopped; Compose runs the rebuilt images at default-deny.

## Next step

Await review and explicit authorization to commit. Phase 7 is not started.
