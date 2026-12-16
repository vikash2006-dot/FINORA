# FINORA Phase 4 implementation report

FINORA supports a local statement import workflow from **Statement imports**. Users select an account, upload a supported document, review the extracted rows and reconciliation, resolve possible duplicates, and authorize posting. Posting and reversal use the existing double-entry engine. Draft, duplicate and failed uploads leave the ledger untouched.

## Changes

- The dashboard adds upload, history and paginated review with column mapping, password retry, reconciliation, duplicate links, approval, posting and reversal.
- The NestJS API adds owner-scoped import routes, an encrypted temporary upload, a revisioned review service and posting provenance. The additive Prisma migration creates `StatementImport` and `StatementRow` with owner-scoped foreign keys and deduplication constraints.
- The Python worker parses generic CSV and text PDF. The API Docker image installs the worker's Python PDF dependency. Optional OCR uses host-installed Poppler and Tesseract. CI and production deployment were outside this implementation.
- [Ingestion guide](financial-ingestion.md), [API](api.md), [security](import-security.md), and [benchmark](import-benchmarks.md) document operation and limits.

## Reference statement

The synthetic statement starts at ₹10,000 and lists salary ₹40,000, groceries ₹1,500, transport ₹500, shopping ₹2,000, a ₹3,000 transfer to cash, electricity ₹1,000 and a ₹500 shopping refund. Closing balance is ₹42,500. The CSV and generic text PDF fixtures match on all seven normalised rows. Rasterising the synthetic PDF and passing it through Tesseract also recovered all seven rows, opening, closing and running balances in 876 ms in one local measurement.

| Metric | Expected | Observed |
| --- | ---: | ---: |
| Source debits | ₹8,000 | ₹8,000 |
| Source credits | ₹40,500 | ₹40,500 |
| Difference at closing | ₹0 | ₹0 |
| Bank | ₹42,500 | ₹42,500 |
| Cash wallet | ₹3,000 | ₹3,000 |
| Total assets and net worth | ₹45,500 | ₹45,500 |
| Liabilities | ₹0 | ₹0 |
| Income | ₹40,000 | ₹40,000 |
| Net expenses | ₹4,500 | ₹4,500 |
| Savings | ₹35,500 | ₹35,500 |
| Savings rate | 88.75% | 88.75% |
| Net cash movement | ₹35,500 | ₹35,500 |

Exact re-upload returned the original batch and left balances unchanged. The API scenarios also verified two concurrent confirmations with the same key, rejection of a changed replay, cross-owner access rejection, atomic rollback after an unresolved refund, manual column mapping, candidate detection across overlapping CSV and PDF exports, export without raw documents, purge on posting and reversal. The final ledger audit inspected 61 journals and found zero invalid journals.

The original Phase 2 regression was also replayed with its ₹50,000 opening, ₹40,000 salary, ₹5,000 expense, ₹10,000 cash transfer, ₹3,000 card purchase and repayment, ₹1,00,000 loan proceeds, ₹5,000 repayment split into ₹4,000 principal and ₹1,000 interest, and ₹1,000 refund. All 12 reference outputs matched, including bank ₹1,68,000, net worth ₹82,000, net expenses ₹8,000, and net cash movement ₹1,28,000. The nine journals had nineteen entries with ₹2,17,000 each in debits and credits.

## Reproduce locally

Start Docker Desktop or Colima first. For a new checkout run `pnpm setup`. In an existing checkout, update the Python environment with `services/ai/.venv/bin/python -m pip install -r services/ai/requirements.txt`. Then run the following.

```sh
pnpm dev
```

In a second terminal run the verification.

```sh
pnpm health
pnpm lint
pnpm typecheck
pnpm test
pnpm imports:verify
pnpm imports:benchmark
pnpm finance:reconcile
```

For the authenticated Playwright scenario, load the local `.env` and set `FINORA_TEST_WEB_URL=http://localhost:3000` and `FINORA_TEST_AUTH_KEY="$SUPABASE_PUBLISHABLE_KEY"`. The default Chrome is Playwright's Chromium. Use `PLAYWRIGHT_CHROME_PATH` for a local installation if needed.

## Engineering verification

Lint, type checking, the API production build and the webpack web production build passed. The normal Turbopack production build failed on a local worker-socket permission error in this environment. Eighteen Jest, seventeen Pytest and six Playwright cases passed. The import screen reloads its review after a successful mutation so the next form submits the current revision. The Compose web, API readiness and AI readiness endpoints returned HTTP 200 and the import reference passed against the Compose API.

## Visual verification

The synthetic Chrome run covered upload, mapping, privacy mode, explicit CSV posting, duplicate inspection, text PDF review, widths of 390, 768 and 1,440 pixels, and dark mode. The local screenshot directory is `/Users/vikas/.codex/visualizations/2026/12/13/01a26e0d-9a48-7420-ac7c-9ac22f64d19d/phase-4/`.

| View | File |
| --- | --- |
| Upload and processing | `upload.png`, `processing.png` |
| Mapping and duplicate comparison | `mapping.png`, `duplicate.png` |
| Review and reconciliation | `review.png`, `reconciliation.png` |
| Confirmation and import history | `confirmation.png`, `history.png` |
| Dashboard, mobile and dark theme | `dashboard.png`, `mobile.png`, `dark.png` |

## Limits and Phase 5 readiness

The current implementation covers generic synthetic layouts. Real bank and credit card layout certification, AES-encrypted PDF coverage, multilingual OCR, OCR confidence, broader adversarial-file testing, and production worker isolation remain open. The review workflow caps confirmations at 50 approved rows and has no fuzzy duplicate comparison, link-to-existing decision or separate ledger opening and closing preview. Extraction has been timed in isolation. A larger resource benchmark and broader browser coverage for recovery and assistive technologies remain pending.

The import flow is ready for local evaluation. Full Phase 4 sign-off and Phase 5 readiness remain pending against the original acceptance criteria.
