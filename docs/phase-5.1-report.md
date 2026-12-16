# FINORA Phase 5.1 checkpoint

## Regression and entry gates

The starting workspace already contained uncommitted Phase 4 through Phase 5 changes. Those changes were preserved. The first traced account run timed out during compilation of the email-confirmation route, before reaching the import form. Local service checks found healthy database, API, AI and isolated OCR worker services. The web process stalled during development compilation. Moving its generated cache to another directory also stalled. Stopping the project-owned development watcher, clearing old generated backups, and renaming the active cache within its own directory allowed a clean webpack build and production web startup. A later stalled worker sample showed Tailwind’s native source scanner waiting while reading ignore files. Tailwind is now limited to the frontend source directories, and the bounded build subsequently completed. [Tailwind source scanning](https://tailwindcss.com/docs/detecting-classes-in-source-files)

The existing hydration gate keeps import confirmation controls disabled until the browser can handle the form. The traced account workflow then passed through import confirmation. A parallel run revealed a second race when the test navigated away immediately after clicking Sign out. The test now waits for the actual sign-out redirect before checking that a direct dashboard visit is rejected.

The OCR matrix ran against the restricted worker and covered matching and conflicting rules, archived categories, a corrected unknown merchant, explicit category assignment, cross-owner rejection, and mandatory OCR row verification. The six ingestion and ledger references, restart recovery, deletion during posting and ledger reconciliation passed. The latest audit inspected 154 journals and found zero invalid journals.

## Companion implementation

| Requirement | Implementation and evidence |
| --- | --- |
| Read-only ledger results | Authorized NestJS reader reuses FINORA analytics. The original Phase 2 fixture matched all twelve values through Companion reads, with the original nine journals and nineteen entries. The imported statement returned ₹45,500 net worth and 88.75% savings. |
| Private evidence servicing | FastAPI validates HMAC-signed, time-bound, single-use packets. NestJS originates owner and scope, checks consent before retrieving evidence, then checks eligibility again before returning or storing it. The private presenter supplies evidence IDs. NestJS keeps the original exact figures and accepts only the expected identifiers. |
| Provider integration | Gemini and Ollama REST adapters support bounded structured output and sanitized failure handling. Tests used mocked Gemini and Ollama responses. The installed local `llama3.2:latest` returned a valid constrained result on a fixed public prompt. A separate opt-in allows an enabled provider to choose the presentation style for a predefined public education topic. The app supplies all displayed educational text from its local catalogue. The education path sends neither question text nor personal evidence to the provider. The opted-in education API was also exercised with the live loopback Ollama model. |
| History | Separate opt-in. Up to 25 active conversations, 50 turns each, expiring 30 days after creation. The service saves typed intent, requested period and the verified result, while original question wording stays in the tab. Synthetic API tests verified same-key replay, foreign-owner rejection, export and consent revocation purge. |
| Streaming and cancellation | The same-origin browser route emits a progress event and a verified result or sanitized error. The browser can abort the stream and discard a late response. A NestJS response-destruction check before saving reduces late writes. |
| Evaluation | 60 deterministic routing cases passed, covering English and selected Hindi/Hinglish phrases, educational routing, follow-ups and rejected unsupported requests. This suite evaluates routing and does not substitute for the requested full financial and provider evaluation. |
| Build and test evidence | Final API and webpack production builds, 18 Jest tests, 37 Pytest tests and all nine authenticated Playwright tests passed. The account workflow also passed independently after the sign-out readiness fix. The latest Compose build, web, API and AI readiness, unsigned private-route rejection, isolated worker health and the reference import all passed. |

The local Ollama model POST took 3.36 seconds for one public synthetic probe. A resumed signed deterministic ledger read took 22 ms end to end. The public education request through the opted-in local Ollama service recorded a 3.09-second model POST. These are individual local observations on Apple M2, not latency targets.

## Reproduce

```sh
pnpm db:migrate
pnpm dev
pnpm health
pnpm lint
pnpm typecheck
pnpm build
pnpm test
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/evaluate-companion.mjs
FINORA_VERIFY_ENTRY_GATES=1 FINORA_VERIFY_RELIABILITY=1 pnpm imports:verify
pnpm imports:verify-recovery
node --env-file=.env scripts/verify-finance-reference.mjs
pnpm finance:reconcile
```

For the OCR matrix, point `FINORA_TEST_API_URL` at a local OCR-enabled API connected to the isolated worker and run `FINORA_VERIFY_CATEGORIES=1 FINORA_VERIFY_OCR_PDF=services/ai/tests/fixtures/reference-scan.pdf pnpm imports:verify`. The synthetic scanned fixture contains the same transactions as the text reference.

After an API build, `bash scripts/verify-companion-local.sh` launches the temporary loopback pair and runs the signed checks. The comparison fixture independently verified ₹10,000, ₹3,000 and ₹7,000 changes in income, expenses and savings, with changes of 33.33%, 25.00% and 38.89%. The savings-rate change was 2.50 percentage points. A separate partial-import fixture reported 50 committed rows and 70 approved rows waiting, ₹9,500 balance and ₹500 in newly posted expenses. After continuation it reported 120 committed rows, no approved rows waiting, ₹8,800 balance and ₹1,200 in posted expenses. Exact merchant and account lookups were also verified.

For the private protocol, supply the same dedicated 64-character hexadecimal `FINORA_COMPANION_INTERNAL_KEY` to NestJS and FastAPI. Rotate it by updating both services and restarting them together. Replay tracking is per FastAPI process, so a multi-replica deployment needs shared replay state. Personal mode defaults off. On a separate loopback synthetic API with `FINORA_COMPANION_PERSONAL=1`, run the following.

```sh
FINORA_TEST_API_URL=http://localhost:4503/api/v1 FINORA_VERIFY_COMPANION=1 FINORA_VERIFY_COMPANION_HISTORY=1 FINORA_VERIFY_SIGNED_COMPANION=1 pnpm imports:verify
FINORA_TEST_API_URL=http://localhost:4503/api/v1 FINORA_VERIFY_COMPANION=1 node --env-file=.env scripts/verify-finance-reference.mjs
```

To test Gemini, set `FINORA_GEMINI_ENABLED=1`, `GEMINI_MODEL` and a server-only `GEMINI_API_KEY`. To test Ollama, serve it on loopback with an installed local model, then set `FINORA_OLLAMA_ENABLED=1` and `OLLAMA_MODEL`. Start FastAPI with the shared key and provider settings in its environment, then use `node scripts/companion-probe.mjs gemini` or `node scripts/companion-probe.mjs ollama` from an environment with the same key. The probe only sends a fixed public topic. Personal provider eligibility remains disabled. [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output) · [Ollama chat API](https://docs.ollama.com/api/chat)

Mobile screenshot: `/Users/vikas/.codex/visualizations/2026/12/13/01a26e0d-9a48-7420-ac7c-9ac22f64d19d/phase-5.1-mobile.png`.

## Remaining work

Live Gemini verification requires an API key. The adapters process approved public education topic keys and fixed public probes, with deterministic fallback. Signed callbacks for an expanded tool registry, broader multilingual and date resolution, and a full reference and hallucination evaluation remain pending. History saves canonical financial turns. Broader conversation editing, regeneration and retention verification remain open. The application streams validated events rather than provider tokens. End-to-end cancellation races, authenticated successful streaming in the browser as a separate fixture, and complete visualization coverage remain open.

The main development stack retains the personalized deployment switch off. Phase 5.1 acceptance and Phase 6 readiness remain open.
