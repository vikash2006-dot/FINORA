// Phase 6 security verification with disposable synthetic users: export
// coverage, owner isolation, unauthenticated access, Companion write
// boundaries and account-deletion cleanup of every Phase 6 table.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { syntheticUser, throttled } from "./lib/companion-fixtures.mjs";

const results = [];
async function check(name, work) {
  try {
    await work();
    results.push({ name, passed: true });
    console.log("PASS", name);
  } catch (error) {
    results.push({ name, passed: false, error: String(error?.message ?? error) });
    console.log("FAIL", name, error?.message ?? error);
  }
}
const sql = (query) =>
  execFileSync("docker", ["exec", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-Atc", query], { encoding: "utf8" }).trim();
async function send(user, method, path, body, headers = {}) {
  const response = await throttled(() =>
    fetch((user?.api ?? process.env.FINORA_TEST_API_URL ?? "http://127.0.0.1:4503/api/v1") + path, {
      method,
      headers: { "content-type": "application/json", ...(user?.headers ?? {}), "Idempotency-Key": randomUUID(), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}
const tables = ["budget_plans", "budget_revisions", "budget_revision_limits", "budget_alerts", "goals", "goal_allocation_events", "goal_milestones"];

const a = await syntheticUser("p6-sec-a");
const b = await syntheticUser("p6-sec-b");
let removedA = false;
try {
  const categories = await a.get("/categories");
  const shop = categories.find((item) => item.name === "Shopping").id;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const bank = (await a.post("/accounts", { name: "Sec Bank", kind: "savings", opening: "50000", openingDate: today.slice(0, 8) + "01" })).id;
  await a.post("/transactions", { kind: "expense", accountId: bank, categoryId: shop, amount: "4500", date: today });
  const plan = (await send(a, "POST", "/budgets", { name: "Sec plan", month: today.slice(0, 7), overall: "20000", categories: [{ categoryId: shop, limit: "4000" }] })).json;
  await send(a, "GET", "/budgets/current");
  const goal = (await send(a, "POST", "/goals", { name: "Sec goal", category: "custom", target: "40000" })).json;
  await send(a, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "20000" });
  const owner = sql(`select id from finora.users where email = '${a.email.replace(/'/g, "")}'`);

  await check("Export includes budgets and goals without owner identifiers", async () => {
    const data = (await send(a, "GET", "/privacy/export")).json;
    assert.equal(data.planning.budgets.length, 1);
    assert.equal(data.planning.budgets[0].revisions[0].limits.length, 1);
    assert.ok(data.planning.budgets[0].alerts.length >= 1);
    assert.equal(Number(data.planning.goals[0].allocations[0].amount), 20000);
    assert.deepEqual(data.planning.goals[0].milestones.map((item) => item.threshold).sort(), [25, 50]);
    assert.equal(JSON.stringify(data.planning).includes(owner), false);
    assert.equal(JSON.stringify(data.planning).includes('"userId"'), false);
  });

  await check("Another owner cannot read or change budgets, goals or alerts", async () => {
    const alert = (await send(a, "GET", "/budgets/alerts")).json[0];
    for (const [method, path, body] of [
      ["GET", `/budgets/${plan.id}`],
      ["GET", `/budgets/${plan.id}/history`],
      ["PATCH", `/budgets/${plan.id}`, { expectedRevision: plan.revision, name: "x" }],
      ["POST", `/budgets/alerts/${alert.id}`, { action: "dismiss" }],
      ["GET", `/goals/${goal.id}`],
      ["POST", `/goals/${goal.id}/releases`, { accountId: bank, amount: "1" }],
      ["POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "1" }],
    ]) {
      const result = await send(b, method, path, body);
      assert.equal(result.status, 404, `${method} ${path} → ${result.status}`);
    }
    const export_ = (await send(b, "GET", "/privacy/export")).json;
    assert.deepEqual([export_.planning.budgets.length, export_.planning.goals.length], [0, 0]);
  });

  await check("Unauthenticated requests are rejected", async () => {
    for (const path of ["/budgets", "/goals", "/budgets/current", "/goals/funding"]) {
      const result = await send({ headers: {} }, "GET", path);
      assert.equal(result.status, 401, path);
    }
  });

  await check("Companion cannot invoke write operations", async () => {
    for (const intent of ["allocateGoal", "createBudget", "editBudget", "releaseGoal"]) {
      const result = await send(a, "POST", "/companion/read", { intent, period: "current" });
      assert.ok([400, 403].includes(result.status), `${intent} → ${result.status}`);
    }
    const unsigned = await send(null, "POST", "/internal/companion/tool", { tool: "goalProgress" });
    assert.ok([401, 403, 404].includes(unsigned.status), String(unsigned.status));
    const state = sql(`select count(*) from finora.goal_allocation_events where user_id = '${owner}'`);
    assert.equal(state, "1");
  });

  await check("Account deletion removes every Phase 6 row", async () => {
    const before = tables.map((table) => Number(sql(`select count(*) from finora.${table} where user_id = '${owner}'`)));
    assert.ok(before.every((count, index) => count > 0 || tables[index] === "budget_alerts"), JSON.stringify(before));
    await a.remove();
    removedA = true;
    let after = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      after = tables.map((table) => Number(sql(`select count(*) from finora.${table} where user_id = '${owner}'`)));
      if (after.every((count) => count === 0)) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    assert.deepEqual(after, tables.map(() => 0));
  });
} finally {
  if (!removedA) await a.remove().catch(() => undefined);
  await b.remove().catch(() => undefined);
}
const passed = results.filter((item) => item.passed).length;
console.log(JSON.stringify({ suite: "phase6-security", passed, total: results.length }));
process.exitCode = passed === results.length ? 0 : 1;
