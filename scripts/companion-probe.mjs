import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";

const provider = process.argv[2];
assert(["gemini", "ollama"].includes(provider), "Choose gemini or ollama.");
const key = process.env.FINORA_COMPANION_INTERNAL_KEY ?? "";
assert(/^[a-f0-9]{64}$/i.test(key), "Set the shared protocol key.");
const origin = new URL(process.env.AI_SERVICE_URL ?? "http://127.0.0.1:8000");
assert(
  ["localhost", "127.0.0.1"].includes(origin.hostname),
  "Probe requires local FastAPI.",
);
const path = "/internal/companion/provider-probe";
const body = JSON.stringify({
  request_id: randomUUID(),
  scope: "probe_public_provider",
  provider,
});
const stamp = Math.floor(Date.now() / 1000).toString();
const signature = createHmac("sha256", Buffer.from(key, "hex"))
  .update(`finora-api\nfinora-ai\nPOST\n${path}\n${stamp}\n`)
  .update(body)
  .digest("hex");
const response = await fetch(new URL(path, origin), {
  method: "POST",
  body,
  redirect: "error",
  signal: AbortSignal.timeout(17_000),
  headers: {
    "content-type": "application/json",
    "x-finora-time": stamp,
    "x-finora-signature": signature,
  },
});
assert.equal(response.status, 200, "The signed probe was rejected.");
console.log(await response.json());
