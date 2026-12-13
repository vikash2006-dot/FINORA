#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -f .env || ! -f apps/web/.env.local || ! -x services/ai/.venv/bin/python ]]; then
  echo "Run pnpm setup before starting FINORA."
  exit 1
fi
pnpm exec supabase status -o json >/dev/null 2>&1 || pnpm exec supabase start
pnpm db:migrate
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM
pnpm --filter @finora/web dev & pids+=("$!")
pnpm --filter @finora/api dev & pids+=("$!")
bash scripts/ai-dev.sh & pids+=("$!")
echo "FINORA web http://localhost:3000 · API http://localhost:4000/api/v1 · AI http://localhost:8000"
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid" || exit $?
      echo "A FINORA service stopped."
      exit 1
    fi
  done
  sleep 1
done
