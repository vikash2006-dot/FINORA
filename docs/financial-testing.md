# Financial verification

Run the existing authenticated Playwright workflow with local Supabase and Mailpit to exercise the finance extension. It creates synthetic profiles and covers account creation through the web UI, posting through the UI and API, scenario totals, duplicate submissions, concurrent refunds, linked refund restrictions, loan principal limits, correction and void, archiving, cross-user isolation, export and profile deletion.

Jest covers posting directions, balanced entries, exact decimal arithmetic, percentage rounding and invalid combinations. Pytest verifies the AI foundation checks. The existing authentication and responsive public checks remain in the suites.

`pnpm finance:perf` runs inside a rollback-only local PostgreSQL transaction. It creates 10,000 synthetic income journals and 20,000 entries under an isolated temporary owner, measures five repetitions of overview, first-page transactions, account summary, balance history and reconciliation, and probes incomplete journals and posted entry updates. These timings exclude HTTP transport, Auth and browser rendering. They represent a single synthetic pattern on the local machine. See the [implementation report](phase-2-report.md) for measured results.
