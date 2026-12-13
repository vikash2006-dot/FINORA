# Frontend architecture

Marketing, authentication, onboarding and the dashboard remain App Router routes. Dashboard Server Components load data through the authenticated API with no-store requests. Client components handle local interactions, form state and chart rendering. Financial mutations reuse the existing server actions, API and idempotency key, and refresh affected views after success. Core accounting and auth code are shared with Phase 2.

The protected shell owns temporary visual privacy state. It masks financial text and removes value-bearing chart, tooltip and data-table UI when enabled. Financial editors containing visible values are hidden until privacy mode is turned off. No financial values are written to local storage. A full reload starts a new display session. Screen masking does not encrypt data or change access permissions. Existing secure export and consent controls remain available.

Chart numeric conversions are confined to plotting coordinates. Displayed totals and tooltips use the original decimal strings. The demonstration workspace uses a separate set of static sample values and never submits them through the financial API.
