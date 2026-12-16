#!/usr/bin/env bash
# Runs the dedicated Companion browser workflows (A–M) against the synthetic
# stack from scripts/companion-stack.sh (web 3010, API 4503).
#   FINORA_VERIFY_PROVIDER_FAILURE=1 also runs workflow I; start the stack with
#   OLLAMA_BASE_URL pointing at an unused loopback port first.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
source .env
set +a
export FINORA_TEST_API_URL=http://127.0.0.1:4503/api/v1
export FINORA_TEST_WEB_URL=http://localhost:3010
export FINORA_VERIFY_COMPANION_WORKFLOWS=1
if [[ -z "${PLAYWRIGHT_CHROME_PATH:-}" && -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
  export PLAYWRIGHT_CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
fi
cd apps/web
exec pnpm exec playwright test tests/companion-workflows.spec.ts --workers="${FINORA_WORKERS:-3}" "$@"
