# Database

Local Supabase runs a single PostgreSQL 17 instance. Supabase owns `auth`; FINORA tables are in `finora`, outside the PostgREST schema allowlist. Setup creates a separate runtime role with data access to the FINORA schema and a migration URL for schema changes.

| Entity                    | Purpose and constraints                                                                |
| ------------------------- | -------------------------------------------------------------------------------------- |
| users                     | UUID, unique verified provider subject and email, account status                       |
| user_profiles             | One row per user, adult age band, currency, timezone and onboarding timestamp          |
| financial_profiles        | One optional row with nullable NUMERIC(16,2) estimates and source currency             |
| financial_objectives      | Unique pair of user and objective                                                      |
| user_preferences          | Theme, language and notification metadata                                              |
| onboarding_progress       | Current step, completed steps and completion timestamp                                 |
| consent_history           | Append-only changes ordered by sequence, with policy version and timestamps            |
| audit_logs                | Account provisioning and consent actions. Operational HTTP logs are emitted separately |
| account_deletion_requests | Pending status and unlinkable completion receipt                                       |

All stored timestamps use UTC-capable PostgreSQL types. Prisma serialises monetary amounts as decimal strings. Unanswered estimates stay null. Onboarding retries preserve one profile per user and objective writes deduplicate selections.

Run `pnpm db:migrate` against each environment with its explicit `MIGRATION_DATABASE_URL`. Author future migrations with `prisma migrate dev` in an isolated development database, review the generated SQL and deploy reviewed migrations. The opt-in seed command provisions a separate local-only synthetic Auth identity and profile. The web demonstration renders synthetic fixtures without database writes.

## Phase 2 ledger schema

The additive finance migration creates ledger accounts, journal transactions, ledger entries, transaction categories, merchant rules and idempotency receipts. User-facing transaction metadata lives on the authoritative journal. Credit and loan metadata are validated JSON on the corresponding liability account. History is calculated from entries, so the schema needs neither balance snapshots nor a duplicated transaction amount. Financial audit events reuse the Phase 1 audit table.

The finance migrations add no columns to existing user tables. The second migration defers cross-reference checks until PostgreSQL has completed every branch of the owner deletion cascade. It leaves Phase 1 data in place. Financial foreign keys cascade from the owning user and constrain owner and currency across journals and entries. See [ledger rules](ledger.md) for trigger behavior.
