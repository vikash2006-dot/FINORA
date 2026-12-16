#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export FINORA_OLLAMA_FINANCIAL="${FINORA_VERIFY_LOCAL_MODEL:-0}"
export FINORA_COMPANION_INTERNAL_KEY="$(openssl rand -hex 32)"
logs="$(mktemp -d /tmp/finora-companion-check.XXXXXX)"
AI_PORT=8503 FINORA_COMPANION_CALLBACK_URL=http://127.0.0.1:4503 FINORA_GEMINI_ENABLED=0 FINORA_OLLAMA_ENABLED="${FINORA_VERIFY_LOCAL_MODEL:-0}" bash scripts/ai-dev.sh >"$logs/ai.log" 2>&1 &
ai_pid=$!
FINORA_COMPANION_PERSONAL=1 API_PORT=4503 AI_SERVICE_URL=http://127.0.0.1:8503 node apps/api/dist/main.js >"$logs/api.log" 2>&1 &
api_pid=$!
trap 'kill "$api_pid" "$ai_pid" 2>/dev/null || true' EXIT
ready() {
  curl -fsS --max-time 2 http://127.0.0.1:4503/api/v1/health/ready >/dev/null 2>&1 &&
    curl -fsS --max-time 2 http://127.0.0.1:8503/ready >/dev/null 2>&1
}
for attempt in {1..15}; do
  if ready; then break; fi
  sleep 1
done
if ! ready; then
  echo "The verification services failed to start. See $logs." >&2
  exit 1
fi
export FINORA_TEST_API_URL=http://127.0.0.1:4503/api/v1
export FINORA_VERIFY_COMPANION=1 FINORA_VERIFY_COMPANION_HISTORY=1 FINORA_VERIFY_SIGNED_COMPANION=1
export FINORA_VERIFY_COMPANION_ENTITIES=1
# The education checks assert deterministic output from disabled providers.
if [[ "${FINORA_VERIFY_LOCAL_MODEL:-0}" == "0" ]]; then
  export FINORA_VERIFY_COMPANION_EDUCATION=1
fi
export FINORA_VERIFY_COMPANION_COMPARISON=1 FINORA_VERIFY_COMPANION_PARTIAL=1 FINORA_VERIFY_RELIABILITY=1
pnpm imports:verify
node --env-file=.env scripts/verify-finance-reference.mjs
