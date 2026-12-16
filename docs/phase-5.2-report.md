# FINORA Phase 5.2 acceptance checkpoint

15 December 2026 · Local development and disposable synthetic accounts

## A. Executive summary

Phase 5 remains open. Phase 5.2 adds a signed FastAPI-to-NestJS financial callback, durable request state, owner-scoped cancellation and an opt-in local Ollama presentation mode. Ledger calculations continue to run in the existing NestJS financial engine. Two additive migrations applied to the local database. No commit, push, deployment, database reset or Phase 6 work was performed.

## B. Signed financial tools

| Requirement | Implementation | Verification |
|---|---|---|
| Bound read-only callback | NestJS stores the authenticated owner, validated query, optional conversation, consent sequence, expiry and requested tool. FastAPI receives an opaque run ID and tool name. The callback accepts those two fields and reads the bound arguments from PostgreSQL. | Local signed reference verification and controlled callback harness |
| Integrity and replay | The HMAC covers the exact body, service direction, method, path and timestamp. NestJS uses a constant-time MAC comparison. The single-use state transition is serialized with the owner lock. FastAPI's outbound dispatch replay cache remains bounded and process-local. | Missing credentials, wrong audience, stale timestamp, modified body, extra owner field, wrong tool, unknown run and duplicate callback rejected |
| Owner and consent enforcement | The callback checks the active owner, requested tool and consent sequence. Finalization checks the sequence again under lock, and records request completion with any history write in the same transaction. | Cross-owner cancellation failed. A pre-revocation grant stayed invalid after consent was restored. |
| Evidence authority | NestJS loads its own stored report. It ignores orchestration response values, including fabricated metrics. | The controlled worker supplied a false amount, which never appeared in the authenticated reply. |
| Existing tool coverage | 17 typed read intents across overview, periods, entities, accounts, liabilities and statement quality. | Exact references and existing entity and comparison checks passed. A complete per-tool contract and evidence metadata matrix remains open. |

PostgreSQL callback consumption survives a worker restart while a live grant exists. The restart and multi-replica scenarios were not exercised. Production rollout remains pending.

## C. Provider integration

| Provider | Adapter | Mock tests | Live education | Live synthetic financial |
|---|---|---|---|---|
| Deterministic | Existing financial engine and curated education | Covered | Curated responses | Phase 2 and Phase 4 references passed |
| Ollama | Public education and bounded financial metric highlighting | Valid focus, unknown index, extra claims and incorrect types covered | Phase 5.1 evidence in the prior report | Passed with the installed `llama3.2:latest` over loopback |
| Gemini | Existing approved public education adapter | Structured output and sanitized authentication, quota and availability errors covered | Unverified live | Unverified live |

The live synthetic test used `OLLAMA_NO_CLOUD=1` on a separate loopback port. It verified unchanged ledger values, in-range evidence selection, and deterministic mode before consent and after revocation. A separate HTTP run opted in with an uninstalled model and verified deterministic fallback with identical figures. Local financial presentation requires deployment opt-in, a loopback-configured Ollama, authenticated financial access and a dedicated consent in Settings. Ollama receives the report type and ordered value directions and units. User text, owner ID, labels and exact amounts are omitted from the model prompt. The model supplies one index. FINORA resolves that index against the current evidence IDs and renders its own amount. Failed, unavailable or invalid presentation falls back to the original deterministic result. Model-assisted interpretation, tool selection, contextual reasoning and richer validated plans remain open.

## D. Financial correctness

The nine Phase 2 events used one synthetic account owner and the June 2025 reporting period. The original ₹5,000 bank expense received a ₹1,000 refund. The ₹5,000 loan repayment comprised ₹4,000 principal and ₹1,000 interest.

| Metric | Expected | Observed |
|---|---:|---:|
| Bank balance | ₹1,68,000 | ₹1,68,000 |
| Cash balance | ₹10,000 | ₹10,000 |
| Card liability | ₹0 | ₹0 |
| Loan liability | ₹96,000 | ₹96,000 |
| Total assets | ₹1,78,000 | ₹1,78,000 |
| Total liabilities | ₹96,000 | ₹96,000 |
| Net worth | ₹82,000 | ₹82,000 |
| Income | ₹40,000 | ₹40,000 |
| Net expenses | ₹8,000 | ₹8,000 |
| Savings | ₹32,000 | ₹32,000 |
| Savings rate | 80% | 80% |
| Cash movement excluding opening balances | ₹1,28,000 | ₹1,28,000 |

Nine sealed INR journals and 19 entries reconciled to ₹2,17,000 each for debits and credits, with zero imbalance. The Phase 4 seven-row fixture reproduced ₹42,500 bank, ₹3,000 cash, ₹45,500 net worth, ₹40,000 income, ₹4,500 expenses, ₹35,500 savings and 88.75% savings rate. Comparison checks distinguished currency changes from percentages and percentage points. Partial imports included committed rows only. Linking, mirrored transfers, repayments, concurrent posting idempotency, reversal and interrupted batches passed the existing fixture. Credit utilization without a recorded positive limit remained unavailable. A comprehensive new financial immutability suite remains open.

## E. AI evaluation

The existing deterministic routing suite returned 60/60. These are routing assertions. The new protocol and provider checks exercise grounding and tampering alongside the reference HTTP fixtures. The separate 60-case end-to-end acceptance suite, including date and entity scores and the live provider matrix, remains open.

## F. Conversation and lifecycle

| Area | Status |
|---|---|
| Saved history, temporary use and retention | Prior behavior retained. Live HTTP verification covered same-key replay, owner isolation, history export and revocation. Browser rename, edit and regeneration are open. |
| Cancellation | The browser aborts its fetch and requests owner-scoped cancellation through the same-origin route. NestJS persists cancellation and aborts its active outbound fetch. Reads and writes from a late callback cannot finish a cancelled grant. Completion that already committed can still precede Stop. |
| Expiration | Grants last 25 seconds. Cleanup checks expired grants every 30 seconds. Completed, cancelled and failed runs clear the stored query and evidence. Restart recovery timing needs a dedicated test. |
| Revocation and deletion | Consent sequence changes invalidate earlier reads and finalization. History save and request completion are atomic. Existing owner deletion uses cascading foreign keys. Controlled account deletion and conversation deletion during provider generation still need explicit race tests. |
| Downstream cancellation | Aborting the NestJS fetch prevents its response from being accepted. A remote worker or model may continue until its own deadline. Streaming still emits a loading event and a single validated result. |

## G. Automated tests

| Suite | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Jest | 18 | 0 | 0 |
| Pytest | 42 | 0 | 0 |
| Playwright | 9 | 0 | 0 |

The callback harness is a separate integration run. Pytest includes five added local-plan cases. The mobile Companion browser workflow also verified authenticated financial streaming, the same-origin Stop request and a successful retry. The controlled HTTP harness covered actual server-side cancellation separately.

## H. Performance

Two deterministic reference runs observed net-worth HTTP reads of 63 ms and 44 ms. These individual samples do not establish percentile or concurrency targets. The required 100, 1,000 and 10,000 transaction benchmarks, latency breakdown and cancellation measurements remain open.

## I. Security and privacy

The dedicated tool route excludes Swagger exposure and rejects unsigned requests. Report presentation uses request-bound indexes and rejects extra model output fields. Gemini stays outside the financial path. Ollama deployment approval must include a cloud-disabled local runtime. Prompt-injection adversarial coverage, service restarts, logging inspection, financial immutability and authorization races across all boundaries remain Phase 5 acceptance work.

## J. Visual and accessibility verification

The Companion preserves the established layout and existing private regions. New UI marks a locally assisted presentation and emphasizes an existing ledger metric. Desktop and mobile acceptance screenshots, theme matrix and an accessibility review remain open.

## K. Local verification and handoff

The API build, web and API typechecks, both lint targets and the webpack compilation passed. The Desktop parent repository's ignore file blocked Tailwind's native scanner. A temporary source copy outside that parent completed the build. Its standalone trace omitted files linked from the original dependency tree, so Playwright ran with the existing dependencies using local `next start`. Compose configuration validation passed. Independent standalone packaging and a fresh Compose runtime check remain open.

Run from the repository root on the configured local Supabase stack.

```sh
pnpm db:migrate
pnpm --filter @finora/api build
pnpm typecheck
pnpm test:ai
pnpm --filter @finora/api test
node scripts/evaluate-companion.mjs
bash scripts/verify-companion-local.sh
node --env-file=.env scripts/verify-companion-callbacks.mjs
```

To verify live financial presentation, run the signed reference script with `FINORA_VERIFY_LOCAL_MODEL=1`, `OLLAMA_MODEL=llama3.2:latest` and `OLLAMA_BASE_URL` pointing to the approved loopback runtime. The test checks deterministic mode before opt-in, evidence-backed Ollama presentation after opt-in, and deterministic mode after revocation.

### Remaining acceptance checklist

| Brief sections | Current implementation and test anchor | Remaining work |
|---|---|---|
| 6–10, 59 | Signed route and durable grants in `companion-runs.ts`; bound engine calls in `companion-tools.ts`; controlled HTTP harness passed | Formal per-tool response contracts and durable replay tests through restarts and concurrent replicas |
| 11–15, 60 | `companion-presentation.ts`, FastAPI financial plan, and local provider adapter; live synthetic focus and missing-model fallback passed | Broader local reasoning, provider cooldown and cancellation tracking, approved live Gemini verification |
| 16–24 | `companion-education.ts` and existing read tools; 60 routing assertions and reference HTTP fixtures passed | Full multilingual coverage, richer dates, entity disambiguation, contextual follow-ups and advanced insights |
| 25–30, 62–63 | Bound report storage and strict evidence-index validation; malformed model plans rejected in Pytest; successful browser streaming verified | Complete metric provenance record, claim semantics, adversarial and financial immutability matrix |
| 31–41, 61 | `companion-history.ts` and `companion-runs.ts`; actual owner cancellation, late callback, revoke and regrant passed | Renaming, regeneration, explicit temporary interaction, restart, deletion and expiry races across provider and storage boundaries |
| 42–48, 64–68 | Existing workspace UI and financial cards; 9/9 Playwright with added authenticated streaming and Stop assertions | Dedicated conversation and fallback browser cases, richer charts, full evidence UI, theme and accessibility matrix |
| 49–58, 69 onward | Signed original financial references, reconciliation and routing regressions passed | 60-case end-to-end financial suite, history and concurrency benchmarks, final Compose and deployment verification |

Phase 6 readiness remains blocked by the end-to-end acceptance suite and the unresolved critical intelligence, evidence and lifecycle requirements. Gemini live verification also requires approved credentials.
