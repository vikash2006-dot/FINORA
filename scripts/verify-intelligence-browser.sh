#!/usr/bin/env bash
# Runs the Phase 7 Health Score, Insights, recurring, reports and Companion browser workflows (A–Q) against
# the synthetic stack from scripts/companion-stack.sh (web 3010, API 4503).
# Set FINORA_STACK_PERSONAL=1 when the stack runs personalized processing
# (it does by default) to include workflow O (Companion cards).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
source .env
set +a
export FINORA_TEST_API_URL=http://127.0.0.1:4503/api/v1
export FINORA_TEST_WEB_URL=http://localhost:3010
export FINORA_VERIFY_INTELLIGENCE_WORKFLOWS=1
export FINORA_STACK_PERSONAL="${FINORA_STACK_PERSONAL:-1}"
if [[ -z "${PLAYWRIGHT_CHROME_PATH:-}" && -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
  export PLAYWRIGHT_CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
fi
cd apps/web
exec pnpm exec playwright test tests/intelligence-workflows.spec.ts --workers="${FINORA_WORKERS:-3}" "$@"
