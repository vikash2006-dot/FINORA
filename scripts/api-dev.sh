#!/usr/bin/env bash
set -euo pipefail
prisma generate
tsc
tsc --watch --preserveWatchOutput &
compiler=$!
node --watch dist/main.js &
server=$!
trap 'kill "$compiler" "$server" 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM
wait "$server"
