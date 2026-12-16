#!/usr/bin/env bash
# Starts a disposable, synthetic-only Companion verification stack on the host:
# FastAPI on 8503, the built NestJS API on 4503 with personalized processing
# enabled for this process only, and Next.js dev on 3010. A fresh random
# internal key is generated per run and never written to disk.
#
#   FINORA_STACK_OLLAMA=1  enables the local loopback Ollama model.
#   FINORA_STACK_WEB=0     skips the web server (API-only evaluation).
#
# Stop with Ctrl-C. The default runtime outside this script stays
# FINORA_COMPANION_PERSONAL=0.
set -euo pipefail
cd "$(dirname "$0")/.."
ollama="${FINORA_STACK_OLLAMA:-0}"
export FINORA_COMPANION_INTERNAL_KEY="$(openssl rand -hex 32)"
logs="$(mktemp -d /tmp/finora-companion-stack.XXXXXX)"
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM

AI_PORT=8503 FINORA_COMPANION_CALLBACK_URL=http://127.0.0.1:4503 \
  FINORA_GEMINI_ENABLED=0 FINORA_OLLAMA_ENABLED="$ollama" \
  FINORA_OLLAMA_FINANCIAL="$ollama" OLLAMA_MODEL="${OLLAMA_MODEL:-llama3.2:latest}" \
  FINORA_OLLAMA_TIMEOUT_SECONDS="${FINORA_OLLAMA_TIMEOUT_SECONDS:-20}" \
  bash scripts/ai-dev.sh >"$logs/ai.log" 2>&1 &
pids+=("$!")
(
  set -a
  source .env
  set +a
  export FINORA_COMPANION_PERSONAL=1 API_PORT=4503 AI_SERVICE_URL=http://127.0.0.1:8503
  export FINORA_OLLAMA_FINANCIAL="$ollama"
  export CORS_ALLOWED_ORIGINS=http://localhost:3010
  exec node apps/api/dist/main.js
) >"$logs/api.log" 2>&1 &
pids+=("$!")
if [[ "${FINORA_STACK_WEB:-1}" == "1" ]]; then
  (
    cd apps/web
    NEXT_PUBLIC_API_URL=http://127.0.0.1:4503/api/v1 \
      NEXT_PUBLIC_APP_URL=http://localhost:3010 \
      exec pnpm exec next dev --port 3010
  ) >"$logs/web.log" 2>&1 &
  pids+=("$!")
fi
for attempt in {1..60}; do
  if curl -fsS --max-time 2 http://127.0.0.1:4503/api/v1/health/ready >/dev/null 2>&1 &&
    curl -fsS --max-time 2 http://127.0.0.1:8503/ready >/dev/null 2>&1; then
    echo "Companion stack ready · API 4503 · AI 8503 · web 3010 · logs $logs"
    break
  fi
  sleep 1
done
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "A Companion stack service stopped. See $logs." >&2
      exit 1
    fi
  done
  sleep 2
done
