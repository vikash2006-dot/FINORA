#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

for attempt in {1..20}; do
  if bash scripts/health.sh >/dev/null 2>&1; then break; fi
  sleep 1
done
bash scripts/health.sh
web_id="$(docker-compose ps -q web)"
test "$(docker inspect --format '{{len .Mounts}}' "$web_id")" = "0"
docker-compose exec -T web test -f /app/apps/web/server.js
docker-compose exec -T statement-worker python -I socket_worker.py --check
worker_id="$(docker-compose ps -q statement-worker)"
docker inspect --format '{{json .HostConfig}}' "$worker_id" | node -e '
const assert = require("node:assert/strict");
const config = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
assert.equal(config.NetworkMode, "none");
assert.equal(config.ReadonlyRootfs, true);
assert(config.CapDrop.includes("ALL"));
assert(config.SecurityOpt.includes("no-new-privileges:true"));
assert.equal(config.Memory, 512 * 1024 * 1024);
assert.equal(config.PidsLimit, 16);
'
test "$(docker inspect --format '{{.Config.User}}' "$worker_id")" = "1000:1000"
node --input-type=module <<'JS'
import assert from "node:assert/strict";
const origin = "http://localhost:3000";
const landing = await fetch(origin);
assert.equal(landing.status, 200);
const html = await landing.text();
const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s<>]+?\.(?:css|js)(?=["'\s<>])/g))];
assert(assets.some((asset) => asset.endsWith(".css")));
assert(assets.some((asset) => asset.endsWith(".js")));
for (const asset of assets) {
  const response = await fetch(new URL(asset, origin));
  assert.equal(response.status, 200, asset);
  assert((await response.arrayBuffer()).byteLength > 0, asset);
}
assert.equal((await fetch(origin + "/templates/finora-statement.csv")).status, 200);
const protectedPage = await fetch(origin + "/dashboard/companion", { redirect: "manual" });
assert.equal(protectedPage.status, 307);
assert.match(protectedPage.headers.get("location"), /\/sign-in/);
JS

export FINORA_VERIFY_CONVERSATION_LIFECYCLE=1 FINORA_VERIFY_EVIDENCE_COVERAGE=1
export FINORA_TEST_API_URL=http://localhost:4000/api/v1
export FINORA_VERIFY_COMPANION=1 FINORA_VERIFY_SIGNED_COMPANION=1 FINORA_VERIFY_COMPANION_HISTORY=1
export FINORA_VERIFY_COMPANION_EDUCATION=1 FINORA_VERIFY_COMPANION_ENTITIES=1
export FINORA_VERIFY_COMPANION_COMPARISON=1 FINORA_VERIFY_COMPANION_PARTIAL=1 FINORA_VERIFY_RELIABILITY=1
pnpm imports:verify
node --env-file=.env scripts/verify-finance-reference.mjs
node --env-file=.env --input-type=module <<'JS'
import { spawnSync } from "node:child_process";
const test = spawnSync("pnpm", ["--filter", "@finora/web", "test", "--workers=2"], {
  stdio: "inherit",
  env: {
    ...process.env,
    FINORA_TEST_WEB_URL: "http://localhost:3000",
    FINORA_TEST_AUTH_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    FINORA_VERIFY_BROWSER_CANCEL: "1",
    FINORA_VERIFY_CONTEXT: "1",
  },
});
process.exit(test.status ?? 1);
JS
