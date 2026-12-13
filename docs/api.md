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
