// Phase 6 budget verification against a running local FINORA API, using
// disposable synthetic users only. Covers References A, B and C (live), alert
// deduplication, optimistic concurrency, idempotent replay, owner isolation,
// and simulation immutability.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { syntheticUser, throttled } from "./lib/companion-fixtures.mjs";

const results = [];
async function check(name, work) {
  const started = Date.now();
  try {
    await work();
    results.push({ name, passed: true, ms: Date.now() - started });
    console.log("PASS", name);
  } catch (error) {
    results.push({ name, passed: false, error: String(error?.message ?? error) });
    console.log("FAIL", name, error?.message ?? error, error?.body ?? "");
  }
}

/** Sends a request and returns { status, body } without throwing. */
export async function send(user, method, path, body, key) {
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

function months() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const shift = (offset) => {
    const [y, m] = today.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
  };
  return { today, current: shift(0), previous: shift(-1), earlier: shift(-2) };
}

async function setup(user) {
  const categories = await user.get("/categories");
  const category = async (name) => {
    const found = categories.find((item) => item.name === name && item.classification === "expense");
    if (found) return found.id;
    const created = await user.post("/categories", { name, classification: "expense" });
    categories.push(created);
    return created.id;
  };
  const account = async (name, kind, opening, openingDate, extra = {}) =>
    (await user.post("/accounts", { name, kind, opening, openingDate, ...extra })).id;
  const expense = (accountId, categoryId, amount, date, kind = "expense") =>
    user.post("/transactions", { kind, accountId, categoryId, amount, date, merchant: "Synthetic" });
  return { category, account, expense };
}

const { today, current, previous, earlier } = months();
const day = (month, d) => month + "-" + String(d).padStart(2, "0");
const users = [];

try {
  const owner = await syntheticUser("budget");
  users.push(owner);
  const { category, account, expense } = await setup(owner);
  const bank = await account("Budget Bank", "savings", "100000", day(earlier, 1));
  const salary = (await owner.get("/categories")).find((item) => item.name === "Salary").id;
  await owner.post("/transactions", { kind: "income", accountId: bank, categoryId: salary, amount: "60000", date: day(previous, 1) });

  // Reference A in the previous (completed) month.
  const ids = {
    Food: await category("Food"),
    Transport: await category("Transport"),
    Shopping: await category("Shopping"),
    Entertainment: await category("Entertainment"),
    Other: await category("Other expenses"),
  };
  const limits = { Food: "5000", Transport: "3000", Shopping: "4000", Entertainment: "2000", Other: "6000" };
  const spent = { Food: "4200", Transport: "1800", Shopping: "4500", Entertainment: "1200", Other: "2800" };
  for (const [name, amount] of Object.entries(spent)) await expense(bank, ids[name], amount, day(previous, 10));
  let referenceA;
  await check("A: create budget with explicit idempotency key and replay", async () => {
    const key = randomUUID();
    const body = {
      name: "Reference A",
      recurrence: "monthly",
      month: previous,
      overall: "20000",
      categories: Object.entries(limits).map(([name, limit]) => ({ categoryId: ids[name], limit })),
    };
    const first = await send(owner, "POST", "/budgets", body, key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const replay = await send(owner, "POST", "/budgets", body, key);
    assert.equal(replay.body.id, first.body.id);
    const changed = await send(owner, "POST", "/budgets", { ...body, overall: "1" }, key);
    assert.equal(changed.status, 409);
    referenceA = first.body;
    assert.equal((await owner.get("/budgets")).filter((item) => item.name === "Reference A").length, 1);
  });
  await check("A: period figures", async () => {
    const period = await owner.get(`/budgets/${referenceA.id}/period?month=${previous}`);
    assert.equal(period.state, "complete");
    assert.deepEqual(
      {
        spent: period.overall.spent,
        remaining: period.overall.remaining,
        utilization: period.overall.utilization,
        categoryLimits: period.allocation.categoryLimits,
        unallocated: period.allocation.unallocated,
      },
      { spent: "14500.00", remaining: "5500.00", utilization: "72.50", categoryLimits: "20000.00", unallocated: "0.00" },
    );
    const row = (name) => period.categories.find((item) => item.categoryId === ids[name]);
    assert.deepEqual([row("Food").remaining, row("Food").utilization], ["800.00", "84.00"]);
    assert.deepEqual([row("Transport").remaining, row("Transport").utilization], ["1200.00", "60.00"]);
    assert.deepEqual(
      [row("Shopping").remaining, row("Shopping").utilization, row("Shopping").overspent, row("Shopping").status],
      ["-500.00", "112.50", "500.00", "over"],
    );
    assert.deepEqual([row("Entertainment").remaining, row("Entertainment").utilization], ["800.00", "60.00"]);
    assert.equal(row("Other").remaining, "3200.00");
    assert.equal(period.period.start, previous + "-01");
    assert.equal(period.period.end, current + "-01");
    assert.equal(period.pace.dailyAllowance, null);
    assert.equal(period.alerts.length, 0, "completed months create no new alerts");
  });
  await check("A: overallocation requires confirmation", async () => {
    const result = await send(owner, "POST", "/budgets", {
      name: "Overallocated",
      month: current,
      overall: "1000",
      categories: [{ categoryId: ids.Food, limit: "2000" }],
    });
    assert.equal(result.status, 409);
    const allowed = await send(owner, "POST", "/budgets", {
      name: "Overallocated",
      month: current,
      overall: "1000",
      allowOverallocation: true,
      categories: [{ categoryId: ids.Food, limit: "2000" }],
    });
    assert.equal(allowed.status, 201);
    const period = await owner.get(`/budgets/${allowed.body.id}/period?month=${current}`);
    assert.equal(period.allocation.overallocated, "1000.00");
    await send(owner, "POST", `/budgets/${allowed.body.id}/archive`, { expectedRevision: allowed.body.revision });
  });

  // Reference C: rollover across a closed month (earlier → previous).
  await check("C: rollover policies", async () => {
    const travel = await category("Travel");
    await expense(bank, travel, "3800", day(earlier, 12));
    const gifts = await category("Gifts and donations");
    await expense(bank, gifts, "5600", day(earlier, 12));
    const outcome = {};
    for (const policy of ["none", "positive", "signed"]) {
      const plan = (
        await send(owner, "POST", "/budgets", {
          name: "Rollover " + policy,
          month: earlier,
          overall: "20000",
          categories: [
            { categoryId: travel, limit: "5000", rollover: policy },
            { categoryId: gifts, limit: "5000", rollover: policy },
          ],
        })
      ).body;
      const next = await owner.get(`/budgets/${plan.id}/period?month=${previous}`);
      const again = await owner.get(`/budgets/${plan.id}/period?month=${previous}`);
      assert.deepEqual(again.categories, next.categories, "repeated evaluation is stable");
      outcome[policy] = next.categories.map((item) => item.effective);
      await send(owner, "POST", `/budgets/${plan.id}/archive`, { expectedRevision: plan.revision });
    }
    assert.deepEqual(outcome, {
      none: ["5000.00", "5000.00"],
      positive: ["6200.00", "5000.00"],
      signed: ["6200.00", "4400.00"],
    });
  });

  await check("C: late refund recalculates carryover", async () => {
    const health = await category("Healthcare");
    const purchase = await expense(bank, health, "5600", day(earlier, 14));
    const plan = (
      await send(owner, "POST", "/budgets", {
        name: "Late correction",
        month: earlier,
        overall: "5000",
        categories: [{ categoryId: health, limit: "5000", rollover: "positive" }],
      })
    ).body;
    const before = await owner.get(`/budgets/${plan.id}/period?month=${previous}`);
    assert.equal(before.categories[0].carryover, "0.00");
    await owner.post(`/transactions/${purchase.id}/refunds`, { amount: "1000", date: day(earlier, 20) });
    const after = await owner.get(`/budgets/${plan.id}/period?month=${previous}`);
    assert.equal(after.categories[0].carryover, "400.00");
    assert.equal(after.categories[0].effective, "5400.00");
    await send(owner, "POST", `/budgets/${plan.id}/archive`, { expectedRevision: plan.revision });
  });

  // Current month: alerts, edits and concurrency.
  let live;
  await check("Alerts are created once per threshold and deduplicated", async () => {
    const dining = await category("Dining");
    await expense(bank, dining, "900", today);
    live = (
      await send(owner, "POST", "/budgets", {
        name: "Current month",
        month: current,
        overall: "50000",
        categories: [{ categoryId: dining, limit: "1000" }],
      })
    ).body;
    const first = await owner.get(`/budgets/${live.id}/period`);
    const second = await owner.get(`/budgets/${live.id}/period`);
    const kinds = (list) => list.filter((item) => item.categoryId === dining).map((item) => item.kind + ":" + (item.threshold ?? "")).sort();
    assert.deepEqual(kinds(first.alerts), ["threshold:50", "threshold:80"]);
    assert.deepEqual(kinds(second.alerts), kinds(first.alerts));
    await expense(bank, dining, "300", today);
    const third = await owner.get(`/budgets/${live.id}/period`);
    assert.deepEqual(kinds(third.alerts), ["over:", "threshold:100", "threshold:50", "threshold:80"]);
    const alert = third.alerts[0];
    const read = await send(owner, "POST", `/budgets/alerts/${alert.id}`, { action: "dismiss" }, null);
    assert.equal(read.status, 201);
    const unread = await owner.get(`/budgets/alerts?planId=${live.id}&unread=true`);
    assert.equal(unread.some((item) => item.id === alert.id), false);
  });

  await check("Optimistic concurrency: stale and concurrent edits", async () => {
    const plan = await owner.get(`/budgets/${live.id}`);
    const edits = await Promise.all(
      ["60000", "70000"].map((overall) =>
        send(owner, "PATCH", `/budgets/${live.id}`, { expectedRevision: plan.revision, overall }),
      ),
    );
    assert.deepEqual(edits.map((item) => item.status).sort(), [200, 409]);
    const stale = await send(owner, "PATCH", `/budgets/${live.id}`, { expectedRevision: plan.revision, name: "Stale" });
    assert.equal(stale.status, 409);
    const after = await owner.get(`/budgets/${live.id}`);
    assert.equal(after.revision, plan.revision + 1);
    assert.equal(after.revisions.length, 2);
  });

  await check("Edits keep earlier months' configuration", async () => {
    const plan = await owner.get(`/budgets/${referenceA.id}`);
    const edit = await send(owner, "PATCH", `/budgets/${referenceA.id}`, { expectedRevision: plan.revision, overall: "25000" });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const old = await owner.get(`/budgets/${referenceA.id}/period?month=${previous}`);
    assert.equal(old.overall.limit, "20000.00");
    const now = await owner.get(`/budgets/${referenceA.id}/period?month=${current}`);
    assert.equal(now.overall.limit, "25000.00");
    assert.equal(now.configuration.edited, true);
    const past = await send(owner, "PATCH", `/budgets/${referenceA.id}`, {
      expectedRevision: plan.revision + 1,
      overall: "1",
      effectiveMonth: earlier,
    });
    assert.equal(past.status, 400);
  });

  await check("Simulation changes nothing and returns a revision-bound proposal", async () => {
    const before = await owner.get(`/budgets/${referenceA.id}`);
    const simulation = await send(
      owner,
      "POST",
      `/budgets/${referenceA.id}/simulate`,
      { changes: [{ categoryId: ids.Shopping, kind: "percent", value: "-20" }], moves: [{ from: ids.Other, to: ids.Food, amount: "1000" }] },
      null,
    );
    assert.equal(simulation.status, 201, JSON.stringify(simulation.body));
    const shopping = simulation.body.categories.find((item) => item.categoryId === ids.Shopping);
    assert.equal(shopping.proposed, "3200.00");
    assert.equal(simulation.body.categories.find((item) => item.categoryId === ids.Food).proposed, "6000.00");
    assert.equal(simulation.body.proposal.expectedRevision, before.revision);
    assert.deepEqual(await owner.get(`/budgets/${referenceA.id}`), before);
  });

  await check("Pause and archive lifecycle", async () => {
    const plan = await owner.get(`/budgets/${live.id}`);
    const paused = await send(owner, "PATCH", `/budgets/${live.id}`, { expectedRevision: plan.revision, status: "paused" });
    assert.equal(paused.body.status, "paused");
    const archived = await send(owner, "POST", `/budgets/${live.id}/archive`, { expectedRevision: paused.body.revision });
    assert.equal(archived.body.status, "archived");
    const blocked = await send(owner, "PATCH", `/budgets/${live.id}`, { expectedRevision: archived.body.revision, name: "No" });
    assert.equal(blocked.status, 409);
    const history = await owner.get(`/budgets/${live.id}/history?months=3`);
    assert.equal(history.months.at(-1).month, current + "-01");
  });

  await check("Suggestions distinguish missing history", async () => {
    const result = await owner.get("/budgets/suggestions?months=6");
    assert.equal(result.status, "insufficient_history");
    assert.equal(result.basis.monthsWithData, 2);
  });

  await check("Template preview sums exactly to the overall limit", async () => {
    const result = await send(owner, "POST", "/budgets/templates/preview", { template: "student", overall: "25000.01" }, null);
    const total = result.body.categories.reduce((sum, item) => sum + BigInt(item.limit.replace(".", "")), 0n);
    assert.equal(total, 2500001n);
  });

  // Reference B: ledger recognition, in a separate user and month.
  const other = await syntheticUser("budget-b");
  users.push(other);
  await check("B: authoritative expense recognition", async () => {
    const helper = await setup(other);
    const month = previous;
    const date = day(month, 8);
    const bankB = await helper.account("B Bank", "savings", "50000", day(month, 1));
    const card = await helper.account("B Card", "credit_card", "0", day(month, 1), { metadata: { creditLimit: "50000" } });
    const cash = await helper.account("B Cash", "cash", "0", day(month, 1));
    const loan = await helper.account("B Loan", "personal_loan", "0", day(month, 1));
    const food = await helper.category("Food");
    const shopping = await helper.category("Shopping");
    await helper.expense(bankB, food, "1500", date);
    const purchase = await helper.expense(card, shopping, "3000", date, "card_purchase");
    await other.post("/transfers", { date, accountId: bankB, destinationId: cash, amount: "5000" });
    await other.post(`/liabilities/${card}/repayments`, { date, accountId: bankB, amount: "3000" });
    await other.post("/transactions", { kind: "loan_disbursement", accountId: loan, destinationId: bankB, amount: "20000", date });
    await other.post(`/liabilities/${loan}/repayments`, { date, accountId: bankB, amount: "4500", principal: "4000", interest: "500" });
    await other.post(`/transactions/${purchase.id}/refunds`, { amount: "1000", date });
    // An approved statement row that is never confirmed stays out of the ledger.
    const job = await other.post("/imports", {
      accountId: bankB,
      name: "unposted.csv",
      content: Buffer.from(["Date,Description,Debit,Credit", [date, "UNPOSTED SHOPPING", "2000", ""].join(",")].join("\n")).toString("base64"),
    });
    const detail = await other.get("/imports/" + job.id);
    assert.equal(detail.rows.length, 1);
    await other.raw(`/imports/${job.id}/transactions/${detail.rows[0].id}`, "PATCH", {
      revision: detail.revision,
      decision: "approved",
      categoryId: shopping,
    });
    const plan = (
      await send(other, "POST", "/budgets", {
        name: "Reference B",
        month,
        overall: "10000",
        categories: [
          { categoryId: food, limit: "3000" },
          { categoryId: shopping, limit: "3000" },
        ],
      })
    ).body;
    const period = await other.get(`/budgets/${plan.id}/period?month=${month}`);
    const row = (id) => period.categories.find((item) => item.categoryId === id).spent;
    assert.equal(row(food), "1500.00");
    assert.equal(row(shopping), "2000.00");
    assert.deepEqual(period.unbudgeted.map((item) => [item.name, item.spent]), [["Interest", "500.00"]]);
    assert.equal(period.overall.spent, "4000.00");
  });

  await check("Owner isolation", async () => {
    for (const [method, path, body] of [
      ["GET", `/budgets/${referenceA.id}`],
      ["GET", `/budgets/${referenceA.id}/period?month=${previous}`],
      ["GET", `/budgets/${referenceA.id}/history`],
      ["POST", `/budgets/${referenceA.id}/simulate`, {}],
      ["PATCH", `/budgets/${referenceA.id}`, { expectedRevision: 1, name: "Taken" }],
      ["POST", `/budgets/${referenceA.id}/archive`, { expectedRevision: 1 }],
    ]) {
      const result = await send(other, method, path, body);
      assert.equal(result.status, 404, `${method} ${path} → ${result.status}`);
    }
    const otherList = await other.get("/budgets");
    assert.equal(otherList.some((item) => item.id === referenceA.id), false);
    const foreignCategory = await send(other, "POST", "/budgets", {
      name: "Foreign",
      month: current,
      overall: "100",
      categories: [{ categoryId: ids.Food, limit: "50" }],
    });
    assert.equal(foreignCategory.status, 400);
  });

  await check("Validation rejects malformed input", async () => {
    for (const body of [
      { name: "x", month: current, overall: "-1", categories: [] },
      { name: "x", month: current, overall: "1e3", categories: [] },
      { name: "x", month: current + "-01", overall: "1", categories: [] },
      { name: "x", month: current, overall: "1", categories: [], extra: true },
      { name: "x", month: current, overall: "10", categories: [{ categoryId: ids.Food, limit: "1" }, { categoryId: ids.Food, limit: "1" }] },
    ]) {
      const result = await send(owner, "POST", "/budgets", body);
      assert.equal(result.status, 400, JSON.stringify(body));
    }
  });
} finally {
  for (const user of users) await user.remove().catch(() => undefined);
}

const passed = results.filter((item) => item.passed).length;
console.log(JSON.stringify({ suite: "budgets", passed, total: results.length }));
if (process.argv.includes("--json")) console.log(JSON.stringify(results));
process.exitCode = passed === results.length ? 0 : 1;
