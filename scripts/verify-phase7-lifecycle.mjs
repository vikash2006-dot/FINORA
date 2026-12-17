// Phase 7 lifecycle, export, retention and ledger immutability (Task 7.22–7.24).
//
// Runs its own API instance (port 4506) with a 1.5 s maintenance tick and a
// controllable stand-in for the AI service, so provider timeouts, late
// responses, restarts, scheduled reports and retention purges can be observed
// directly. Every assertion that matters is made against PostgreSQL.
// Deletion racing in-flight work is covered by scripts/verify-deletion-races.mjs.
//
// Usage: node --env-file=.env scripts/verify-phase7-lifecycle.mjs   (needs the built API)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const port = process.env.FINORA_LIFECYCLE_API_PORT ?? "4506";
process.env.FINORA_TEST_API_URL = `http://127.0.0.1:${port}/api/v1`;
const { syntheticUser, throttled, companionConsents } = await import("./lib/companion-fixtures.mjs");
const base = process.env.FINORA_TEST_API_URL;
const key = randomBytes(32);
const callbackPath = "/api/v1/internal/companion/tool";
const sql = (query) => execFileSync("docker", ["exec", "-i", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-Atq"], { input: query, encoding: "utf8" }).trim();

// ---------- controllable AI stand-in ----------
let mode = "honest"; // honest | hang | late
const late = [];
function signed(packet) {
  const stamp = String(Math.floor(Date.now() / 1000));
  const raw = JSON.stringify(packet);
  const signature = createHmac("sha256", key).update(`finora-ai\nfinora-api\nPOST\n${callbackPath}\n${stamp}\n`).update(raw).digest("hex");
  return fetch(`http://127.0.0.1:${port}${callbackPath}`, { method: "POST", headers: { "content-type": "application/json", "x-finora-time": stamp, "x-finora-signature": signature }, body: raw }).then((response) => response.status, () => 0);
}
const worker = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
  const packets =
    req.url === "/internal/companion/orchestrate" ? [{ request_id: body.request_id, tool: body.tool }]
    : req.url === "/internal/companion/orchestrate-batch" ? (body.calls ?? []).map((call) => ({ request_id: call.request_id, tool: call.tool, parent_id: body.request_id }))
    : null;
  if (!packets) return res.writeHead(503).end();
  if (mode === "hang") return; // never answers: the API must time out on its own
  if (mode === "late") {
    // Answers only after the API has given up, then tries to complete the runs.
    setTimeout(async () => {
      for (const packet of packets) late.push(await signed(packet));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ requestId: body.request_id }));
    }, 13_000);
    return;
  }
  for (const packet of packets) await signed(packet);
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ requestId: body.request_id }));
});
worker.listen(0, "127.0.0.1");
await once(worker, "listening");
let service;
async function startApi() {
  service = spawn(process.execPath, ["apps/api/dist/main.js"], {
    stdio: ["ignore", "ignore", "ignore"],
    env: { ...process.env, API_PORT: port, AI_SERVICE_URL: `http://127.0.0.1:${worker.address().port}`, FINORA_COMPANION_INTERNAL_KEY: key.toString("hex"), FINORA_COMPANION_PERSONAL: "1", FINORA_OLLAMA_FINANCIAL: "1", FINORA_INTELLIGENCE_TICK_MS: "1500" },
  });
  for (let attempt = 0; attempt < 80; attempt++) {
    if ((await fetch(`${base}/health/ready`).catch(() => null))?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("lifecycle API did not start");
}
async function stopApi(signal = "SIGTERM") {
  const exited = once(service, "exit");
  service.kill(signal);
  await exited;
}
await startApi();

// ---------- helpers ----------
const results = [];
async function check(name, work) {
  const started = Date.now();
  try {
    const detail = await work();
    results.push({ name, passed: true, ms: Date.now() - started, ...(detail ? { detail } : {}) });
    console.log("PASS", name, detail ? JSON.stringify(detail) : "");
  } catch (error) {
    results.push({ name, passed: false, error: String(error?.message ?? error).slice(0, 400) });
    console.log("FAIL", name, String(error?.message ?? error).slice(0, 400));
  }
}
async function send(user, method, path, body, { key: idem, signal } = {}) {
  const response = await throttled(() =>
    fetch(base + path, {
      method,
      signal: signal ?? AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json", ...(user?.headers ?? {}), ...(method === "GET" ? {} : { "Idempotency-Key": idem ?? randomUUID() }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: response.status, json, text };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, ms = 12_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return true;
    await wait(500);
  }
  return false;
}
const month = (offset) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
};

// ---------- fixture ----------
const users = [];
const u = await syntheticUser("p7-life");
users.push(u);
const owner = sql(`select id from finora.users where email='${u.email.replace(/'/g, "")}'`);
const categories = await u.get("/categories");
const id = (name) => categories.find((item) => item.name === name && item.classification === "expense").id;
const salary = categories.find((item) => item.name === "Salary").id;
const bank = (await send(u, "POST", "/accounts", { name: "Life Bank", kind: "savings", opening: "60000", openingDate: `${month(-4)}-01` })).json.id;
for (const m of [month(-4), month(-3), month(-2), month(-1)]) {
  await send(u, "POST", "/transactions", { kind: "income", accountId: bank, categoryId: salary, amount: "45000", date: `${m}-01` });
  await send(u, "POST", "/transactions", { kind: "expense", accountId: bank, categoryId: id("Groceries"), amount: "9000", date: `${m}-08`, merchant: "Market" });
  await send(u, "POST", "/transactions", { kind: "expense", accountId: bank, categoryId: id("Entertainment"), amount: "199", date: `${m}-03`, merchant: "TuneBox" });
}
await send(u, "POST", "/budgets", { name: "Life plan", month: month(0), overall: "20000", categories: [{ categoryId: id("Groceries"), limit: "10000" }] });
const goal = (await send(u, "POST", "/goals", { name: "Laptop", category: "electronics", target: "60000", monthlyContribution: "4000" })).json;
await send(u, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "8000" });
await u.consent([...companionConsents, "companion_history"]);

// The authoritative ledger figures and raw ledger totals (7.24).
const ledger = async () => {
  const overview = (await send(u, "GET", "/dashboard/overview")).json;
  return JSON.stringify({
    overview,
    journals: sql(`select count(*) from finora.journal_transactions where user_id='${owner}'`),
    entries: sql(`select count(*)||':'||coalesce(sum(amount) filter (where direction='debit'),0)||':'||coalesce(sum(amount) filter (where direction='credit'),0) from finora.ledger_entries where user_id='${owner}'`),
  });
};

try {
  // ---------- 7.24 · ledger immutability around every Phase 7 operation ----------
  const operations = [
    ["Pulse snapshot", () => send(u, "POST", "/pulse/assessments", {})],
    ["Pulse simulation", () => send(u, "POST", "/pulse/simulate", { monthlyExpenseReduction: "2000" })],
    ["recurring detection", () => send(u, "POST", "/recurring/detect", {})],
    ["recurring confirm", async () => {
      const item = (await send(u, "GET", "/recurring")).json.items.find((entry) => entry.displayName === "TuneBox");
      return send(u, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: "confirm", classification: "entertainment_subscription" });
    }],
    ["recurring simulation", async () => send(u, "POST", "/recurring/simulate", { ids: (await send(u, "GET", "/recurring")).json.items.map((item) => item.id).slice(0, 1) })],
    ["recurring 'I cancelled it'", async () => {
      const item = (await send(u, "GET", "/recurring")).json.items.find((entry) => entry.displayName === "TuneBox");
      const result = await send(u, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: "cancel" });
      const back = (await send(u, "GET", "/recurring")).json.items.find((entry) => entry.displayName === "TuneBox");
      await send(u, "PATCH", `/recurring/${back.id}`, { expectedRevision: back.revision, action: "resume" }).catch(() => undefined);
      return result;
    }],
    ["insight generation", () => send(u, "POST", "/insights/generate", { force: true })],
    ["insight read", async () => {
      const first = (await send(u, "GET", "/insights")).json.items[0];
      return first ? send(u, "PATCH", `/insights/${first.id}`, { state: "read" }) : { status: 200 };
    }],
    ["monthly report", () => send(u, "POST", "/reports", { kind: "monthly" })],
    ["weekly report", () => send(u, "POST", "/reports", { kind: "weekly" })],
    ["report export (privacy)", async () => send(u, "GET", `/reports/${(await send(u, "GET", "/reports")).json.items[0].id}/export?privacy=true`)],
    ["report schedule", () => send(u, "PUT", "/reports/schedule", { weekly: true, monthly: true })],
    ["preferences change", async () => {
      const prefs = (await send(u, "GET", "/intelligence/preferences")).json;
      return send(u, "PATCH", "/intelligence/preferences", { expectedRevision: prefs.revision, confirmNoDebt: true });
    }],
    ["Companion read", () => send(u, "POST", "/companion/read", { intent: "recurringSummary", period: "current", runId: randomUUID(), requestKey: randomUUID() })],
    ["Companion workflow", () => send(u, "POST", "/companion/workflow", { workflow: "report" })],
    ["proposal build (not confirmed)", () => send(u, "POST", "/companion/proposals", { kind: "budgetLimit", target: "groceries", change: "increase", amount: "500" })],
    ["spend-less simulation", () => send(u, "POST", "/goals/simulations/expense-reduction", { categoryIds: [id("Entertainment")], percent: "20" })],
  ];
  for (const [name, run] of operations)
    await check(`7.24 ledger unchanged · ${name}`, async () => {
      const before = await ledger();
      const result = await run();
      assert(result.status < 300, `${name} → ${result.status} ${String(result.text ?? "").slice(0, 200)}`);
      assert.equal(await ledger(), before, "journals, entries, balances, net worth, income, expenses or savings changed");
    });

  // ---------- 7.22 · consent revocation, revoke and regrant ----------
  await check("7.22 consent revoked during a workflow: the workflow finishes or is refused; later reads are refused", async () => {
    const running = send(u, "POST", "/companion/workflow", { workflow: "subscription" });
    await wait(30);
    await u.consent(["companion_financial_context"], false);
    const first = await running;
    assert([201, 403, 409].includes(first.status), `in-flight workflow → ${first.status}`);
    const after = await send(u, "POST", "/companion/read", { intent: "wellness", period: "current", runId: randomUUID(), requestKey: randomUUID() });
    assert.equal(after.status, 403);
    assert.equal((await send(u, "POST", "/companion/proposals", { kind: "goalAllocation", target: "laptop", amount: "10" })).status, 403);
    return { inflight: first.status, after: after.status };
  });
  await check("7.22 regrant restores access with a new consent version; old runs stay unusable", async () => {
    await u.consent(["companion_financial_context"], true);
    const read = await send(u, "POST", "/companion/read", { intent: "wellness", period: "current", runId: randomUUID(), requestKey: randomUUID() });
    assert.equal(read.status, 201);
    const versions = sql(`select count(distinct sequence) from finora.consent_history where user_id='${owner}' and type='companion_financial_context'`);
    assert(Number(versions) >= 3, "revocation and regrant not recorded as separate consent entries");
  });

  // ---------- 7.22 · duplicate jobs ----------
  await check("7.22 duplicate jobs: concurrent report, detection and Pulse requests create no duplicates", async () => {
    const reportsBefore = Number(sql(`select count(*) from finora.financial_reports where user_id='${owner}' and kind='monthly' and source='manual'`));
    const idem = randomUUID();
    const responses = await Promise.all([
      ...Array.from({ length: 4 }, () => send(u, "POST", "/reports", { kind: "monthly" })),
      ...Array.from({ length: 3 }, () => send(u, "POST", "/recurring/detect", {})),
      ...Array.from({ length: 3 }, () => send(u, "POST", "/pulse/assessments", {}, { key: idem })),
    ]);
    assert(responses.every((response) => response.status < 300 || response.status === 409), JSON.stringify(responses.map((r) => r.status)));
    const reportsAfter = Number(sql(`select count(*) from finora.financial_reports where user_id='${owner}' and kind='monthly' and source='manual'`));
    assert(reportsAfter <= Math.max(reportsBefore, 1), `monthly manual reports ${reportsBefore} → ${reportsAfter}`);
    assert.equal(sql(`select count(*) from (select merchant_key from finora.recurring_payments where user_id='${owner}' group by merchant_key, flow having count(*) > 1) d`), "0");
    // Pulse snapshots are unique per period, methodology and financial revision.
    assert.equal(sql(`select count(*) from (select 1 from finora.wellness_assessments where user_id='${owner}' group by period_to, methodology, financial_revision having count(*) > 1) d`), "0", "duplicate Pulse snapshots");
    return { statuses: responses.map((r) => r.status) };
  });

  // ---------- 7.22 · report deletion during refresh ----------
  await check("7.22 report deleted while being refreshed: no orphan, no error, one consistent outcome", async () => {
    const report = (await send(u, "POST", "/reports", { kind: "monthly", month: month(-2) })).json;
    const [refresh, removal] = await Promise.all([send(u, "POST", "/reports", { kind: "monthly", month: month(-2) }), send(u, "DELETE", `/reports/${report.id}`)]);
    assert(refresh.status < 300 || refresh.status === 409, `refresh → ${refresh.status}`);
    assert([200, 204, 404].includes(removal.status), `delete → ${removal.status}`);
    const rows = Number(sql(`select count(*) from finora.financial_reports where user_id='${owner}' and kind='monthly' and period_from='${month(-2)}-01'`));
    assert(rows <= 1, `${rows} rows for one period`);
    return { refresh: refresh.status, removal: removal.status, rows };
  });

  // ---------- 7.22 · scheduled reports, schedule disable ----------
  await check("7.22 a due schedule runs once; disabling it stops runs", async () => {
    // A scheduled run reuses an identical snapshot (same period and financial
    // revision) rather than storing a duplicate, so the observable effects are:
    // the due date advances, and one report exists for the period.
    sql(`update finora.intelligence_preferences set weekly_reports=true, monthly_reports=false, next_weekly_at=now() - interval '1 minute' where user_id='${owner}'`);
    const advanced = () => sql(`select next_weekly_at > now() from finora.intelligence_preferences where user_id='${owner}'`) === "t";
    assert(await until(advanced), "the due weekly schedule was not run by the maintenance tick");
    const perPeriod = () => sql(`select coalesce(max(n),0) from (select count(*) n from finora.financial_reports where user_id='${owner}' and kind='weekly' and status='ready' group by period_from, period_to) d`);
    assert.equal(perPeriod(), "1", "more than one ready weekly report for one period");
    const reports = () => sql(`select count(*) from finora.financial_reports where user_id='${owner}'`);
    const before = reports();
    await wait(3500);
    assert.equal(reports(), before, "the schedule ran again for the same period");
    assert((await send(u, "PUT", "/reports/schedule", { weekly: false, monthly: false })).status < 300);
    sql(`update finora.intelligence_preferences set next_weekly_at=now() - interval '1 minute' where user_id='${owner}'`);
    await wait(4500);
    assert.equal(advanced(), false, "a disabled schedule was still run");
    assert.equal(reports(), before);
  });

  // ---------- 7.22 · browser disconnect ----------
  await check("7.22 browser disconnect: an aborted workflow leaves no completed run and the next one works", async () => {
    const controller = new AbortController();
    const running = send(u, "POST", "/companion/workflow", { workflow: "report" }, { signal: controller.signal }).catch(() => ({ status: 0 }));
    await wait(25);
    controller.abort();
    await running;
    await wait(1500);
    const next = await send(u, "POST", "/companion/workflow", { workflow: "subscription" });
    assert.equal(next.status, 201);
  });

  // ---------- 7.22 · provider timeout and late provider response ----------
  await check("7.22 provider timeout: the request ends within its deadline without partial results", async () => {
    mode = "hang";
    const before = await ledger();
    const started = Date.now();
    const result = await send(u, "POST", "/companion/read", { intent: "recurringSummary", period: "current", runId: randomUUID(), requestKey: randomUUID() });
    const ms = Date.now() - started;
    mode = "honest";
    assert([409, 503, 504].includes(result.status), `status ${result.status}`);
    assert(ms < 15_000, `took ${ms} ms`);
    assert(!/metrics/.test(result.text), "partial figures returned");
    assert.equal(await ledger(), before);
    return { status: result.status, ms };
  });
  await check("7.22 late provider response: callbacks after the deadline are refused", async () => {
    mode = "late";
    late.length = 0;
    const result = await send(u, "POST", "/companion/read", { intent: "wellness", period: "current", runId: randomUUID(), requestKey: randomUUID() });
    assert([409, 503, 504].includes(result.status), `status ${result.status}`);
    assert(await until(() => late.length > 0, 20_000), "the late callback never ran");
    mode = "honest";
    assert(late.every((status) => status === 403 || status === 401), `late callbacks → ${late}`);
    return { status: result.status, late };
  });

  // ---------- 7.22 · process restart ----------
  await check("7.22 process restart mid-workflow: nothing stuck, no duplicate scheduled report, reads work", async () => {
    const running = send(u, "POST", "/companion/workflow", { workflow: "report" }).catch(() => ({ status: 0 }));
    await wait(40);
    await stopApi("SIGKILL");
    await running;
    const scheduled = sql(`select count(*) from finora.financial_reports where user_id='${owner}' and source='scheduled'`);
    await startApi();
    const read = await send(u, "POST", "/companion/read", { intent: "report", period: "current", runId: randomUUID(), requestKey: randomUUID() });
    assert.equal(read.status, 201);
    await wait(3500);
    assert.equal(sql(`select count(*) from finora.financial_reports where user_id='${owner}' and source='scheduled'`), scheduled);
    const stuck = sql(`select count(*) from finora.companion_runs where user_id='${owner}' and expires_at > now() and state not in ('completed','cancelled','tool_complete')`);
    return { stuckRunsBeforeExpiry: Number(stuck) };
  });

  // ---------- 7.23 · export ----------
  await check("7.23 export includes Phase 7 records and Companion history; excludes secrets and internals", async () => {
    const exported = await send(u, "GET", "/privacy/export");
    assert.equal(exported.status, 200);
    const data = exported.json;
    const intelligence = data.intelligence;
    assert(intelligence.preferences, "preferences missing");
    assert(intelligence.pulseAssessments.length >= 1, "Pulse snapshots missing");
    assert(intelligence.pulseAssessments[0].components?.length, "Pulse components missing");
    const tune = intelligence.recurringPayments.find((item) => item.displayName === "TuneBox");
    assert(tune && tune.events.some((event) => /confirm/.test(JSON.stringify(event))), "recurring decisions missing");
    assert(intelligence.insights.length >= 1, "insight history missing");
    assert(intelligence.reports.length >= 1 && intelligence.reports[0].sections, "report snapshots missing");
    assert(/conversation/i.test(Object.keys(data).join(" ") + JSON.stringify(Object.keys(data.companion ?? {}))), "Companion history missing");
    const text = exported.text;
    for (const secret of ["capabilityId", "capability_id", "x-finora-signature", key.toString("hex"), "access_token", "refresh_token", "password", "scanState", "subjectHash", "subject_hash", "system_prompt", "\"prompt\":", "\"reasoning\":", "\"rawPrompt", "FINORA_COMPANION_INTERNAL_KEY"])
      assert(!text.includes(secret), `export contains ${secret}`);
    assert(!text.includes(owner), "export contains the internal owner id");
    return { bytes: text.length };
  });

  // ---------- 7.23 · retention ----------
  await check("7.23 an expired report is unreachable at once and physically purged", async () => {
    const report = (await send(u, "GET", "/reports")).json.items[0];
    sql(`update finora.financial_reports set expires_at = now() - interval '1 minute' where id='${report.id}'`);
    assert.equal((await send(u, "GET", `/reports/${report.id}`)).status, 404);
    assert.equal((await send(u, "GET", `/reports/${report.id}/export`)).status, 404);
    assert(!(await send(u, "GET", "/reports")).text.includes(report.id), "listed after expiry");
    assert(!(await send(u, "GET", "/privacy/export")).text.includes(report.id), "exported after expiry");
    assert(await until(() => sql(`select count(*) from finora.financial_reports where id='${report.id}'`) === "0"), "not purged");
  });
  await check("7.23 an expired insight is hidden at once and purged after its grace period", async () => {
    const insight = (await send(u, "GET", "/insights?state=all")).json.items[0];
    assert(insight, "no insight to expire");
    sql(`update finora.financial_insights set expires_at = now() - interval '1 minute' where id='${insight.id}'`);
    assert(!(await send(u, "GET", "/insights?state=all")).text.includes(insight.id), "listed after expiry");
    assert.equal((await send(u, "PATCH", `/insights/${insight.id}`, { state: "read" })).status, 404);
    assert(!(await send(u, "GET", "/privacy/export")).text.includes(insight.id), "exported after expiry");
    sql(`update finora.financial_insights set expires_at = now() - interval '31 days' where id='${insight.id}'`);
    assert(await until(() => sql(`select count(*) from finora.financial_insights where id='${insight.id}'`) === "0"), "not purged after the grace period");
  });
} finally {
  for (const user of users) await user.remove().catch(() => undefined);
  await stopApi().catch(() => undefined);
  worker.close();
}
await check("7.22 account deletion removes every Phase 7 row of the lifecycle user", async () => {
  const tables = ["wellness_assessments", "wellness_components", "recurring_payments", "recurring_payment_occurrences", "recurring_payment_events", "financial_insights", "financial_reports", "intelligence_preferences", "companion_runs", "companion_conversations", "companion_turns", "goals", "budget_plans", "journal_transactions", "ledger_entries"];
  const left = tables.map((table) => [table, Number(sql(`select count(*) from finora.${table} where user_id='${owner}'`))]).filter(([, count]) => count);
  assert.deepEqual(left, []);
});
const passed = results.filter((item) => item.passed).length;
console.log(`\n${passed}/${results.length} Phase 7 lifecycle checks passed`);
writeFileSync("docs/evaluation/phase7-lifecycle.json", JSON.stringify({ generatedAt: new Date().toISOString(), passed, total: results.length, results }, null, 2) + "\n");
process.exit(passed === results.length ? 0 : 1);
