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
