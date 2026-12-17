// Account deletion racing in-flight work (Phase 7 entry Gate B, extended for
// Phase 7 records). For each scenario a disposable synthetic user starts a
// burst of owner-scoped writes or reads, the account is deleted while they are
// in flight, and the database is then checked directly: no row for the deleted
// owner (or a re-provisioned owner with the same email) may remain, and late
// requests must not recreate records.
//
// Usage: node --env-file=.env scripts/verify-deletion-races.mjs  (API 4503)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { syntheticUser } from "./lib/companion-fixtures.mjs";

const api = (process.env.FINORA_TEST_API_URL ?? "http://127.0.0.1:4503/api/v1").replace(/\/$/, "");
const sql = (query) =>
  execFileSync("docker", ["exec", "-i", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-Atq"], {
    input: query,
    encoding: "utf8",
  }).trim();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const tables = [
  "ledger_accounts", "journal_transactions", "budget_plans", "budget_revisions", "budget_alerts", "goals",
  "goal_allocation_events", "goal_milestones", "companion_runs", "companion_conversations",
  ...(process.env.FINORA_PHASE7_TABLES === "0"
    ? []
    : ["wellness_assessments", "wellness_components", "recurring_payments", "recurring_payment_occurrences", "recurring_payment_events", "financial_insights", "financial_reports", "intelligence_preferences", "companion_turns"]),
].filter((table) => sql(`select to_regclass('finora.${table}') is not null`) === "t");

function send(user, method, path, body) {
  return fetch(api + path, {
    method,
    headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(
    async (response) => ({ status: response.status }),
    () => ({ status: 0 }),
  );
}

const results = [];
async function scenario(name, prepare, burst) {
  const user = await syntheticUser("race-" + name.replace(/\W+/g, "-").toLowerCase());
  const email = user.email.replace(/'/g, "");
  const owner = sql(`select id from finora.users where email='${email}'`);
  const context = await prepare(user);
  // Requests start first and keep arriving while the deletion runs.
  const inflight = [];
  const stop = Date.now() + 2500;
  const pump = (async () => {
    while (Date.now() < stop) {
      inflight.push(burst(user, context));
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  })();
  await new Promise((resolve) => setTimeout(resolve, 120));
  const deletion = await send(user, "POST", "/privacy/account-deletion", { confirmation: "DELETE" });
  await pump;
  const statuses = await Promise.all(inflight);
  await new Promise((resolve) => setTimeout(resolve, 800));
  const owners = sql(`select id from finora.users where email='${email}'`).split("\n").filter(Boolean);
  const leftovers = Object.fromEntries(
    tables.map((table) => [table, Number(sql(`select count(*) from finora.${table} where user_id = '${owner}'`))]),
  );
  const recreated = owners.length
    ? Object.fromEntries(owners.map((id) => [id, tables.map((table) => Number(sql(`select count(*) from finora.${table} where user_id='${id}'`))).reduce((a, b) => a + b, 0)]))
    : {};
  const passed =
    deletion.status < 300 &&
    owners.length === 0 &&
    Object.values(leftovers).every((count) => count === 0);
  const histogram = statuses.reduce((map, item) => ({ ...map, [item.status]: (map[item.status] ?? 0) + 1 }), {});
  results.push({ name, passed, deletion: deletion.status, requests: statuses.length, statuses: histogram, reprovisioned: owners.length, recreated, leftovers: Object.fromEntries(Object.entries(leftovers).filter(([, count]) => count)) });
  console.log(passed ? "PASS" : "FAIL", name, JSON.stringify(results.at(-1)));
  // Clean up anything a failed scenario recreated, through the database only for synthetic owners.
  for (const id of owners) sql(`delete from finora.users where id='${id}' and email like 'finora-race-%@example.com'`);
}

const categoryId = async (user, name) =>
  (await user.get("/categories")).find((item) => item.name === name && item.classification === "expense").id;
async function funded(user) {
  const bank = (await user.post("/accounts", { name: "Race Bank", kind: "savings", opening: "100000", openingDate: today.slice(0, 8) + "01" })).id;
  const goal = await user.post("/goals", { name: "Race goal", category: "custom", target: "90000" });
  return { bank, goal };
}

await scenario("budget updates", async (user) => {
  const food = await categoryId(user, "Groceries");
  const plan = await user.post("/budgets", { name: "Race", month: today.slice(0, 7), overall: "10000", categories: [{ categoryId: food, limit: "4000" }] });
  return { plan, food, revision: plan.revision };
}, (user, { plan }) => send(user, "PATCH", `/budgets/${plan.id}`, { expectedRevision: plan.revision, name: "Race " + randomUUID().slice(0, 4) }));

await scenario("new budget creation", async (user) => ({ food: await categoryId(user, "Groceries") }),
  (user, { food }) => send(user, "POST", "/budgets", { name: "Late " + randomUUID().slice(0, 6), month: today.slice(0, 7), overall: "5000", categories: [{ categoryId: food, limit: "1000" }], allowOverallocation: true }));

await scenario("goal allocation", funded, (user, { bank, goal }) =>
  send(user, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "10" }));

await scenario("allocation release", async (user) => {
  const context = await funded(user);
  await user.post(`/goals/${context.goal.id}/allocations`, { accountId: context.bank, amount: "5000" });
  return context;
}, (user, { bank, goal }) => send(user, "POST", `/goals/${goal.id}/releases`, { accountId: bank, amount: "1" }));

await scenario("AI planning requests", async (user) => {
  await user.consent(["companion_enabled", "companion_financial_context"]);
  return {};
}, (user) => send(user, "POST", "/companion/read", { intent: "goalFunding", period: "current" }));

await scenario("proposal confirmation (budget simulate then apply)", async (user) => {
  const food = await categoryId(user, "Groceries");
  const plan = await user.post("/budgets", { name: "Proposal", month: today.slice(0, 7), overall: "10000", categories: [{ categoryId: food, limit: "4000" }] });
  return { plan, food };
}, async (user, { plan, food }) => {
  await send(user, "POST", `/budgets/${plan.id}/simulate`, { changes: [{ categoryId: food, kind: "delta", value: "100" }] });
  return send(user, "PATCH", `/budgets/${plan.id}`, { expectedRevision: plan.revision, categories: [{ categoryId: food, limit: "4100" }], overall: "10000" });
});

await scenario("rollover processing (period reads)", async (user) => {
  const food = await categoryId(user, "Groceries");
  const month = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}`;
  const plan = await user.post("/budgets", { name: "Rollover", month, overall: "10000", categories: [{ categoryId: food, limit: "4000", rollover: "signed" }] });
  return { plan };
}, (user, { plan }) => send(user, "GET", `/budgets/${plan.id}/period?month=${today.slice(0, 7)}`));

if (process.env.FINORA_PHASE7_TABLES !== "0") {
  await scenario("Pulse generation", async () => ({}), (user) => send(user, "POST", "/pulse/assessments", {}));
  await scenario("recurring detection", async () => ({}), (user) => send(user, "POST", "/recurring/detect", {}));
  await scenario("insight generation", async () => ({}), (user) => send(user, "POST", "/insights/generate", {}));
  await scenario("report generation", async () => ({}), (user) => send(user, "POST", "/reports", { kind: "monthly" }));
  await scenario("report schedule configuration", async () => ({}), (user) => send(user, "PUT", "/reports/schedule", { weekly: true, monthly: true }));

  // Task 7.22: the remaining Phase 7 operations, each with real records to act on.
  async function intelligence(user) {
    // Opened four months back so the earlier payments fall after the opening date.
    const [y, m] = today.split("-").map(Number);
    const opened = new Date(Date.UTC(y, m - 5, 1)).toISOString().slice(0, 10);
    const bank = (await user.post("/accounts", { name: "Race Bank", kind: "savings", opening: "100000", openingDate: opened })).id;
    await user.post("/goals", { name: "Race goal", category: "custom", target: "90000" });
    const ent = await categoryId(user, "Entertainment");
    for (const offset of [3, 2, 1]) {
      const [y, m] = today.split("-").map(Number);
      const month = new Date(Date.UTC(y, m - 1 - offset, 1)).toISOString().slice(0, 7);
      await user.post("/transactions", { kind: "expense", accountId: bank, categoryId: ent, amount: "299", date: `${month}-05`, merchant: "RaceStream" });
    }
    await user.post("/recurring/detect", {});
    const item = (await user.get("/recurring")).items.find((entry) => entry.displayName === "RaceStream");
    await user.post("/insights/generate", { force: true });
    const report = await user.post("/reports", { kind: "monthly" });
    await user.consent(["companion_enabled", "companion_financial_context", "companion_history"]);
    return { item, report, ent, bank };
  }
  await scenario("recurring decisions (confirm, pause, resume)", intelligence, (user, { item }) =>
    send(user, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: ["confirm", "pause", "resume"][Math.floor(Math.random() * 3)] }));
  await scenario("recurring reduction simulation", intelligence, (user, { item }) => send(user, "POST", "/recurring/simulate", { ids: [item.id] }));
  await scenario("insight read and dismiss", intelligence, async (user) => {
    const list = await fetch(api + "/insights", { headers: user.headers }).then((response) => response.json()).catch(() => ({ items: [] }));
    const first = list.items?.[0];
    return first ? send(user, "PATCH", `/insights/${first.id}`, { state: Math.random() < 0.5 ? "read" : "dismissed" }) : { status: 404 };
  });
  await scenario("report deletion and export", intelligence, (user, { report }) =>
    Math.random() < 0.5 ? send(user, "DELETE", `/reports/${report.id}`) : send(user, "GET", `/reports/${report.id}/export?privacy=true`));
  await scenario("Pulse simulation and comparison", intelligence, (user) => send(user, "POST", "/pulse/simulate", { monthlyExpenseReduction: "1000" }));
  await scenario("Companion workflow", intelligence, (user) => send(user, "POST", "/companion/workflow", { workflow: "subscription" }));
  await scenario("Companion proposal build and confirm", intelligence, async (user, { bank }) => {
    const goals = await fetch(api + "/goals", { headers: user.headers }).then((response) => response.json()).catch(() => ({ goals: [] }));
    const goal = goals.goals?.[0];
    return Math.random() < 0.5 || !goal
      ? send(user, "POST", "/companion/proposals", { kind: "goalAllocation", target: "race goal", amount: "10" })
      : send(user, "POST", "/companion/proposals/confirm", { kind: "goalAllocation", goalId: goal.id, expectedRevision: goal.revision, allocatedBefore: goal.allocated, accountId: bank, amount: "10" });
  });
  await scenario("spend-less simulation with stopped payment", intelligence, (user, { ent, item }) =>
    send(user, "POST", "/goals/simulations/expense-reduction", { categoryIds: [ent], percent: "20", stopRecurringIds: [item.id], overlap: "within_cut" }));
}

const passed = results.filter((item) => item.passed).length;
console.log(JSON.stringify({ suite: "deletion-races", passed, total: results.length }));
assert.equal(passed, results.length);
