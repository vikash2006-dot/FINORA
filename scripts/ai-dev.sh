#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../services/ai"
# Run the foundation with a minimal environment. It does not need Auth or database credentials.
exec env -i PATH="$PATH" NODE_ENV="${NODE_ENV:-development}" AI_PROVIDER="${AI_PROVIDER:-mock}" \
  .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${AI_PORT:-8000}" --no-access-log
