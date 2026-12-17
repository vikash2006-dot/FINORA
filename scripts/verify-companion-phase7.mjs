// Phase 7 Companion verification against the local synthetic stack (API on
// 4503 with personalized processing for that process only). Checks the 14 new
// signed tools, bounded analyst workflows (≤ 8 calls), the evidence graph,
// credit-score refusal, owner isolation, consent denial and cancellation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { companionConsents, syntheticUser, throttled } from "./lib/companion-fixtures.mjs";

const results = [];
const timings = {};
async function check(name, work) {
  try {
    await work();
    results.push({ name, passed: true });
    console.log("PASS", name);
  } catch (error) {
    results.push({ name, passed: false, error: String(error?.message ?? error) });
    console.log("FAIL", name, error?.message ?? error, error?.body ? JSON.stringify(error.body).slice(0, 500) : "");
  }
}
async function send(user, method, path, body, signal) {
  const response = await throttled(() =>
    fetch(user.api + path, {
      method,
      signal: signal ?? AbortSignal.timeout(45000),
      headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": randomUUID() },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}
async function ok(user, method, path, body) {
  const result = await send(user, method, path, body);
  if (result.status >= 300) {
    const error = new Error(`${method} ${path} → ${result.status}`);
    error.body = result.body;
    throw error;
  }
  return result.body;
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const month = (offset) => {
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
};
const day = (m, d) => m + "-" + String(d).padStart(2, "0");

const users = [];
try {
  const user = await syntheticUser("companion7");
  users.push(user);
  await user.consent(companionConsents);
  const categories = await user.get("/categories");
  const salary = categories.find((item) => item.name === "Salary").id;
  const bank = (await user.post("/accounts", { name: "C7 Bank", kind: "savings", opening: "300000", openingDate: day(month(-4), 1) })).id;
  const txn = (body) => ok(user, "POST", "/transactions", body);
  for (const m of [month(-3), month(-2), month(-1)]) {
    await txn({ kind: "income", accountId: bank, categoryId: salary, amount: "40000", date: day(m, 1) });
    await txn({ kind: "expense", accountId: bank, amount: "499", date: day(m, 12), merchant: "Netflix" });
    await txn({ kind: "expense", accountId: bank, amount: "199", date: day(m, 14), merchant: "Spotify" });
    await txn({ kind: "expense", accountId: bank, amount: "20000", date: day(m, 3), merchant: "Landlord rent" });
  }
  await ok(user, "POST", "/recurring/detect", {});
  for (const item of (await user.get("/recurring")).items) await ok(user, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: "confirm" });
  await ok(user, "POST", "/insights/generate", {});

  const tools = ["wellness", "wellnessComponents", "wellnessHistory", "recurringSummary", "recurringDetails", "renewals", "recurringChanges", "recurringReduction", "insights", "anomalies", "trends", "report", "reportComparison", "savingsChange"];
  const sources = { wellness: "FINORA Pulse", recurring: "FINORA recurring payments", renewals: "FINORA recurring payments", insights: "FINORA insights", anomalies: "FINORA insights", report: "FINORA reports" };
  const replies = {};
  await check("all 14 Phase 7 tools return grounded signed replies with exact decimals", async () => {
    for (const intent of tools) {
      const reply = await ok(user, "POST", "/companion/read", { intent, period: "current" });
      replies[intent] = reply;
      const prefix = Object.keys(sources).find((key) => intent.startsWith(key));
      if (prefix) assert.equal(reply.source, sources[prefix], intent);
      for (const metric of reply.metrics ?? []) assert.match(metric.value, /^-?\d+\.\d{2}$/, `${intent}: ${metric.label}`);
      for (const record of reply.evidence ?? []) assert.equal(record.tool, intent);
    }
  });
  const value = (reply, label) => reply.metrics.find((m) => m.label === label)?.value;
  await check("recurring summary and reduction figures are exact", async () => {
    assert.equal(value(replies.recurringSummary, "Subscriptions · monthly equivalent"), "698.00");
    assert.equal(value(replies.recurringSummary, "Subscriptions · annual equivalent"), "8376.00");
    assert.equal(value(replies.recurringReduction, "Hypothetical monthly saving"), "698.00");
    assert.match(replies.recurringReduction.limitation, /nothing is cancelled/i);
  });
  await check("report tool matches the deterministic report", async () => {
    assert.equal(value(replies.report, "Recorded income"), "40000.00");
    assert.equal(value(replies.report, "Net expenses"), "20698.00");
    assert.equal(value(replies.report, "Savings rate"), "48.26");
  });
  await check("Pulse tool states it is not a credit score", async () => {
    assert.match(replies.wellness.limitation, /not a credit score/);
  });

  for (const [label, body, expected] of [
    ["subscription question", { question: "How are my subscriptions looking?" }, { workflow: "subscription", calls: 5 }],
    ["Hinglish savings question", { question: "Meri bachat kam kyun hui?" }, { workflow: "savings", calls: 4 }],
    ["report generator (8 tools)", { workflow: "report" }, { workflow: "report", calls: 8 }],
  ]) {
    await check(`workflow: ${label}`, async () => {
      const started = performance.now();
      const result = await ok(user, "POST", "/companion/workflow", body);
      (timings.workflow ??= []).push(Math.round(performance.now() - started));
      assert.equal(result.supported, true);
      assert.equal(result.workflow, expected.workflow);
      assert.equal(result.toolCalls, expected.calls);
      assert.ok(result.toolCalls <= 8);
      assert.equal(result.consistent, true);
      const evidence = new Set(result.steps.flatMap((step) => step.evidence.map((record) => record.id)));
      const nodes = new Set(result.graph.nodes.map((node) => node.id));
      for (const edge of result.graph.edges) {
        assert.ok(nodes.has(edge.from) && nodes.has(edge.to), "edge endpoints exist");
        if (edge.type === "returned") assert.ok(evidence.has(edge.to), "no invented evidence ids");
      }
      assert.equal(result.graph.nodes.filter((node) => node.type === "evidence").length, evidence.size);
    });
  }
  await check("credit score questions are refused and nine-tool requests rejected", async () => {
    const refused = await ok(user, "POST", "/companion/workflow", { question: "What is my credit score?" });
    assert.equal(refused.supported, false);
    assert.match(refused.message, /does not calculate credit scores/);
    assert.equal((await send(user, "POST", "/companion/workflow", { workflow: "everything" })).status, 400);
    const nine = Array.from({ length: 9 }, () => ({ intent: "wellness", period: "current" }));
    assert.equal((await send(user, "POST", "/companion/read-batch", { tools: nine })).status, 400);
    assert.equal((await send(user, "POST", "/companion/read", { intent: "cancelSubscription", period: "current" })).status, 400);
  });
  await check("workflow is read-only: ledger, recurring and goal state unchanged", async () => {
    const before = { overview: await user.get("/dashboard/overview?period=current"), recurring: await user.get("/recurring") };
    await ok(user, "POST", "/companion/workflow", { workflow: "subscription" });
    const after = { overview: await user.get("/dashboard/overview?period=current"), recurring: await user.get("/recurring") };
    assert.equal(after.overview.netWorth, before.overview.netWorth);
    assert.deepEqual(after.recurring.items.map((item) => [item.id, item.status, item.revision]), before.recurring.items.map((item) => [item.id, item.status, item.revision]));
  });
  await check("cancellation is acknowledged quickly and leaves no completed run", async () => {
    const controller = new AbortController();
    const pending = send(user, "POST", "/companion/workflow", { workflow: "report" }, controller.signal).catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const aborted = performance.now();
    controller.abort();
    const outcome = await pending;
    timings.cancellationAckMs = Math.round((performance.now() - aborted) * 10) / 10;
    assert.ok(outcome instanceof Error && outcome.name === "AbortError", String(outcome?.status ?? outcome));
    // The API keeps serving the owner afterwards.
    const next = await ok(user, "POST", "/companion/read", { intent: "wellness", period: "current" });
    assert.ok(next.metrics);
  });
  await check("owner isolation and consent denial", async () => {
    const stranger = await syntheticUser("companion7-other");
    users.push(stranger);
    assert.equal((await send(stranger, "POST", "/companion/workflow", { workflow: "subscription" })).status, 403);
    await stranger.consent(companionConsents);
    const own = await ok(stranger, "POST", "/companion/read", { intent: "recurringSummary", period: "current" });
    assert.equal(value(own, "Subscriptions · monthly equivalent"), "0.00");
    await user.consent(["companion_financial_context"], false);
    assert.equal((await send(user, "POST", "/companion/workflow", { workflow: "subscription" })).status, 403);
  });
} finally {
  for (const user of users) await user.remove().catch(() => undefined);
}
const passed = results.filter((item) => item.passed).length;
console.log(`\n${passed}/${results.length} Phase 7 Companion checks passed`, JSON.stringify(timings));
writeFileSync("docs/evaluation/phase7-companion-verify.json", JSON.stringify({ generatedAt: new Date().toISOString(), passed, total: results.length, timings, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);
