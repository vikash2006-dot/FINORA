# REST API

The base URL is `http://localhost:4000/api/v1`. Send `Authorization: Bearer <access-token>` on protected routes. Use `Content-Type: application/json` for request bodies. The development OpenAPI document is available at [openapi.json](http://localhost:4000/api/v1/openapi.json).

| Method and path                        | Function                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| GET `/health`, `/health/ready`         | Public liveness and database/Auth readiness                                      |
| GET, PATCH `/users/me`                 | Own email and profile. PATCH accepts `fullName`                                  |
| GET, PATCH `/profile`                  | Own profile fields                                                               |
| GET `/onboarding`                      | Current step, completion, estimates, objectives and preferences                  |
| PATCH `/onboarding/profile`            | Profile fields and optional `currentStep`                                        |
| PATCH `/onboarding/financial-profile`  | Four named estimates as decimal strings or null, with optional `currentStep`     |
| PUT `/onboarding/objectives`           | Replace `objectives` and optionally save `currentStep`                           |
| PATCH `/onboarding/preferences`        | Optional `consents` map and `currentStep`                                        |
| POST `/onboarding/complete`            | Complete a valid profile with an empty JSON object                               |
| GET, PATCH `/preferences`              | Theme and locale                                                                 |
| GET `/privacy/consents`                | Current optional permission states                                               |
| PUT `/privacy/consents/:type`          | Set one permission with `{"granted":true}` or `false`                            |
| GET `/privacy/export`                  | Download application data and consent history as JSON                            |
| POST `/privacy/account-deletion`       | With a fresh password-authenticated bearer token and `{"confirmation":"DELETE"}` |
| GET `/privacy/account-deletion/status` | Status while authentication is available                                         |

A validated financial payload looks like this.

```json
{
  "estimatedMonthlyIncome": "25000.50",
  "estimatedMonthlyExpenses": null,
  "estimatedSavings": null,
  "estimatedOutstandingDebt": null,
  "currentStep": 4
}
```

Validation errors use status 400 and a correlation header. Typical response follows.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please check the submitted information."
  },
  "requestId": "<uuid>"
}
```

## Phase 2 finance routes

All routes below require a verified bearer token. Posting requests require an `Idempotency-Key` header. Amounts are INR decimal strings and effective dates use `YYYY-MM-DD`. User ownership comes from the verified session.

| Surface        | Methods and paths                                                                                                                                                            |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts       | GET/POST `/accounts`, GET/PATCH/DELETE `/accounts/:id`, POST `/accounts/:id/archive`, `/restore` and `/adjustments`, GET `/accounts/:id/transactions` and `/balance-history` |
| Transactions   | GET/POST `/transactions`, GET/PATCH `/transactions/:id`, POST `/transactions/:id/void` and `/refunds`                                                                        |
| Transfers      | POST `/transfers`, GET `/transfers/:id`                                                                                                                                      |
| Categories     | GET/POST `/categories`, PATCH `/categories/:id`, POST `/categories/:id/archive` and `/categories/suggest`                                                                    |
| Merchant rules | GET/POST `/categorisation-rules`, PATCH/DELETE `/categorisation-rules/:id`                                                                                                   |
| Liabilities    | GET `/liabilities`, GET/PATCH `/liabilities/:id`, GET/POST `/liabilities/:id/repayments`                                                                                     |
| Reports        | GET `/dashboard/overview` and `/analytics/{summary,cash-flow,spending,income,net-worth,merchants,liabilities}`                                                               |

Transaction lists accept `page`, `limit`, `sort`, `accountId`, `categoryId`, `kind`, `search`, `from`, `to`, `min` and `max`. Reports accept `period=current|previous|three|six|year` or an explicit date pair using `from` and `to`. The analytics routes share the same report snapshot. Development OpenAPI documents the request schemas.

To post an expense, send `{"kind":"expense","accountId":"<uuid>","amount":"250.50","date":"2026-12-01","merchant":"Example shop"}` to `/transactions`. Refunds target the original expense. Loan repayments require an explicit principal and interest split, and optional fees must reconcile to the payment amount.

## Statement imports

These authenticated routes sit under `/api/v1/imports`. `GET /` lists import history. `POST /` takes `{ accountId, name, content }` with base64 file bytes in `content` and a decoded limit of 2 MiB. `GET /:id/status` reports state and revision. `GET /:id` returns the paginated review data, duplicates, decisions and reconciliation. The detail subroutes `transactions`, `duplicates`, `reconciliation`, `confirmation-preview` and `reversal-preview` return the same detail representation.

Include `revision` in each mutation. Send `POST /:id/mapping`, `/password` or `/retry` to reprocess. Set individual decisions with `PATCH /:id/transactions/:rowId` or submit IDs and a common decision to `POST /:id/transactions/bulk-review`. `POST /:id/confirm` accepts `confirmed: true` and, if needed, `acknowledge: true`. `POST /:id/reverse` accepts `confirmed: true`. Both require an `Idempotency-Key` header. Use `POST /:id/cancel` to cancel a draft or `DELETE /:id/document` to purge the retained bytes. See the [workflow guide](financial-ingestion.md).

### Phase 4.1 ingestion API

The confirmation preview route now returns decision counts, current ledger reconciliation and a projected next batch with a token. Pass `previewToken` in the confirmation body to require revalidation. Successful confirmation returns `posted`, `linked`, `remaining` and `complete`. After a partial commit, the import uses the `posting` state. Fetch the current revision and authorize the next batch explicitly.

A row can be `linked` by passing `linkedJournalId`, or skipped with decision `duplicate`. `correction` records reviewed date, amount, direction or description separately from extraction. OCR review requires `verifiedExtraction: true` for approvals and links. Transaction details expose statement provenance for newly posted and pre-existing linked transactions.

## Companion deterministic reader

`GET /api/v1/companion/status` returns the deployment switch and the caller's Companion consent flags. `POST /api/v1/companion/read` accepts a supported `intent` and `period`. It requires the deployment switch and both explicit consent records. The request has no owner, account, SQL or provider fields. Financial responses come from the existing analytics service. Statement coverage returns state counts. The default deployment switch is off.

## Companion education, streaming and history

`POST /api/v1/companion/education` accepts one predefined education topic. The endpoint requires the user’s explicit Companion and provider-assisted education consents, and rechecks them before returning. The provider chooses a presentation style from a fixed set. FINORA renders its curated educational text locally. The signed FastAPI request contains the topic key and request identifier.

`POST /api/companion` is the same-origin browser stream. It emits a progress event followed by a validated result or a sanitized error. The underlying read endpoint supports paired date boundaries and exact account or spending names when the corresponding intent is used. Relative-period comparison reports monetary deltas, percentage changes and percentage-point changes separately.

`GET /api/v1/companion/conversations` lists saved financial conversations. `GET /api/v1/companion/conversations/:id` and `DELETE /api/v1/companion/conversations/:id` read and delete a caller-owned conversation. History is optional. Send a UUID `requestKey` to save a read when the history consent is granted, with an optional `conversationId` to continue a saved conversation. Revoking history deletes saved records. Saved turns retain the intent, applicable selection and verified response.
