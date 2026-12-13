# Architecture

The Next.js app renders marketing, auth, onboarding and dashboard route groups. Server Actions validate browser submissions and forward authenticated requests from the web server to NestJS. Browser sessions are stored in Supabase SSR cookies. The proxy refreshes sessions for private routes and NestJS verifies the bearer token independently. The browser has no privileged Supabase credentials or database connection.

NestJS owns account provisioning, validation, onboarding and privacy state. The verified Auth subject determines the application user. The account service scopes queries by internal UUID and serialises account mutations using a PostgreSQL row lock. API responses use field selections and safe errors. PostgreSQL belongs to the local Supabase stack and the app tables are isolated in the private `finora` schema.

FastAPI runs separately. Its routes expose health, readiness and version on a local listener only. Agent roles, a provider protocol, a synthetic-only privacy gate and Decimal-based tool signatures establish future integration points. Approving a stored AI preference does not activate a provider or cause data transfer. Gemini and Ollama can be integrated by implementing and explicitly configuring reviewed providers in a future phase.

Phase 2 can add accounts, transactions and categories within NestJS, followed by budgets, goals, investments, liabilities, subscriptions and insights. Use deterministic calculations and explicit ownership for those models. Vector search can be added through a separate reviewed migration when there is an approved embedding workflow.

Phase 2 adds a financial controller, posting service, pure posting rules and read-model analytics inside NestJS. PostgreSQL remains the ledger source of truth, and FastAPI exposes a typed future reader contract without a data connection. See [financial engine](financial-engine.md) and [ledger](ledger.md).
