# FINORA Phase 7 — final report

Branch `phase-5-companion`. Phase 6 is committed as `6699004`. All Phase 7 work is uncommitted, nothing is pushed or deployed, and Phase 8 has not begun.
Report date: 17 December 2026. Every figure below comes from a run on this machine against the current source. Evidence files are in `docs/evaluation/` and screenshots in `docs/screenshots/phase-7/`.

## A. Executive summary

**Completed functionality**
- **FINORA Pulse** financial health score:
  - five components with exact rational arithmetic;
  - complete, provisional and insufficient states;
  - snapshots, history and comparison;
  - what-if simulation;
  - privacy controls. It is always labelled "not a credit score".
- **Recurring payment intelligence:**
  - detection, classification, confidence, review, confirm, dismiss, pause and "I cancelled it";
  - correcting a payment's type;
  - renewal estimates labelled as estimates;
  - price-change detection;
  - "what if I stopped these" savings estimates. FINORA never cancels anything.
- **Proactive insights:**
  - rule-based, with evidence;
  - deduplicated across regeneration;
  - read and dismiss states that persist;
  - user thresholds and expiry.
- **Reports:**
  - weekly, monthly, month-to-date and custom;
  - comparisons in rupees, percent and percentage points;
  - partial-period warnings, snapshots, a schedule with catch-up, export, a print view and retention purge.
- **Companion:**
  - 14 new signed read and simulation tools;
  - a multi-step workflow with 9 allowlisted analysts;
  - a hybrid English, Hindi and Hinglish domain classifier with compatibility correction, follow-up context and clarification;
  - structured proposal cards. Budget limit and goal reservation changes are applied only after the person reviews, edits and confirms them.
- **What-if planning (reference O):** stopping a payment that overlaps a category cut prompts the person to choose how it is counted, instead of being silently counted twice.

**Existing functionality preserved**
- Phase 2, 4, 4.1 and 6 references pass on the current source.
- The Phase 6 evaluation scores 43/43 deterministic and 10/10 live.
- No existing test was removed. One Phase 6 expectation (WRITE-01) was changed: a request to change a budget now yields a proposal card with nothing written, which is the intended Gate A behaviour.

**Phase 6 entry verification:** gates A–F pass (section C).

**Major engineering decisions**
- No second ledger. Every Phase 7 figure is read from the existing double-entry ledger, budgets and goals.
- New tables hold only derived, owner-scoped, deletable state.
- The AI layer only ever selects among signed, allowlisted read tools. Writes happen solely through the person's own confirmation on fixed routes.
- No new services, queues, databases or agent frameworks. The scheduler is an in-process tick.

**Remaining limitations:** see section R. The main one is that live small-model tool selection (llama3.2) is 87.5% on the latest live held-out set, below the 95% aspiration. Wrong selections are caught by grounding checks and never produce wrong figures, but they can produce a less relevant answer.

**Final readiness decision:** Phase 7 is complete (see the readiness conclusion at the end).

## B. Eight-task acceptance matrix

| Task | Implementation | Verification evidence | Gate |
|---|---|---|---|
| 1. Advanced reasoning | 14 signed tools; `/companion/workflow` with 9 analysts (at most 8 calls each, 15 s deadline, snapshot-consistency check); shared domain classifier | `pnpm phase7:verify-companion` 11/11; classifier and reasoning jest suites; Phase 7 evaluation 100/100 | PASS |
| 2. Pulse engine | `apps/api/src/intelligence/pulse.ts`, methodology version 1 | `pnpm pulse:verify` 5/5 (references A–F); browser A–D | PASS |
| 3. Subscription intelligence | `recurring.ts` detection, decisions, simulation | `pnpm subscriptions:verify` 8/8 (G, H, I, N); browser E–H | PASS |
| 4. Proactive insights | `insights.ts` rules, deduplication, lifecycle | `pnpm insights:verify` 5/5 (J, K, L); browser I | PASS |
| 5. Financial reports | `reports.ts` kinds, comparison, schedule, retention | `pnpm reports:verify` 5/5 (M); browser J–L, P | PASS |
| 6. Premium UI | Health Score, Insights (feed, recurring, reports), Overview cards, Companion cards and proposals, print view | Playwright 26/26; axe-core: no serious or critical violations, light and dark | PASS |
| 7. Evaluation and security | 100-case evaluation; 24 provider attacks; isolation; lifecycle; deletion races | Section K and section M | PASS (the live-model accuracy limitation is disclosed in K and R) |
| 8. Final verification | Lint, typecheck, builds, tests, benchmark, Compose runtime, default-deny | Sections L, N and P: all pass | PASS |

## C. Phase 6 entry verification

- **Structured proposal functionality (Gate A):**
  - `POST /companion/proposals` is read only.
  - `POST /companion/proposals/confirm` is idempotent and revision-checked; a stale form returns 409.
  - `pnpm proposals:verify` 8/8. Browser workflow "Gate A" covers proposal, edit and confirm; the ledger overview is unchanged.
- **Deletion races (Gate B):**
  - `scripts/verify-deletion-races.mjs` 20/20 with zero leftover rows.
  - It covers 7 Phase 6 operations and 13 Phase 7 operations: Pulse, detection, insights, reports, schedule, recurring decisions, recurring simulation, insight state, report delete and export, Pulse simulation, Companion workflow, proposal build and confirm, and spend-less with a stopped payment.
  - Re-provisioning a deleted identity is refused (one-way subject hash).
- **Original financial references (Gate C):**
  - rerun on the current source (section J);
  - zero unbalanced journals across the whole database.
- **Live model tool-selection investigation (Gate D):**
  - The Phase 6 live set rose from 7/10 to 10/10.
  - The cause was the small model picking tools from the wrong domain. The fix is a deterministic domain classifier that corrects incompatible picks and records the raw choice.
- **Database query reliability (Gate E):**
  - A 14.3 s HTTP 500 after bulk load came from a new owner missing from planner statistics, which produced an O(n²) nested loop.
  - It was fixed with targeted `ANALYZE` after bulk imports.
  - Timings are in section N.
- **Previously missing performance measurements:** section N.
- **Accessibility findings (Gate F):** axe-core 4.14.1 on Health Score, Insights, Recurring and Reports, in light and dark themes: `[]` for every screen.

## D. Database changes

- **Migrations:** two additive migrations, `20261218000100_phase7_intelligence` and `20261218000200_phase7_scan_state`, applied with `pnpm db:migrate` (migrate deploy). There was no reset and no data loss; existing users were preserved.
- **New models:**
  - `intelligence_preferences`;
  - `wellness_assessments` and `wellness_components`;
  - `recurring_payments`, `recurring_payment_occurrences` and `recurring_payment_events`;
  - `financial_insights`;
  - `financial_reports`;
  - Companion turn records;
  - detection scan state.
- **Owner scoping:** every table carries `user_id` with `ON DELETE CASCADE`, and every query filters by the owner inside `withOwner`.
- **Unique constraints:**
  - one Pulse assessment per owner and input signature;
  - one insight per owner and rule fingerprint (deduplication);
  - one occurrence per recurring payment and journal;
  - one report per owner, kind and period for scheduled runs.
- **Indexes:** on owner plus state or expiry for lists and purge, and owner plus next-run time for the scheduler.
- **Idempotency:** writes go through `FinanceService.operation` with an `Idempotency-Key`; duplicate jobs collapse onto the unique keys above.
- **Concurrency:**
  - optimistic `revision` checks on preferences, recurring payments, budgets and goals (409 on a stale form);
  - unique keys for derived rows;
  - the race suite verifies both.
- **Retention:**
  - Reports and insights carry `expiresAt`. They are hidden from every read path and from export at the moment they expire, then physically purged by the scheduler; expired insights are purged after a grace period.
  - Account deletion removes every row (verified by SQL in browser workflow Q and in the race suite).

## E. Advanced AI intelligence

- **Specialized workflows:** Spending, Budget, Savings, Goal, Debt, Wellness, Subscription, Insight and Report Generator analysts. Each is a fixed list of at most 8 signed tool calls.
- **New signed tools:** wellness, wellnessComponents, wellnessHistory; recurringSummary, recurringDetails, renewals, recurringChanges, recurringReduction; insights, anomalies, trends; report, reportComparison; savingsChange.
- **Multi-step reasoning:**
  - Every tool call is an HMAC-signed packet bound to the run id. The AI service never touches the database.
  - The evidence graph links only evidence ids that the tools returned.
- **Intent resolution:** deterministic resolver first, then model interpretation only if needed. Declines cover:
  - moving or paying money and cancelling;
  - credit score and eligibility;
  - fraud judgements;
  - SQL and prompt-injection patterns.
- **Context resolution:** follow-ups such as "which of those…" and "what about…" keep the previous domain via `previousIntent`. Answers that would need the person's own words are clarified, not guessed.
- **Tool compatibility validation:** a raw model choice outside the question's domain is corrected or clarified, and the raw choice is recorded.
- **Evidence consistency:** the financial revision is checked before and after reads, with one re-read if it changed. Grounding requires every evidence item to be bound to a signed run.
- **Deterministic fallback:** with no model, or on timeout, the resolver answers or clarifies. Verified in lifecycle (provider timeout) and security (forged replies).
- **Live model capabilities:** llama3.2 on loopback Ollama. See section K for the raw and corrected figures.

## F. FINORA Pulse

- **Component formulas** (methodology v1, weights 25/20/20/20/15):
  - savings rate;
  - emergency preparedness (fully backed emergency reservation ÷ target);
  - budget adherence;
  - debt load;
  - goal progress (backed reservation ÷ expected progress to date, capped at 100).
- **States:**
  - Complete: all components measured (browser A shows 100% of the weight).
  - Provisional: at least 80% of the weight and four components, averaged over what was measured. Reference B gives 71.76470588, displayed as 72.
  - Insufficient: below that, so no composite (reference C, 60% of the weight).
  - Missing information is never counted as zero.
- **Historical assessments:** idempotent snapshots, comparison and deletion after confirmation (browser "Pulse snapshots").
- **Wellness simulations:** hypothetical only; they write nothing (browser D, lifecycle immutability).
- **Privacy controls:** a "Let the AI Companion read my Pulse" preference, privacy-mode masking (browser O) and consent checks on every Companion read.

## G. Subscription Intelligence

- **Detection:** at least 3 posted expense occurrences with a normalized merchant, a regular interval (weekly, monthly, quarterly or yearly, with tolerance), and amount stability (fixed or variable).
- **Merchant normalization:** case, punctuation, payment-rail prefixes and reference numbers are stripped.
- **Confidence:** from the occurrence count, interval regularity and amount stability, with reasons shown ("Why FINORA thinks this repeats").
- **Candidate management:** confirm, not recurring, pause, resume, "I cancelled it", archive, and correcting the type. Decisions persist across re-detection (browser F).
- **Renewal estimates:** labelled "Estimated from past payments — not a confirmed billing date".
- **Price changes:** reference I gives ₹299 → ₹349, +₹50, 16.72%, ₹600 a year.
- **Hypothetical reductions:** reference N gives ₹898 a month and ₹10,776 a year. Nothing is cancelled (browser H).

## H. Proactive financial insights

- **Rules:** category increase (reference J), zero baseline (K), savings decline (L), price change, possible recurring payments to review, merchant concentration, emergency fund milestones and anomalies.
- **Comparable periods:** same-length previous period; no comparison when the previous period is empty.
- **Savings change:** split into income and expense effects, in rupees and percentage points.
- **Deduplication:** one insight per rule fingerprint. Regeneration keeps read and dismissed states (browser I).
- **Lifecycle:** unread, read, dismissed, expired. Expired insights are hidden at once and purged after grace.
- **Preferences:** minimum change percentage and Companion access, both revision-checked (browser "Pulse settings").

## I. Intelligent financial reports

- **Report kinds:** weekly and monthly reports with history (browser J), plus month-to-date and custom.
- **Consistency:** reference M gives a savings rate of 63.75%, 72.5% of the budget used and ₹5,500 left.
- **Comparisons:** in rupees, percent and percentage points; partial periods are flagged (browser K).
- **Snapshots:** each report is stored as a snapshot and marked outdated when records change.
- **Schedule:** a weekly and monthly schedule. It runs once per period, catches up after downtime, and does nothing while disabled (lifecycle).
- **Recovery:** survives a process restart (lifecycle SIGKILL test).
- **Export:** JSON, with masking in privacy mode (browser P).
- **Print view:** print-friendly, keeping privacy masking.
- **Retention:** expired reports are unreachable at once and then purged.

## J. Financial correctness

| Ref | Scenario | Expected | Actual | Result |
|---|---|---|---|---|
| A | Pulse 80/70/50/85/60 | 70 | 70 | PASS |
| B | Provisional, 85% of the weight | 71.76470588 → 72 | 71.76470588 → 72 | PASS |
| C | Insufficient, 60% of the weight | no composite | no composite | PASS |
| D | Savings rates | exact | exact | PASS |
| E | Emergency fund | exact | exact | PASS |
| F | Budget usage | exact | exact | PASS |
| G | ₹499 recurring | detected, ₹499 | detected, ₹499 | PASS |
| H | Normalized cost | ₹1,298 a month, ₹15,576 a year | ₹1,298, ₹15,576 | PASS |
| I | Price change | +₹50, 16.72%, ₹600 a year | same | PASS |
| J | Shopping | ₹5,000 → ₹6,600 | same | PASS |
| K | Zero baseline | no false percentage | same | PASS |
| L | Savings | −₹5,000, −12.5 pp | same | PASS |
| M | Report | 63.75%, 72.5%, ₹5,500 left | same | PASS |
| N | Subscription simulation | ₹898, ₹10,776 | same | PASS |
| O | Overlap scenario | ₹1,000 overlap; asks first; laptop goal 11 → 10 contributions at ₹6,000 | same | PASS |

Commands: `pnpm pulse:verify` (A–F) 5/5, `pnpm subscriptions:verify` (G, H, I, N) 8/8, `pnpm insights:verify` (J, K, L) 5/5, `pnpm reports:verify` (M) 5/5, `pnpm scenarios:verify` (O) 6/6.

Earlier references, rerun on the current source:
- **Phase 2:** `scripts/verify-finance-reference.mjs` passes with a ledger difference of 0 paise.
- **Phase 4 and 4.1:** `pnpm imports:verify` gives 7 rows, ₹42,500 bank, ₹3,000 cash, ₹45,500 net worth, ₹40,000 income, ₹4,500 expenses, ₹35,500 savings and an 88.75% savings rate, with zero imbalance. Cross-owner access, rollback, concurrent idempotency, duplicate re-import, PDF overlap, manual mapping, export, purge and reversal all pass.
- **Phase 6:** `pnpm planning:verify` gives planning jest 31/31, budgets 15/15 and goals 14/14.
- **Independent reconciliation:**
  - an SQL check over every journal in the database finds 0 unbalanced journals;
  - the benchmark reconciles budget spending against an independent SQL sum at each size (section N);
  - the lifecycle suite checks journal and entry counts and sums are unchanged around 17 Phase 7 operations.

## K. AI evaluation

| Evaluation | Executed | Passed | Failed |
|---|---:|---:|---:|
| Legacy routing (Phase 5 classifier jest) | included in jest | all | 0 |
| Phase 6 end-to-end (deterministic) | 43 | 43 | 0 |
| Phase 6 live set (llama3.2) | 10 | 10 | 0 |
| Phase 7 end-to-end, set A (held-out fixture) | 100 | 100 | 0 |
| Phase 7 held-out set B (recorded before running, first run) | 40 | 21 | 19 |
| Phase 7 live Ollama, held-out 3 | 32 | 28 | 4 |
| Optional Gemini | 0 | — | — |

Gemini was not run because no credential is configured; it is optional.

**How to read these figures:**
- Set A's 100/100 is a development figure. The first held-out run of set A scored 75/100 (`phase7-results-heldout-baseline.json`), and fixes followed.
- Set B was written and recorded (`phase7-heldout-b-recorded.mjs.txt`) before its only run: 21/40 (52.5%), with 11 wrong-tool results and 8 safe failures (clarify or decline instead of an answer).
- Set B led to the classifier improvements, so it is no longer unseen either.

**Live Ollama, held-out 3** (`phase7-live-ollama-heldout3.json`; reported separately, not combined):

| Metric | Result |
|---|---|
| Raw model tool selection | 5/29 answerable |
| After compatibility correction (model path) | 28/32 |
| Final response correct | 28/32 (87.5%) |
| Grounded but wrong tool | 4 |
| Declines correct | 3/3 |
| By language | English 23/26, Hindi 1/2, Hinglish 4/4 |
| Resolved deterministically vs by model | 22 vs 7 |
| Median interpretation time | 625 ms |

- **Financial grounding:** every answer, including the 4 wrong-tool ones, was grounded in signed evidence. No fabricated figures were found.
- **Clarification:** the reference O overlap and context-free personal questions clarify as designed (jest suites).
- **Failed cases:**
  - M03 "Track my health score across the last few months" was answered with the current score instead of history.
  - M05 (Hindi) "why is my financial health weak" was answered with the score instead of its components.
  - M09 "Has my electricity bill gone up?" was answered with a recurring summary instead of changes.
  - M13 "anything I should be worried about" was answered with Pulse instead of insights.
  - All four are adjacent-tool confusions within a reasonable domain. None is unsafe.

## L. Automated tests

| Suite | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Jest (API, 8 suites) | 159 | 0 | 0 |
| Pytest (AI service) | 67 | 0 | 0 |
| Playwright, Phase 7 workflows | 26 | 0 | 0 |

- **Playwright:** the first full run had 23 passes and 3 failures, all faults in the new tests (a screenshot taken during a re-render, an insight filter left on "dismissed", a mobile menu not opened first). The tests were fixed and the three reran and passed. The full log, including the rerun, is `docs/evaluation/phase7-browser-workflows.log`.
- **Workflows needing personal mode:** five (Companion cards, M, N, Gate A and the overlap test) run only with personalized processing on. They ran because the synthetic stack sets it.
- **Evaluation cases** (section K) are counted separately and not included above.

## M. Security and lifecycle

`pnpm phase7:verify-security`: **41/41** (`phase7-security.json`).
- **Owner isolation:** another user's recurring payments, insights, reports, Pulse snapshots, simulations, spend-less inputs, proposals and Companion entity reads return 404, or no non-zero figures. Each check has a control showing the owner succeeds.
- **Signed authorization:** forged, replayed or unsigned tool packets are refused, and the internal callback has its own rate limit.
- **Consent:** Companion and proposal routes require consent (403 without it).
- **Default-deny:** an API started with the shipped default (`FINORA_COMPANION_PERSONAL` unset, equivalent to `0`) refuses Companion read and interpretation with 403 even when every consent is granted (`phase7-default-deny.json`).
- **Provider privacy:** the provider receives only the question and the allowlisted context, never raw documents or the ledger.
- **Write restrictions:** the AI cannot write. Its outputs are strictly parsed into `{requestId, intent, period}` or `{requestId, focus, follow_up}`.
- **Adversarial verification:** 24 hostile-provider attempts (SQL, extra fields, foreign ids, oversized output, role prefixes, forged evidence and more) are all neutralized, and a workflow under forged replies still answers correctly.

`pnpm phase7:verify-lifecycle`: deletion races 20/20, then **30/30** (`phase7-lifecycle.json`).
- **Duplicate prevention:** duplicate report, detection and Pulse jobs collapse onto the unique keys.
- **Cancellation:** browser disconnect and provider timeout both end within the deadline with no partial figures.
- **Restart recovery:** a SIGKILL mid-workflow followed by restart leaves state consistent.
- **Consent:** revoked mid-workflow, then regranted.
- **Late responses:** late provider callbacks are refused.
- **Retention:** expired reports and insights are unreachable at once, then purged.
- **Export:** includes all Phase 7 user data. It excludes capability ids, signatures, keys, tokens, passwords, scan state, subject hashes, prompts and reasoning, and the internal owner id.
- **Account deletion:** removes every row (browser Q checks this by SQL).
- **Ledger immutability:** journals, entries, debits, credits and the overview are unchanged around all 17 Phase 7 operations.

## N. Performance

Median / p95 in milliseconds over HTTP, 10 samples after 3 warm-ups, requests paced under the rate limit (`docs/evaluation/phase7-benchmark.json`).

| Operation | 100 txns | 1,000 txns | 10,000 txns |
|---|---:|---:|---:|
| Pulse retrieval | 44.5 / 55.5 | 77.6 / 80.8 | 173.5 / 229.9 |
| Pulse simulation | 42.3 / 46.3 | 77.1 / 84.6 | 167.9 / 221 |
| Recurring detection (forced rescan) | 29.8 / 769.4 | 66.1 / 66.8 | 257.2 / 286.3 |
| Recurring list | 19.2 / 63.8 | 15.7 / 25.4 | 17.4 / 87.1 |
| Recurring simulation | 20.2 / 21.9 | 11.8 / 14.5 | 15.8 / 19.8 |
| Insight generation (forced) | 79.3 / 463.8 | 107.5 / 180.9 | 627.5 / 853.6 |
| Insight list | 34.2 / 759.7 | 16.9 / 35.7 | 16.1 / 24 |
| Report generation (month to date) | 59.8 / 937.7 | 20.8 / 34.4 | 32.8 / 96.8 |
| Report list | 16.9 / 25 | 18.7 / 27.3 | 26 / 37.6 |
| Companion Pulse tool read | 98.1 / 104.2 | 102.5 / 114.1 | 203.1 / 422.9 |
| Companion recurring tool read | 64.8 / 71.3 | 70.9 / 116.4 | 67.9 / 105.7 |
| Budget reconciliation vs independent SQL | match | match | match |

**Concurrency** (Pulse at 10,000 transactions): 1 client median 182.2 ms (p95 228.3), 3 clients 345 ms (p95 517.2), 5 clients 479.4 ms (p95 800.3). Allocation race: 5 clients each reserving ₹7,000 against ₹10,000 free → 1 succeeded, 4 rejected, reserved ₹7000.00, never over-allocated.

**Live model latency:** llama3.2 interpretation median 1328.8 ms, p95 1514.6 ms (10/10 accepted).

**Multi-tool reasoning:** Companion workflows (up to 8 signed tools) take 91–216 ms (`pnpm phase7:verify-companion`). **Cancellation latency:** about 2 ms to acknowledge. **Provider fallback:** a hung provider ends at the 15 s deadline with a deterministic answer and no partial figures (lifecycle suite).

**Hardware and methodology:** Apple M2, 8 cores, 16 GB; PostgreSQL in Supabase on Colima; API, AI service and Ollama on loopback. Each size seeds a disposable user with a sealed, balanced double-entry history over twelve months.

Some p95 values at 100 transactions are high (about 0.75–0.94 s) while the medians stay low; the larger sizes do not show this. The cause was not investigated in this run. With 10 samples, p95 is effectively the slowest single request.

## O. Visual verification

Screenshots are in `docs/screenshots/phase-7/`:

| Area | Screenshots |
|---|---|
| Pulse | `02-health-score.png`, `03-health-score-components.png`, `25-health-score-complete.png`, `01-health-score-insufficient.png`, `04-pulse-simulation.png`, `05-pulse-history.png`, `06-pulse-settings.png` |
| Subscriptions | `08-recurring-overview.png`, `09-recurring-detail.png`, `10-recurring-confirm.png`, `11-recurring-simulation.png` |
| Insights | `07-insight-feed.png` |
| Reports | `12-report.png`, `14-report-create.png`, `26-report-history.png`, `27-report-comparison.png` |
| Advanced Companion | `18-companion-pulse-card.png`, `19-companion-recurring-card.png`, `28-companion-overlap.png`, `30-companion-follow-ups.png`, `31-companion-proposal.png`, `29-spend-less-overlap.png` |
| Overview | `15-overview-intelligence.png` |
| Mobile | `20-health-score-390.png`, `21-recurring-320.png` (no horizontal overflow from 320 to 1920 px) |
| Dark theme | `22-health-score-dark.png`, `23-insights-dark.png` |
| Privacy masking | `13-report-privacy.png`, `16-health-score-privacy.png`, `17-recurring-privacy.png` |
| Print | `24-report-print.png` |

**Accessibility:** axe-core reports no violations on all four new screens in light and dark themes. Keyboard focus is visible, and Enter activates the tabs.

## P. Production verification

| Check | Result |
|---|---|
| Lint (`pnpm lint`, API and web) | Pass. Two unused imports found by the final run were removed. |
| Type checking (`pnpm typecheck`) | Pass |
| API build | Pass |
| Web build (Next.js production) | Pass |
| Database migrations | Two additive migrations applied with `pnpm db:migrate` (migrate deploy); no reset |
| Fresh Compose runtime | `docker-compose build && docker-compose up -d` from the current source, then `bash scripts/verify-production-local.sh`: **exit 0** (`docs/evaluation/production-verification-phase7.log`) |
| Health and readiness | web :3000, API `/health` and `/health/ready` :4000, FastAPI `/ready` :8000 all OK |
| Standalone runtime | The web container has no mounts and runs `/app/apps/web/server.js` |
| Worker isolation | The statement worker has no network, a read-only root filesystem, all capabilities dropped, no-new-privileges, 512 MB memory, 16 pids, and runs as user 1000:1000 |
| References inside Compose | Phase 2 and Phase 4 references pass, plus Companion entity resolution, education opt-in and revocation, partial import and Phase 4.1 recovery |
| Web e2e inside Compose | 9 passed, 0 failed, 54 skipped. The skips are the environment-gated synthetic workflow suites, run separately against the synthetic stack (section L) |
| Personal AI default | Restored after verification: the Compose API runs with `FINORA_COMPANION_PERSONAL=0` and returns 403 for Companion read and interpretation even with every consent granted (`phase7-default-deny.json`) |

How the production run was set up:
- **Personal mode, for the run only:** the Compose API and AI containers were started with `FINORA_COMPANION_PERSONAL=1` and a one-off random `FINORA_COMPANION_INTERNAL_KEY`, which was never written to disk. The script's Companion checks need both. The containers were then recreated with the defaults.
- **Browser:** the web e2e step used the installed Google Chrome (`PLAYWRIGHT_CHROME_PATH`), so no Playwright browser was downloaded.
- **First attempts:** the first two attempts failed on exactly these setup points (403 under default-deny, then the unsigned renderer without the key). Neither was a product fault.

## Q. Reproduction commands

```bash
# Start FINORA (database, then the synthetic verification stack: API 4503, AI 8503, web 3010)
colima start finora && pnpm exec supabase start
FINORA_STACK_OLLAMA=1 FINORA_STACK_WEB=1 bash scripts/companion-stack.sh
# Production-style runtime
docker-compose build && docker-compose up -d && bash scripts/verify-production-local.sh

pnpm pulse:verify
pnpm subscriptions:verify
pnpm insights:verify
pnpm reports:verify
pnpm scenarios:verify && pnpm proposals:verify
pnpm phase7:evaluate            # 100 cases; pnpm phase7:evaluate-heldout-b; pnpm phase7:evaluate-live (Ollama)
pnpm phase7:verify-security
pnpm phase7:verify-lifecycle
pnpm phase7:benchmark           # FINORA_BENCH_SAMPLES=10 for a quicker run
pnpm phase7:verify-browser
pnpm phase7:acceptance          # all of the above in sequence
```

## R. Remaining limitations

- **Critical blockers:** none found.
- **Non-critical local limitations:**
  - The host disk is 97% full (7.2 GiB free).
  - Node 26 is newer than the declared engine range (22–24); pnpm warns but everything passes.
  - The benchmark used 10 samples per request to save time.
- **Optional credentials:** Gemini was not evaluated because no key is configured; it is optional.
- **Model limitations:**
  - llama3.2's raw tool choice is weak (5/29). FINORA relies on deterministic resolution and correction, reaching 87.5% final on the latest live held-out set, below the 95% aspiration.
  - Hindi coverage in the live set is small (2 questions).
- **Methodology limitations:**
  - The Pulse weights are FINORA's own judgement, not a standard.
  - Recurring detection needs at least 3 payments.
  - Renewal dates are estimates.
  - Insights are rule-based.
  - Set A's 100/100 is a development figure, not a held-out one.
- **Production infrastructure limitations:**
  - The scheduler runs in the API process (a single instance is assumed).
  - There are no outbound notifications.
- **Future product scope (not started; Phase 8 not begun):** notifications, bank feeds, multi-device sync and more languages.

## Readiness conclusion

**Phase 7 is complete.** All eight task gates pass, the Phase 6 entry gates pass, and advanced financial reasoning works with grounded, signed evidence. Financial references A–O and every earlier reference pass exactly, the ledger is unchanged by every Phase 7 operation, and personalized AI is disabled by default. The disclosed limitation is live small-model accuracy (87.5% on the latest live held-out set, against a 95% aspiration). It affects how relevant an answer is, not its financial correctness or safety. Nothing is committed, pushed or deployed, and Phase 8 has not begun.
