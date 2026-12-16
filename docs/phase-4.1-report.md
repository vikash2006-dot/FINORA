# FINORA Phase 4.1 engineering report

## Executive summary

FINORA now links statement rows to existing transactions, flags likely duplicates with review evidence, matches mirrored transfer and repayment entries, previews ledger impact and confirms large statements in independently atomic batches. Local OCR exposes a conservative confidence signal and requires confirmation of each reviewed row. The Compose document worker is isolated from the API's credentials and network.

## Repository and data changes

Two additive migrations introduce an owner-scoped link from a statement row to an existing journal, additional row decisions, and a partial-posting state. The approved and linked decisions are frozen after the first committed batch. Existing ledger formulas and journal structures are reused. The API added a projection endpoint, match evidence, corrections, a link decision and resumable posting responses. Privacy export includes those decisions while excluding raw bytes and passwords. Transaction details include the provenance of supporting rows. The existing dashboard gained import review, projection and continuation controls.

## Financial verification

| Scenario | Expected and observed |
| --- | --- |
| A · Original Phase 2 | All 12 values matched, including ₹1,68,000 bank, ₹82,000 net worth, ₹8,000 expenses and 80% savings rate. Nine journals and nineteen entries balanced at ₹2,17,000 per side. |
| B · Original Phase 4 | All seven rows matched. ₹42,500 bank, ₹3,000 cash, ₹45,500 net worth, ₹4,500 net expenses, ₹35,500 savings and 88.75% savings rate. Re-upload posted zero new entries. |
| C · Link existing expense | The ₹500 Swiggy expense remained one expense and the linked bank balance stayed ₹9,500 through linking and import reversal. An explicit override for a legitimate second expense changed the balance to ₹9,000. |
| D · Bank transfer | Concurrent, destination-first and previously recorded scenarios each preserved balances of ₹15,000 and ₹10,000. The concurrent loser reported a conflict and the link captured both supporting rows without another movement. |
| E · Card repayment | The bank closed at ₹17,000 and the card at ₹0. One repayment was posted, and the mirrored credit was linked to it. |
| F · Controlled recovery | 50, 100 and 120 posted rows left ₹9,500, ₹9,000 and ₹8,800. An intentional late conflict in batch two preserved batch one and rolled back the rest of that attempt. A same-key replay returned the original result. |

The independent ledger audit inspected 115 local journals and found zero invalid journals. The verification script creates and deletes synthetic test accounts. Its financial-impact preview uses the authoritative posting service in a database savepoint and compares the projected values before committing.

## Security and verification

- Link and review operations enforce owner-scoped queries. A cross-user read returned 404. The ledger validates ownership, valid accounts and balancing independently of the parser.
- RC4, AES-128 and AES-256 synthetic PDFs passed the missing, wrong and correct password tests. Active PDF features, excessive pages, CSV controls and oversized row counts were rejected.
- Compose worker inspection confirmed no network, a read-only root, UID/GID 1000, no capabilities, a 512 MiB memory limit and a 16-process limit. Socket verification extracted seven PDF rows. The isolated OCR run extracted seven rows. The API exposed the confidence signals and rejected both bulk approval and individual approval without explicit verification. The host OCR invocation failed in one test environment, so the isolated worker was used for end-to-end OCR verification.
- Browser checks cover the existing account flow and dedicated fuzzy-link, preview and privacy workflow. The main import review produced zero findings in a scoped axe scan using WCAG 2.0 and 2.1 A and AA rules. Browser accounts use generated data.
- A controlled delayed worker test exercised account deletion during active extraction, recovery after stopping and restarting the API, and ciphertext expiry cleanup. The orphaned parse result could not recreate rows, startup recovery staged exactly one row, and expiry purged the document while preserving review data.
- Compose web, database-backed API, AI and the private worker reached readiness. The original seven-row CSV reference plus matching text PDF, mapping, rollback and reversal passed through the Compose API.
- Lint, strict type checking, 18 Jest tests, 21 Pytest tests and 7 Playwright tests passed. The default root build uses webpack and succeeded for Next.js and NestJS. The earlier Turbopack worker socket permission error is documented in [local development](development.md).

## Performance

Five subprocess runs per fixture on arm64 macOS, Python 3.13.18, including worker startup. The process group peak resident memory reported by the benchmark reached roughly 64 MB during the full sequence including OCR.

| Input | Rows accepted | Median | Maximum |
| --- | ---: | ---: | ---: |
| Small synthetic CSV | 100 | 56 ms | 98 ms |
| Maximum supported synthetic CSV | 1,000 | 57 ms | 64 ms |
| 10,000-row synthetic CSV | 0, rejected at row limit | 63 ms | 64 ms |
| Reference text PDF | 7 | 111 ms | 132 ms |
| One-page English OCR reference | 7 | 514 ms | 575 ms |

The expanded HTTP matrix measured 451 ms for a 50-row projected batch and 879 ms for posting with projection revalidation. The final 115-journal audit took 20 ms in the separate full regression run.

## Visual verification

The synthetic run captured upload, processing, mapping, duplicate inspection, reconciliation, confirmation, history, review, dashboard, mobile and dark views. The browser checked for horizontal overflow at widths of 390, 768 and 1,440 pixels.

Local screenshots are under `/Users/vikas/.codex/visualizations/2026/12/13/01a26e0d-9a48-7420-ac7c-9ac22f64d19d/phase-4.1/`.

## Startup and repeatable verification

With local Supabase running, refresh Python dependencies and add the migrations before starting FINORA.

```sh
services/ai/.venv/bin/python -m pip install -r services/ai/requirements.txt
pnpm db:migrate
pnpm dev
```

```sh
pnpm health
pnpm lint
pnpm typecheck
pnpm build
set -a
source .env
set +a
export FINORA_TEST_WEB_URL=http://localhost:3000
export FINORA_TEST_AUTH_KEY="$SUPABASE_PUBLISHABLE_KEY"
pnpm test
FINORA_VERIFY_RELIABILITY=1 pnpm imports:verify
pnpm imports:benchmark
pnpm imports:verify-recovery
pnpm finance:reconcile
```

## Remaining limitations and Phase 5 readiness

Real bank layout certification, multilingual OCR and hosted infrastructure were deferred. OCR confidence is heuristic, with explicit field verification by the reviewer. The duplicate UI presents one ranked candidate and compares mirrored movements against a journal once it exists. A 10,000-row document is explicitly rejected at the supported 1,000-row staging limit. Additional document layouts, broader assistive-technology testing, and a full per-operation resource matrix remain to be verified. Current evidence supports local evaluation. Full Phase 4.1 sign-off and Phase 5 readiness remain open.
