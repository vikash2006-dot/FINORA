// Phase 6 goal and planning verification against a running local FINORA API,
// with disposable synthetic users only: References D–J, ledger immutability,
// idempotency, concurrency and owner isolation.
import assert from "node:assert/strict";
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
async function send(user, method, path, body, key) {
  const response = await throttled(() =>
    fetch(user.api + path, {
      method,
      signal: AbortSignal.timeout(30000),
      headers: {
        "content-type": "application/json",
        ...user.headers,
        ...(key === null ? {} : { "Idempotency-Key": key ?? randomUUID() }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const shift = (offset) => {
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
};
const future = (years) => String(Number(today.slice(0, 4)) + years) + today.slice(4);
const users = [];
const ledger = async (user) => {
  const accounts = await user.get("/accounts");
  const page = await user.get("/transactions?page=1&limit=100");
  return JSON.stringify({
    accounts: accounts.map((item) => [item.id, item.balance]).sort(),
    journals: (page.items ?? page).map((item) => item.id).sort(),
  });
};

try {
  const owner = await syntheticUser("goals");
  users.push(owner);
  const bank = (await owner.post("/accounts", { name: "Goal Bank", kind: "savings", opening: "50000", openingDate: shift(-1) })).id;
  const card = (await owner.post("/accounts", { name: "Goal Card", kind: "credit_card", opening: "0", openingDate: shift(-1), metadata: { creditLimit: "10000" } })).id;
  const worthBefore = (await owner.get("/dashboard/overview?period=current")).netWorth;
  const ledgerBefore = await ledger(owner);
  let laptop;
  let emergency;

  await check("D: allocations, rejection and release", async () => {
    laptop = (await send(owner, "POST", "/goals", { name: "Laptop", category: "electronics", target: "80000", monthlyContribution: "5000" })).body;
    emergency = (
      await send(owner, "POST", "/goals", {
        name: "Emergency fund",
        category: "emergency",
        priority: "high",
        emergency: { essentialMonthly: "15000", coverageMonths: 6, source: "entered" },
      })
    ).body;
    assert.equal(emergency.target, "90000.00");
    const allocate = (goal, amount, key) => send(owner, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount }, key);
    assert.equal((await allocate(laptop, "20000")).status, 201);
    assert.equal((await allocate(emergency, "15000")).status, 201);
    const list = await owner.get("/goals");
    assert.deepEqual(
      [list.funding.totals.allocated, list.funding.totals.unallocated],
      ["35000.00", "15000.00"],
    );
    const view = list.goals.find((item) => item.id === laptop.id);
    assert.deepEqual([view.progress, view.remaining], ["25.00", "60000.00"]);
    assert.equal(list.goals.find((item) => item.id === emergency.id).remaining, "75000.00");
    const rejected = await allocate(laptop, "20000");
    assert.equal(rejected.status, 409);
    const released = await send(owner, "POST", `/goals/${laptop.id}/releases`, { accountId: bank, amount: "5000" });
    assert.equal(released.status, 201);
    const after = await owner.get("/goals");
    assert.equal(after.goals.find((item) => item.id === laptop.id).allocated, "15000.00");
    assert.deepEqual([after.funding.totals.allocated, after.funding.totals.unallocated], ["30000.00", "20000.00"]);
    assert.deepEqual(
      (await owner.get(`/goals/${laptop.id}`)).milestones.map((item) => item.threshold),
      [25],
      "milestones are never removed by a release",
    );
  });

  await check("Allocations never change the ledger or net worth", async () => {
    assert.equal(await ledger(owner), ledgerBefore);
    const worthAfter = (await owner.get("/dashboard/overview?period=current")).netWorth;
    assert.equal(worthAfter, worthBefore);
  });

  await check("Only liquid accounts fund goals", async () => {
    const result = await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: card, amount: "100" });
    assert.equal(result.status, 400);
  });

  await check("J: idempotent replay and modified payload", async () => {
    const key = randomUUID();
    const first = await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: bank, amount: "1000" }, key);
    const replay = await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: bank, amount: "1000" }, key);
    assert.equal(first.status, 201);
    assert.equal(replay.body.eventId, first.body.eventId);
    const changed = await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: bank, amount: "2000" }, key);
    assert.equal(changed.status, 409);
    assert.equal((await owner.get(`/goals/${laptop.id}`)).allocated, "16000.00");
    await send(owner, "POST", `/goals/${laptop.id}/releases`, { accountId: bank, amount: "1000" });
  });

  await check("E: expense creates a shortfall without auto-release", async () => {
    // Balance 50000 with 35000 reserved, then a 20000 expense.
    await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: bank, amount: "5000" });
    const groceries = (await owner.get("/categories")).find((item) => item.name === "Groceries").id;
    await owner.post("/transactions", { kind: "expense", accountId: bank, categoryId: groceries, amount: "20000", date: today });
    const list = await owner.get("/goals");
    const account = list.funding.accounts.find((item) => item.id === bank);
    assert.deepEqual(
      [account.balance, account.allocated, account.shortfall, account.unallocated],
      ["30000.00", "35000.00", "5000.00", "0.00"],
    );
    assert.equal(list.goals.find((item) => item.id === laptop.id).allocated, "20000.00");
    assert.equal(list.goals.find((item) => item.id === laptop.id).fundingShortfall, true);
    const blocked = await send(owner, "POST", `/goals/${emergency.id}/allocations`, { accountId: bank, amount: "1" });
    assert.equal(blocked.status, 409);
  });

  await check("F: goal plan from the live API", async () => {
    const goal = (
      await send(owner, "POST", "/goals", { name: "Plan F", category: "savings", target: "80000", monthlyContribution: "5000", targetDate: future(1) })
    ).body;
    const income = (await owner.get("/categories")).find((item) => item.name === "Salary").id;
    await owner.post("/transactions", { kind: "income", accountId: bank, categoryId: income, amount: "30000", date: today });
    const allocated = await send(owner, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "25000" });
    assert.equal(allocated.status, 201, JSON.stringify(allocated.body));
    const view = allocated.body.goal;
    assert.deepEqual([view.remaining, view.progress, view.plan.contributionsNeeded], ["55000.00", "31.25", 11]);
    assert.deepEqual(allocated.body.newMilestones, [25]);
    const none = await send(owner, "PATCH", `/goals/${goal.id}`, { expectedRevision: view.revision, monthlyContribution: null });
    assert.equal(none.body.plan.estimatedCompletion, null);
    assert.equal(none.body.plan.contributionsNeeded, null);
    await send(owner, "POST", `/goals/${goal.id}/close`, { expectedRevision: none.body.revision, status: "cancelled", releaseAllocations: true });
  });

  await check("G: emergency fund coverage", async () => {
    const detail = await owner.get(`/goals/${emergency.id}`);
    const income = (await owner.get("/categories")).find((item) => item.name === "Salary").id;
    await owner.post("/transactions", { kind: "income", accountId: bank, categoryId: income, amount: "15000", date: today });
    const top = await send(owner, "POST", `/goals/${emergency.id}/allocations`, { accountId: bank, amount: "15000" });
    assert.equal(top.status, 201, JSON.stringify(top.body));
    const edit = await send(owner, "PATCH", `/goals/${emergency.id}`, { expectedRevision: detail.revision, monthlyContribution: "5000" });
    const view = edit.body;
    assert.deepEqual(
      [view.target, view.allocated, view.remaining, view.progress, view.emergency.coverage, view.plan.contributionsNeeded],
      ["90000.00", "30000.00", "60000.00", "33.33", "2.00", 12],
    );
    const duplicate = await send(owner, "POST", "/goals", {
      name: "Second fund",
      category: "emergency",
      emergency: { essentialMonthly: "1000", coverageMonths: 3, source: "entered" },
    });
    assert.equal(duplicate.status, 409);
  });

  await check("I: multi-goal capacity", async () => {
    const education = (await send(owner, "POST", "/goals", { name: "Education", category: "education", target: "50000" })).body;
    const body = (amount) => ({
      capacity: "10000",
      contributions: [
        { goalId: emergency.id, amount: "4000" },
        { goalId: laptop.id, amount: "3000" },
        { goalId: education.id, amount },
      ],
    });
    const fits = await send(owner, "POST", "/goals/simulations/capacity", body("3000"), null);
    assert.deepEqual([fits.body.unallocated, fits.body.exceedsCapacity], ["0.00", false]);
    const over = await send(owner, "POST", "/goals/simulations/capacity", body("5000"), null);
    assert.deepEqual([over.body.total, over.body.shortfall, over.body.exceedsCapacity], ["12000.00", "2000.00", true]);
  });

  await check("Projection assumes no returns", async () => {
    const result = await send(owner, "POST", "/goals/simulations/projection", { initial: "10000", monthly: "5000", months: 12, target: "80000" }, null);
    assert.deepEqual([result.body.final, result.body.reachesTarget, result.body.monthsToTarget], ["70000.00", false, 14]);
  });

  await check("Lifecycle and stale edits", async () => {
    const goal = await owner.get(`/goals/${laptop.id}`);
    const stale = await send(owner, "PATCH", `/goals/${laptop.id}`, { expectedRevision: goal.revision + 5, name: "x" });
    assert.equal(stale.status, 409);
    const early = await send(owner, "PATCH", `/goals/${laptop.id}`, { expectedRevision: goal.revision, status: "completed" });
    assert.equal(early.status, 409);
    const paused = await send(owner, "PATCH", `/goals/${laptop.id}`, { expectedRevision: goal.revision, status: "paused" });
    assert.equal(paused.body.status, "paused");
    const blocked = await send(owner, "POST", `/goals/${laptop.id}/allocations`, { accountId: bank, amount: "1" });
    assert.equal(blocked.status, 409);
    const resumed = await send(owner, "PATCH", `/goals/${laptop.id}`, { expectedRevision: paused.body.revision, status: "active" });
    assert.equal(resumed.body.status, "active");
  });

  // Reference J: two concurrent 7000 allocations against 10000 available.
  const racer = await syntheticUser("goals-race");
  users.push(racer);
  await check("J: concurrent allocations never over-allocate", async () => {
    const account = (await racer.post("/accounts", { name: "Race Bank", kind: "savings", opening: "10000", openingDate: shift(0) })).id;
    const goals = [];
    for (const name of ["Race A", "Race B"])
      goals.push((await send(racer, "POST", "/goals", { name, category: "custom", target: "50000" })).body);
    const outcomes = await Promise.all(
      goals.map((goal) => send(racer, "POST", `/goals/${goal.id}/allocations`, { accountId: account, amount: "7000" })),
    );
    assert.deepEqual(outcomes.map((item) => item.status).sort(), [201, 409]);
    const list = await racer.get("/goals");
    assert.deepEqual([list.funding.totals.allocated, list.funding.totals.unallocated], ["7000.00", "3000.00"]);
    // Concurrent releases of the same reservation: only one can succeed.
    const holder = goals[outcomes.findIndex((item) => item.status === 201)];
    const releases = await Promise.all(
      [1, 2].map(() => send(racer, "POST", `/goals/${holder.id}/releases`, { accountId: account, amount: "7000" })),
    );
    assert.deepEqual(releases.map((item) => item.status).sort(), [201, 409]);
    assert.equal((await racer.get("/goals")).funding.totals.allocated, "0.00");
  });

  await check("Owner isolation", async () => {
    for (const [method, path, body] of [
      ["GET", `/goals/${laptop.id}`],
      ["PATCH", `/goals/${laptop.id}`, { expectedRevision: 1, name: "Taken" }],
      ["POST", `/goals/${laptop.id}/releases`, { accountId: bank, amount: "1" }],
      ["POST", `/goals/${laptop.id}/close`, { expectedRevision: 1, status: "archived", releaseAllocations: true }],
    ]) {
      const result = await send(racer, method, path, body);
      assert.equal(result.status, 404, `${method} ${path} → ${result.status}`);
    }
    const own = (await send(racer, "POST", "/goals", { name: "Mine", category: "custom", target: "100" })).body;
    const foreign = await send(racer, "POST", `/goals/${own.id}/allocations`, { accountId: bank, amount: "1" });
    assert.equal(foreign.status, 400, "another owner's account cannot fund a goal");
    const capacity = await send(racer, "POST", "/goals/simulations/capacity", { capacity: "1", contributions: [{ goalId: laptop.id, amount: "1" }] }, null);
    assert.equal(capacity.status, 400);
  });

  await check("Closing releases reservations only after confirmation", async () => {
    const missing = await send(owner, "POST", `/goals/${laptop.id}/close`, { expectedRevision: 1, status: "archived" });
    assert.equal(missing.status, 400);
    const goal = await owner.get(`/goals/${laptop.id}`);
    const closed = await send(owner, "POST", `/goals/${laptop.id}/close`, { expectedRevision: goal.revision, status: "archived", releaseAllocations: true });
    assert.equal(closed.body.allocated, "0.00");
    assert.equal(closed.body.status, "archived");
  });
  const historian = await syntheticUser("goals-history");
  users.push(historian);
  await check("H: expense reduction and suggestions from three complete months", async () => {
    const account = (await historian.post("/accounts", { name: "History Bank", kind: "savings", opening: "90000", openingDate: shift(-3) })).id;
    const categories = await historian.get("/categories");
    const id = (name) => categories.find((item) => item.name === name && item.classification === "expense").id;
    for (const offset of [-3, -2, -1]) {
      const date = shift(offset).slice(0, 8) + "12";
      await historian.post("/transactions", { kind: "expense", accountId: account, categoryId: id("Shopping"), amount: "5000", date });
      await historian.post("/transactions", { kind: "expense", accountId: account, categoryId: id("Rent"), amount: String(9000 + offset * -100), date });
    }
    const reduction = await send(historian, "POST", "/goals/simulations/expense-reduction", { categoryIds: [id("Shopping"), id("Shopping")], percent: "20", lookbackMonths: 3 }, null);
    assert.equal(reduction.status, 201, JSON.stringify(reduction.body));
    assert.deepEqual([reduction.body.monthlySaving, reduction.body.annualSaving], ["1000.00", "12000.00"]);
    const suggestions = await historian.get("/budgets/suggestions?months=3");
    assert.equal(suggestions.status, "suggested");
    const shopping = suggestions.categories.find((item) => item.name === "Shopping");
    assert.deepEqual([shopping.median, shopping.suggested], ["5000.00", "5000.00"]);
    const rent = suggestions.categories.find((item) => item.name === "Rent");
    assert.deepEqual([rent.median, rent.suggested], ["9200.00", "9200.00"]);
    const essentials = await send(historian, "POST", "/goals/simulations/emergency-essentials", { categoryIds: [id("Rent")], lookbackMonths: 3, coverageMonths: 6 }, null);
    assert.deepEqual([essentials.body.essentialMonthly, essentials.body.target], ["9200.00", "55200.00"]);
    const thin = await send(historian, "POST", "/goals/simulations/expense-reduction", { categoryIds: [id("Shopping")], percent: "20", lookbackMonths: 12 }, null);
    assert.equal(thin.body.status, "estimated", "inactive months are excluded, not counted as zero");
    assert.equal(thin.body.monthlySaving, "1000.00");
  });
} finally {
  for (const user of users) await user.remove().catch(() => undefined);
}

const passed = results.filter((item) => item.passed).length;
console.log(JSON.stringify({ suite: "goals", passed, total: results.length }));
process.exitCode = passed === results.length ? 0 : 1;
