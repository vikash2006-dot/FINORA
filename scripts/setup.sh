#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for command in node pnpm docker; do
  command -v "$command" >/dev/null || { echo "Missing $command. See docs/development.md."; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Start Docker Desktop or Colima before setup."; exit 1; }
python_command="${FINORA_PYTHON:-python3.13}"
command -v "$python_command" >/dev/null || { echo "Install Python 3.13 or set FINORA_PYTHON to a compatible interpreter."; exit 1; }
pnpm install --frozen-lockfile
"$python_command" -m venv services/ai/.venv
services/ai/.venv/bin/pip install -r services/ai/requirements.txt
pnpm exec supabase status -o json >/dev/null 2>&1 || pnpm exec supabase start
node scripts/configure-local.mjs
pnpm db:migrate
