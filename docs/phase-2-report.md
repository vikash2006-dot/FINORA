# FINORA Phase 2 implementation report

Phase 2 extends the existing Next.js, NestJS, Prisma, PostgreSQL, Supabase and FastAPI stack with manual INR accounts, a double-entry ledger, transaction workflows, liabilities, and financial reporting. No dependency upgrades were required.

## Repository and interfaces

- `apps/api/src/finance` contains the posting rules, transaction service, reporting and authenticated controller.
- `apps/api/prisma` contains the additive migrations, finance seed, reconciliation command and rollback-only benchmark.
- `apps/web/components/finance` and the dashboard routes provide Accounts, Transactions, Liabilities, Analytics and the live overview.
- `services/ai/app/tools/finance_contracts.py` defines a future authorised reader interface.
- The [API reference](api.md) lists the new financial endpoints. The existing privacy export now includes finance data.

## Database and posting

The finance migrations ran against the existing Phase 1 database. The new tables cover ledger accounts, journals, entries, categories, merchant rules and idempotency receipts. Journal and liability metadata share their related ledger records. Composite foreign keys constrain owner and currency. Owner/date and owner/account indexes support lookup and reporting.

The restricted API role posts under the existing per-owner lock. Database triggers enforce balanced journals and immutable entries. Unique relationships prevent repeated reversal. A correction reverses and replaces the original in a single transaction. The service validates idempotency, itemised loan repayments and concurrent refunds. Archived accounts remain in historical reports, and balances are derived from posted entries.

The first authenticated deletion test found a cross-reference that PostgreSQL checked before the ledger cascade finished. A follow-up migration deferred those checks to transaction end. The browser lifecycle then passed. SQL checks returned zero pending deletions, linked completion receipts and orphaned journals at verification time.

## Earlier browser fixture

The browser suite ran a scenario with an opening balance, income, expense, transfer, card purchase, card repayment, loan disbursement, principal and interest repayment, and partial refund. Before the additional concurrency and correction cases, the expected and observed values matched.

| Metric            |     Expected |     Observed |
| ----------------- | -----------: | -----------: |
| Bank balance      | ₹1,69,000.00 | ₹1,69,000.00 |
| Cash balance      |   ₹10,000.00 |   ₹10,000.00 |
| Card balance      |        ₹0.00 |        ₹0.00 |
| Loan balance      |   ₹96,000.00 |   ₹96,000.00 |
| Total assets      | ₹1,79,000.00 | ₹1,79,000.00 |
| Total liabilities |   ₹96,000.00 |   ₹96,000.00 |
| Net worth         |   ₹83,000.00 |   ₹83,000.00 |
| Income            |   ₹40,000.00 |   ₹40,000.00 |
| Net expenses      |    ₹7,000.00 |    ₹7,000.00 |
| Savings           |   ₹33,000.00 |   ₹33,000.00 |
| Savings rate      |       82.50% |       82.50% |
| Net cash movement | ₹1,29,000.00 | ₹1,29,000.00 |

The additional cases covered credit balances after card overpayment and refund, equivalent decimal retries, concurrent capped refunds, corrections and voids, search, archive and restore, category suggestions, export, and cross-user read and write rejection.

## Original master-prompt reference scenario

The closing verification posted all nine events through the authenticated local API for one synthetic user on 15 June 2025. The cash wallet, credit card and loan started at zero. The reporting period was 1–30 June 2025.

1. Open savings with ₹50,000.
2. Record ₹40,000 salary in savings.
3. Record a ₹5,000 bank expense.
4. Transfer ₹10,000 from savings to the cash wallet.
5. Record a ₹3,000 credit card purchase.
6. Repay ₹3,000 from savings to the card.
7. Record a ₹1,00,000 loan disbursement into savings.
8. Repay ₹5,000 from savings, allocated as ₹4,000 principal and ₹1,000 interest.
9. Refund ₹1,000 to savings against the original ₹5,000 bank expense.

| Metric                                       |     Expected |     Observed |
| -------------------------------------------- | -----------: | -----------: |
| Bank balance                                 | ₹1,68,000.00 | ₹1,68,000.00 |
| Cash balance                                 |   ₹10,000.00 |   ₹10,000.00 |
| Credit card liability                        |        ₹0.00 |        ₹0.00 |
| Loan liability                               |   ₹96,000.00 |   ₹96,000.00 |
| Total assets                                 | ₹1,78,000.00 | ₹1,78,000.00 |
| Total liabilities                            |   ₹96,000.00 |   ₹96,000.00 |
| Net worth                                    |   ₹82,000.00 |   ₹82,000.00 |
| Income                                       |   ₹40,000.00 |   ₹40,000.00 |
| Net expenses                                 |    ₹8,000.00 |    ₹8,000.00 |
| Savings                                      |   ₹32,000.00 |   ₹32,000.00 |
| Savings rate                                 |       80.00% |       80.00% |
| Net cash movement excluding opening balances | ₹1,28,000.00 | ₹1,28,000.00 |

All nine sealed INR journals balanced individually across 19 ledger entries. Debits and credits each totalled ₹2,17,000.00, with an aggregate difference of ₹0.00. The synthetic account was deleted after verification.

The earlier browser fixture used a ₹2,000 bank expense and a ₹5,000 card purchase and repayment. Compared with the master prompt, the bank expense was ₹3,000 lower and the card repayment was ₹2,000 higher. The fixture therefore left ₹1,000 more in savings and recorded ₹1,000 less in net expenses, accounting for the differences in cash movement, assets, net worth, savings and the savings rate. The exact fixture passed with the existing financial logic.

## Verification

| Suite                                         | Passed | Failed | Skipped |
| --------------------------------------------- | -----: | -----: | ------: |
| Jest, including Phase 1 regression tests      |     15 |      0 |       0 |
| Pytest                                        |      6 |      0 |       0 |
| Playwright with local Supabase and PostgreSQL |      5 |      0 |       0 |

The Playwright count includes one authenticated scenario combining lifecycle, integration, security and concurrency assertions. It covered registration, verification, sign-in, recovery, resumed onboarding, settings, theme, consent history, export and deletion. Lint, strict type checking and both production builds passed. The Phase 2 Compose smoke build started all three containers, and web, database-backed API readiness and AI readiness returned 200. Its OpenAPI document included the finance overview route. The closing balance-query optimization was verified through the main local stack. The benchmark independently verified that PostgreSQL rejects incomplete journals and posted entry updates.

The JavaScript audit identified five moderate development-only glob and minimatch advisories through Jest and zero high or critical findings. The Python audit reported no known vulnerabilities.

## Performance

The Apple Silicon benchmark ran 10,000 same-day synthetic journals and 20,000 entries inside a rollback-only PostgreSQL transaction. It measured five direct service calls or queries and excluded Auth, HTTP and browser rendering. Dashboard and analytics routes use the same report service.

| Operation                        | Median | Maximum of five |
| -------------------------------- | -----: | --------------: |
| Dashboard and analytics report   |  90 ms |          204 ms |
| First transaction page (25 rows) |  31 ms |           88 ms |
| Account summary                  |  22 ms |           50 ms |
| Account balance history          |  47 ms |           75 ms |
| Ledger reconciliation            |  14 ms |           23 ms |

An earlier benchmark exposed multi-second report queries on the freshly populated fixture. The journal-entry index and transaction-local PostgreSQL report settings avoided those scan patterns in the measured run.

Two consecutive runs of the opt-in seed succeeded with the same synthetic identity. The local read-only reconcile command reported zero invalid journals.

## Startup

```sh
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
colima start --profile finora --vm-type vz --cpu 4 --memory 5 --disk 35
export DOCKER_CONTEXT=colima-finora
pnpm install --frozen-lockfile
pnpm setup
pnpm db:migrate
pnpm dev
```

Open [FINORA](http://localhost:3000). The [development guide](development.md) has the authenticated Playwright command. Run `pnpm finance:perf` for the benchmark and `pnpm finance:reconcile` for read-only aggregate checks. To create the optional financial seed, supply a test password through `FINORA_SEED_PASSWORD` and run `FINORA_SEED_EMAIL=finora-seed-phase2@example.com pnpm finance:seed`. The seed recognises its own Auth identities and refuses to overwrite existing financial activity. Stop the foreground application with Ctrl+C and stop Supabase with `pnpm stop`.

## Decisions and limits

- TypeScript calculates validated integer minor units and PostgreSQL aggregates NUMERIC values. The journal contains user-facing transaction metadata. Account histories are computed on demand.
- The transaction list uses responsive activity rows and page controls. Amount filtering gathers matching journal IDs before pagination. High-cardinality searches and mixed multi-user load were outside the benchmark.
- The browser suite exercises mobile navigation and the mobile authenticated workflow. Exhaustive keyboard, accessibility and production browser coverage remain open.
- Observations are deterministic. Advanced investing, budgeting, goals and AI functionality remain future modules. Financial records support INR only. Credit dates are estimates based on user settings, and loan splits are entered explicitly.
- Hosted CI and production deployment require separate verification. Distributed rate limits, backup retention, monitoring of deletion retries and wider fault-injection coverage remain production work.

The verified local ledger is ready to support Phase 3 interface work.
