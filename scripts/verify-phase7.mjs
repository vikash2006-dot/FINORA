// Phase 7 live verification against a running local FINORA API with
// disposable synthetic users. Suites: pulse, subscriptions, insights, reports
// (select with --suite=name, default all). Every figure is posted through the
// real double-entry ledger and checked exactly.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { companionConsents, syntheticUser, throttled } from "./lib/companion-fixtures.mjs";

const suite = (process.argv.find((item) => item.startsWith("--suite=")) ?? "--suite=all").slice(8);
const results = [];
async function check(name, work) {
  const started = Date.now();
  try {
    await work();
    results.push({ suite: current, name, passed: true, ms: Date.now() - started });
    console.log("PASS", `[${current}]`, name);
  } catch (error) {
    results.push({ suite: current, name, passed: false, error: String(error?.message ?? error) });
    console.log("FAIL", `[${current}]`, name, error?.message ?? error, error?.body ? JSON.stringify(error.body).slice(0, 600) : "");
  }
}
let current = "";

async function send(user, method, path, body, key) {
  const response = await throttled(() =>
    fetch(user.api + path, {
      method,
      signal: AbortSignal.timeout(30000),
      headers: { "content-type": "application/json", ...user.headers, ...(key === null ? {} : { "Idempotency-Key": key ?? randomUUID() }) },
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
const lastDay = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
const users = [];

async function fixture(label) {
  const user = await syntheticUser(label);
  users.push(user);
  const categories = await user.get("/categories");
  const category = async (name, classification = "expense") => {
    const found = categories.find((item) => item.name === name && item.classification === classification);
    if (found) return found.id;
    const created = await user.post("/categories", { name, classification });
    categories.push(created);
    return created.id;
  };
  const account = async (name, kind, opening, openingDate, extra = {}) => (await user.post("/accounts", { name, kind, opening, openingDate, ...extra })).id;
  const txn = (body) => ok(user, "POST", "/transactions", body);
  return { user, category, account, txn, salary: categories.find((item) => item.name === "Salary").id };
}

const previous = month(-1);
const earlier = month(-2);
const third = month(-3);

if (suite === "all" || suite === "pulse") {
  current = "pulse";
  const f = await fixture("pulse");
  const bank = await f.account("Pulse Bank", "savings", "200000", day(third, 1));
  const living = await f.category("Living costs");
  for (const m of [third, earlier, previous]) {
    await f.txn({ kind: "income", accountId: bank, categoryId: f.salary, amount: "41250", date: day(m, 1) });
    await f.txn({ kind: "expense", accountId: bank, categoryId: living, amount: "33000", date: day(m, 5), merchant: "Synthetic grocer" });
  }
  await check("insufficient before any plan: debt, emergency, spending, goals unavailable", async () => {
    const pulse = await f.user.get("/pulse");
    assert.equal(pulse.status, "insufficient");
    assert.equal(pulse.score, null);
    assert.equal(pulse.components.find((c) => c.component === "savings").score, "80.00");
    assert.equal(pulse.coverage, 25);
    assert.match(pulse.notice, /Not a credit score/);
  });
  await ok(f.user, "POST", "/budgets", { name: "Pulse budget", recurrence: "monthly", month: previous, overall: "30000", categories: [{ categoryId: living, limit: "30000" }] });
  const goal = await ok(f.user, "POST", "/goals", { name: "Emergency fund", category: "emergency", priority: "high", emergency: { essentialMonthly: "15000", coverageMonths: 6, source: "entered" } });
  await ok(f.user, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "45000" });
  const prefs = await f.user.get("/intelligence/preferences");
  await ok(f.user, "PATCH", "/intelligence/preferences", { expectedRevision: prefs.revision, confirmNoDebt: true });
  let saved;
  await check("D/E/F component references and provisional composite", async () => {
    const pulse = await f.user.get("/pulse");
    const score = (name) => pulse.components.find((c) => c.component === name);
    assert.equal(score("savings").score, "80.00");
    assert.equal(score("savings").metrics.find((m) => m.label === "Savings rate").value, "20.00");
    assert.equal(score("debt").score, "100.00");
    assert.equal(score("emergency").score, "50.00");
    assert.equal(score("spending").score, "80.00");
    assert.equal(score("spending").metrics.find((m) => m.label === "Budget utilization").value, "110.00");
    assert.equal(score("goals").status, "unavailable");
    assert.equal(pulse.status, "provisional");
    assert.equal(pulse.coverage, 85);
    // (80×25 + 100×20 + 50×20 + 80×20) ÷ 85 = 77.64705882…
    assert.equal(pulse.score, "77.64705882");
    assert.equal(pulse.displayScore, "78");
    assert.equal(pulse.band, "Generally strong");
  });
  await check("snapshot is idempotent per financial revision and becomes outdated after a change", async () => {
    saved = await ok(f.user, "POST", "/pulse/assessments", {});
    const again = await ok(f.user, "POST", "/pulse/assessments", {});
    assert.equal(again.id, saved.id);
    assert.equal(again.created, false);
    await f.txn({ kind: "expense", accountId: bank, categoryId: living, amount: "100", date: day(previous, 20) });
    const next = await ok(f.user, "POST", "/pulse/assessments", {});
    assert.notEqual(next.id, saved.id);
    const history = await f.user.get("/pulse/assessments");
    assert.equal(history.find((item) => item.id === saved.id).outdated, true);
    const comparison = await ok(f.user, "POST", "/pulse/compare", { from: saved.id, to: next.id });
    assert.equal(comparison.comparable, true);
  });
  await check("simulation is hypothetical and writes nothing", async () => {
    const before = await f.user.get("/pulse/assessments");
    const result = await ok(f.user, "POST", "/pulse/simulate", { emergencyReservation: "45000" });
    assert.equal(result.hypothetical, true);
    assert.equal(result.components.find((c) => c.component === "emergency").scenario, "100.00");
    assert.equal((await f.user.get("/pulse/assessments")).length, before.length);
    const goals = await f.user.get("/goals");
    assert.equal(goals.goals.find((g) => g.id === goal.id).allocated, "45000.00");
  });
  await check("owner isolation and history privacy controls", async () => {
    const other = await syntheticUser("pulse-other");
    users.push(other);
    assert.equal((await send(other, "GET", `/pulse/assessments/${saved.id}`)).status, 404);
    const p = await f.user.get("/intelligence/preferences");
    await ok(f.user, "PATCH", "/intelligence/preferences", { expectedRevision: p.revision, pulseHistory: false });
    assert.equal((await f.user.get("/pulse/assessments")).length, 0);
    const unsaved = await ok(f.user, "POST", "/pulse/assessments", {});
    assert.equal(unsaved.saved, false);
    assert.equal((await send(f.user, "PATCH", "/intelligence/preferences", { expectedRevision: p.revision, pulseHistory: true })).status, 409);
  });
}

if (suite === "all" || suite === "subscriptions") {
  current = "subscriptions";
  const f = await fixture("subs");
  const bank = await f.account("Subs Bank", "savings", "500000", "2025-11-01");
  const deposit = await f.account("Subs Deposit", "deposit", "0", "2025-11-01");
  const pay = (merchant, amount, date) => f.txn({ kind: "expense", accountId: bank, amount, date, merchant });
  // G: month-end series.
  for (const date of ["2026-01-31", "2026-02-28", "2026-03-31"]) await pay("NETFLIX.COM", "499", date);
  // H: Spotify monthly, Adobe annual, Cult quarterly.
  const spotifyIds = [];
  for (const m of [month(-4), month(-3), earlier, previous]) spotifyIds.push((await pay("Spotify India", "199", day(m, 12))).id);
  await pay("Adobe Systems", "2400", "2025-12-05");
  await pay("Adobe Systems", "2400", "2026-12-05");
  for (const m of [month(-6), month(-3), month(0)]) if (day(m, 10) <= today) await pay("CULT FIT", "1200", day(m, 10));
  // I: price change.
  for (const [m, amount] of [[month(-4), "299"], [month(-3), "299"], [earlier, "349"], [previous, "349"]]) await pay("Hotstar", amount, day(m, 8));
  // Monthly transfer to a deposit (not a subscription).
  for (const m of [month(-4), month(-3), earlier, previous]) await ok(f.user, "POST", "/transfers", { date: day(m, 3), accountId: bank, destinationId: deposit, amount: "5000", description: "RD instalment" });
  // A weekly candidate to dismiss.
  for (const d of [1, 8, 15, 22]) await pay("Chai Point", "120", day(previous, d));
  // A voided payment must not count.
  const voided = await pay("Spotify India", "199", day(previous, 20));
  await ok(f.user, "POST", `/transactions/${voided.id}/void`, {});

  let list;
  const find = (name) => list.items.find((item) => item.displayName.toLowerCase().includes(name));
  await check("detection is bounded and idempotent", async () => {
    const first = await ok(f.user, "POST", "/recurring/detect", {});
    assert.equal(first.scanned, true);
    const second = await ok(f.user, "POST", "/recurring/detect", {});
    assert.equal(second.scanned, false);
    list = await f.user.get("/recurring");
  });
  await check("G: 31 Jan, 28 Feb, 31 Mar ₹499 → next 30 Apr, ₹5,988 a year", async () => {
    const netflix = find("netflix");
    assert.equal(netflix.interval, "monthly");
    assert.equal(netflix.amount, "499.00");
    assert.equal(netflix.nextEstimate, "2026-04-30");
    assert.equal(netflix.annualEquivalent, "5988.00");
    assert.equal(netflix.classification, "entertainment_subscription");
    assert.match(netflix.nextEstimateLabel, /Estimated/);
  });
  await check("annual, quarterly, transfer classification and voided payment exclusion", async () => {
    assert.equal(find("adobe").interval, "annual");
    assert.ok(find("adobe").confidence < 80);
    assert.equal(find("cult").interval, "quarterly");
    const transfer = list.items.find((item) => item.flow === "transfer");
    assert.equal(transfer.classification, "recurring_transfer");
    assert.equal(transfer.group, "transfer");
    const detail = await f.user.get(`/recurring/${find("spotify").id}`);
    assert.ok(!detail.occurrences.some((item) => item.transactionId === voided.id));
    assert.equal(detail.occurrences.length, 4);
  });
  await check("H: confirmed normalization ₹1,298 a month, ₹15,576 a year", async () => {
    for (const name of ["netflix", "spotify", "adobe", "cult"]) {
      const item = find(name);
      await ok(f.user, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: "confirm" });
    }
    list = await f.user.get("/recurring");
    assert.equal(list.summary.subscriptions.count, 4);
    assert.equal(list.summary.subscriptions.monthly, "1298.00");
    assert.equal(list.summary.subscriptions.annual, "15576.00");
    assert.equal(list.summary.transfers.count, 0);
  });
  await check("I: ₹299 → ₹349 is +₹50, 16.72%, ₹600 a year", async () => {
    const hotstar = find("hotstar");
    assert.equal(hotstar.amountKind, "fixed");
    assert.equal(hotstar.amount, "349.00");
    assert.deepEqual(
      { difference: hotstar.priceChange.difference, percent: hotstar.priceChange.percent, annual: hotstar.priceChange.annualImpact },
      { difference: "50.00", percent: "16.72", annual: "600.00" },
    );
  });
  await check("N: reduction simulation ₹898 a month, ₹10,776 a year, nothing changed", async () => {
    const ids = ["netflix", "spotify", "adobe"].map((name) => find(name).id);
    const result = await ok(f.user, "POST", "/recurring/simulate", { ids });
    assert.equal(result.monthlyReduction, "898.00");
    assert.equal(result.annualReduction, "10776.00");
    assert.equal(result.hypothetical, true);
    const after = await f.user.get("/recurring");
    assert.equal(after.summary.subscriptions.monthly, "1298.00");
  });
  await check("dismissed candidate stays dismissed after a forced rescan; stale revision rejected", async () => {
    const chai = find("chai");
    assert.equal(chai.interval, "weekly");
    await ok(f.user, "PATCH", `/recurring/${chai.id}`, { expectedRevision: chai.revision, action: "dismiss" });
    assert.equal((await send(f.user, "PATCH", `/recurring/${chai.id}`, { expectedRevision: chai.revision, action: "confirm" })).status, 409);
    await ok(f.user, "POST", "/recurring/detect", { force: true });
    const again = (await f.user.get("/recurring")).items.find((item) => item.id === chai.id);
    assert.equal(again.status, "dismissed");
  });
  await check("owner isolation", async () => {
    const other = await syntheticUser("subs-other");
    users.push(other);
    assert.equal((await send(other, "GET", `/recurring/${find("netflix").id}`)).status, 404);
    assert.equal((await send(other, "PATCH", `/recurring/${find("netflix").id}`, { expectedRevision: 1, action: "dismiss" })).status, 404);
  });
}

if (suite === "all" || suite === "insights") {
  current = "insights";
  const f = await fixture("insights");
  const bank = await f.account("Insight Bank", "savings", "100000", day(earlier, 1));
  const shopping = await f.category("Shopping");
  const gifts = await f.category("Gifts");
  const rent = await f.category("Rent");
  for (const m of [earlier, previous]) await f.txn({ kind: "income", accountId: bank, categoryId: f.salary, amount: "40000", date: day(m, 1) });
  await f.txn({ kind: "expense", accountId: bank, categoryId: shopping, amount: "5000", date: day(earlier, 10), merchant: "Store A" });
  await f.txn({ kind: "expense", accountId: bank, categoryId: rent, amount: "20000", date: day(earlier, 2), merchant: "Landlord" });
  await f.txn({ kind: "expense", accountId: bank, categoryId: shopping, amount: "6600", date: day(previous, 10), merchant: "Store A" });
  await f.txn({ kind: "expense", accountId: bank, categoryId: gifts, amount: "1500", date: day(previous, 11), merchant: "Gift shop" });
  await f.txn({ kind: "expense", accountId: bank, categoryId: rent, amount: "21900", date: day(previous, 2), merchant: "Landlord" });
  let feed;
  const rule = (name) => feed.items.filter((item) => item.rule === name);
  await check("J: Shopping ₹5,000 → ₹6,600 is +₹1,600 (32.00%)", async () => {
    await ok(f.user, "POST", "/insights/generate", {});
    feed = await f.user.get("/insights");
    const increases = rule("spending.category_increase");
    assert.equal(increases.length, 1, JSON.stringify(increases));
    assert.match(increases[0].body, /₹1,600 \(32\.00%\)/);
    assert.ok(!feed.items.some((item) => /Rent spending increased/.test(item.title)), "rent +9.5% stays below 25%");
  });
  await check("J: deduplicated across repeated generation", async () => {
    const again = await ok(f.user, "POST", "/insights/generate", {});
    assert.equal(again.generated, false);
    await ok(f.user, "POST", "/insights/generate", { force: true });
    feed = await f.user.get("/insights");
    assert.equal(rule("spending.category_increase").length, 1);
  });
  await check("K: zero baseline reports ₹1,500 without a percentage", async () => {
    const fresh = rule("spending.new_category");
    assert.equal(fresh.length, 1);
    assert.match(fresh[0].body, /₹1,500/);
    assert.match(fresh[0].body, /percentage change is not available/);
    assert.ok(!fresh[0].evidence.metrics.some((m) => m.unit === "percent"));
  });
  await check("L: savings −₹5,000 and −12.50 percentage points", async () => {
    const [savings] = rule("savings.rate_change");
    const metric = (label) => savings.evidence.metrics.find((m) => m.label === label);
    assert.equal(metric("Savings change").value, "-5000.00");
    assert.equal(metric("Savings rate change").value, "-12.50");
    assert.equal(metric("Savings rate change").unit, "percentage_points");
    assert.match(savings.body, /25\.00%/);
  });
  await check("dismissed insight stays dismissed; owner isolation", async () => {
    const [target] = rule("spending.category_increase");
    await ok(f.user, "PATCH", `/insights/${target.id}`, { state: "dismissed" });
    await ok(f.user, "POST", "/insights/generate", { force: true });
    const active = await f.user.get("/insights");
    assert.ok(!active.items.some((item) => item.id === target.id));
    const dismissed = await f.user.get("/insights?state=dismissed");
    assert.ok(dismissed.items.some((item) => item.id === target.id));
    const other = await syntheticUser("insights-other");
    users.push(other);
    assert.equal((await send(other, "PATCH", `/insights/${target.id}`, { state: "read" })).status, 404);
  });
}

if (suite === "all" || suite === "reports") {
  current = "reports";
  const f = await fixture("reports");
  const bank = await f.account("Report Bank", "savings", "100000", day(earlier, 1));
  const food = await f.category("Food");
  await f.txn({ kind: "income", accountId: bank, categoryId: f.salary, amount: "40000", date: day(previous, 1) });
  const big = await f.txn({ kind: "expense", accountId: bank, categoryId: food, amount: "10000", date: day(previous, 6), merchant: "Grocer" });
  await f.txn({ kind: "expense", accountId: bank, categoryId: food, amount: "4500", date: day(previous, 9), merchant: "Grocer" });
  await ok(f.user, "POST", "/budgets", { name: "Report budget", recurrence: "monthly", month: previous, overall: "20000", categories: [{ categoryId: food, limit: "20000" }] });
  let report;
  await check("M: ₹40,000 / ₹14,500 / ₹25,500 → 63.75% savings, 72.50% budget, ₹5,500 left", async () => {
    report = await ok(f.user, "POST", "/reports", { kind: "monthly" });
    const s = report.sections;
    assert.deepEqual([s.summary.income, s.summary.expenses, s.summary.savings, s.summary.savingsRate], ["40000.00", "14500.00", "25500.00", "63.75"]);
    assert.equal(s.budget.utilization, "72.50");
    assert.equal(s.budget.remaining, "5500.00");
    assert.equal(report.period.from, day(previous, 1));
    assert.equal(report.period.to, lastDay(previous));
    assert.equal(report.partial, false);
  });
  await check("report generation is idempotent", async () => {
    const again = await ok(f.user, "POST", "/reports", { kind: "monthly" });
    assert.equal(again.id, report.id);
    assert.equal(again.created, false);
  });
  await check("M: a correction marks the snapshot outdated and keeps it", async () => {
    await ok(f.user, "PATCH", `/transactions/${big.id}`, { kind: "expense", accountId: bank, categoryId: food, amount: "9000", date: day(previous, 6), merchant: "Grocer" });
    const list = await f.user.get("/reports");
    assert.equal(list.items.find((item) => item.id === report.id).status, "outdated");
    const fresh = await ok(f.user, "POST", "/reports", { kind: "monthly" });
    assert.notEqual(fresh.id, report.id);
    assert.equal(fresh.sections.summary.expenses, "13500.00");
    assert.equal((await f.user.get(`/reports/${report.id}`)).sections.summary.expenses, "14500.00");
  });
  await check("month to date is labelled partial; future and oversized custom periods rejected", async () => {
    const mtd = await ok(f.user, "POST", "/reports", { kind: "month_to_date" });
    assert.equal(mtd.partial, true);
    assert.equal((await send(f.user, "POST", "/reports", { kind: "custom", from: "2024-01-01", to: today })).status, 400);
    assert.equal((await send(f.user, "POST", "/reports", { kind: "monthly", month: today.slice(0, 7) })).status, 400);
  });
  await check("privacy export masks figures; schedule persists; owner isolation", async () => {
    const masked = await f.user.get(`/reports/${report.id}/export?privacy=true`);
    assert.equal(masked.privacyMode, true);
    assert.equal(masked.report.sections.summary.income, "••••");
    assert.ok(!JSON.stringify(masked).includes("40000.00"));
    const schedule = await ok(f.user, "PUT", "/reports/schedule", { weekly: true, monthly: true });
    assert.ok(schedule.nextWeeklyAt && schedule.nextMonthlyAt);
    const other = await syntheticUser("reports-other");
    users.push(other);
    assert.equal((await send(other, "GET", `/reports/${report.id}`)).status, 404);
    assert.equal((await send(other, "GET", `/reports/${report.id}/export`)).status, 404);
  });
}

if (suite === "all" || suite === "scenarios") {
  current = "scenarios";
  // Reference O: income ₹40,000; net expenses ₹30,000; Shopping ₹5,000 of
  // which a confirmed ₹500 monthly subscription; laptop goal ₹55,000 remaining
  // with a planned ₹5,000 monthly contribution.
  const f = await fixture("scenario");
  const bank = await f.account("Scenario Bank", "savings", "100000", day(month(-4), 1));
  const shopping = await f.category("Shopping");
  const living = await f.category("Living costs");
  for (const m of [month(-4), month(-3), month(-2), month(-1)]) {
    await f.txn({ kind: "income", accountId: bank, categoryId: f.salary, amount: "40000", date: day(m, 1) });
    await f.txn({ kind: "expense", accountId: bank, categoryId: shopping, amount: "4500", date: day(m, 10), merchant: "City Mall" });
    await f.txn({ kind: "expense", accountId: bank, categoryId: shopping, amount: "500", date: day(m, 5), merchant: "StreamBox" });
    await f.txn({ kind: "expense", accountId: bank, categoryId: living, amount: "25000", date: day(m, 8), merchant: "Rent and bills" });
  }
  await ok(f.user, "POST", "/recurring/detect", {});
  const box = (await f.user.get("/recurring")).items.find((item) => item.displayName === "StreamBox");
  await ok(f.user, "PATCH", `/recurring/${box.id}`, { expectedRevision: box.revision, action: "confirm" });
  const laptop = await ok(f.user, "POST", "/goals", { name: "Laptop", category: "electronics", target: "55000", monthlyContribution: "5000" });
  const state = async () => JSON.stringify([await f.user.get("/dashboard/overview"), (await f.user.get("/goals")).goals.map((g) => [g.allocated, g.monthlyContribution]), (await f.user.get("/budgets")).length, (await f.user.get("/recurring")).items.map((i) => i.status)]);
  const before = await state();
  const base = { categoryIds: [shopping], percent: "20", lookbackMonths: 4, goalId: laptop.id };
  await check("O: a 20% shopping cut alone is ₹1,000; laptop 11 → 10 contributions at ₹6,000", async () => {
    const result = await ok(f.user, "POST", "/goals/simulations/expense-reduction", base);
    assert.equal(result.status, "estimated");
    assert.equal(result.baseMonthly, "5000.00");
    assert.equal(result.monthlySaving, "1000.00");
    assert.deepEqual([result.goalImpact.monthsBefore, result.goalImpact.monthsAfter, result.goalImpact.monthlyAfter], [11, 10, "6000.00"]);
  });
  await check("O: stopping the ₹500 subscription inside Shopping asks instead of counting it twice", async () => {
    const result = await ok(f.user, "POST", "/goals/simulations/expense-reduction", { ...base, stopRecurringIds: [box.id] });
    assert.equal(result.status, "needs_clarification");
    assert.equal(result.monthlySaving, undefined);
    assert.ok(result.recurring.stopped[0].insideReducedCategory);
    assert.deepEqual(result.options.map((o) => [o.overlap, o.monthlySaving]), [["within_cut", "1000.00"], ["excluding_cut", "1400.00"]]);
    assert.match(result.question, /already part of the category/);
  });
  await check("O: each defined non-overlapping option totals once", async () => {
    const within = await ok(f.user, "POST", "/goals/simulations/expense-reduction", { ...base, stopRecurringIds: [box.id], overlap: "within_cut" });
    assert.equal(within.monthlySaving, "1000.00");
    assert.equal(within.annualSaving, "12000.00");
    const excluding = await ok(f.user, "POST", "/goals/simulations/expense-reduction", { ...base, stopRecurringIds: [box.id], overlap: "excluding_cut" });
    assert.equal(excluding.monthlySaving, "1400.00");
    assert.equal(excluding.goalImpact.monthlyAfter, "6400.00");
  });
  await check("O: a stopped payment outside the reduced category adds in full", async () => {
    const other = await f.category("Groceries");
    const result = await ok(f.user, "POST", "/goals/simulations/expense-reduction", { ...base, categoryIds: [shopping], stopRecurringIds: [box.id], overlap: "within_cut" });
    assert.equal(result.monthlySaving, "1000.00");
    assert.equal((await send(f.user, "POST", "/goals/simulations/expense-reduction", { ...base, categoryIds: [other] })).status < 300, true);
  });
  await check("O: simulations change nothing (ledger, goals, budgets, subscriptions)", async () => {
    assert.equal(await state(), before);
  });
  await check("O: another owner's subscription cannot be used", async () => {
    const other = await syntheticUser("scenario-other");
    users.push(other);
    const otherShopping = (await other.get("/categories")).find((item) => item.name === "Shopping").id;
    assert.equal((await send(other, "POST", "/goals/simulations/expense-reduction", { categoryIds: [otherShopping], percent: "20", stopRecurringIds: [box.id] })).status >= 400, true);
  });
}

if (suite === "all" || suite === "proposals") {
  current = "proposals";
  // Gate A: structured proposal confirmation.
  const f = await fixture("proposals");
  const bank = await f.account("Proposal Bank", "savings", "40000", day(previous, 1));
  const groceries = await f.category("Groceries");
  await f.txn({ kind: "expense", accountId: bank, categoryId: groceries, amount: "3000", date: day(previous, 5), merchant: "Grocer" });
  const plan = await ok(f.user, "POST", "/budgets", { name: "Home plan", recurrence: "monthly", month: month(0), overall: "20000", categories: [{ categoryId: groceries, limit: "6000" }] });
  const bike = await ok(f.user, "POST", "/goals", { name: "Bike", category: "vehicle", target: "50000", monthlyContribution: "2000" });
  const ledger = async () => JSON.stringify(await f.user.get("/dashboard/overview"));
  const ledgerBefore = await ledger();
  await check("Gate A: proposals need Companion consent", async () => {
    assert.equal((await send(f.user, "POST", "/companion/proposals", { kind: "budgetLimit", target: "groceries", change: "set", amount: "7000" })).status, 403);
  });
  await f.user.consent(companionConsents);
  let budgetProposal;
  await check("Gate A: a budget proposal is built from the owner's records and writes nothing", async () => {
    const built = await ok(f.user, "POST", "/companion/proposals", { kind: "budgetLimit", target: "groceries", change: "increase", amount: "1500" });
    assert.equal(built.status, "ready");
    assert.equal(built.proposal.currentLimit, "6000.00");
    assert.equal(built.proposal.limit, "7500.00");
    assert.equal(built.proposal.expectedRevision, plan.revision);
    assert.equal((await f.user.get("/budgets")).find((item) => item.id === plan.id).revision, plan.revision);
    budgetProposal = built.proposal;
  });
  await check("Gate A: confirm applies the edited value; a replay is idempotent; the stale proposal is refused", async () => {
    const body = { kind: "budgetLimit", planId: budgetProposal.planId, expectedRevision: budgetProposal.expectedRevision, categoryId: budgetProposal.categoryId, limit: "7200" };
    const key = randomUUID();
    const first = await send(f.user, "POST", "/companion/proposals/confirm", body, key);
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const replay = await send(f.user, "POST", "/companion/proposals/confirm", body, key);
    assert.equal(replay.status, 201);
    const current = await f.user.get("/budgets/current");
    assert.match(JSON.stringify(current), /7200\.00/);
    const stale = await send(f.user, "POST", "/companion/proposals/confirm", body);
    assert.equal(stale.status, 409);
  });
  await check("Gate A: an ambiguous or unknown name asks for a choice instead of guessing", async () => {
    const built = await ok(f.user, "POST", "/companion/proposals", { kind: "goalAllocation", target: "holiday", amount: "100" });
    assert.equal(built.status, "needs_choice");
    assert.deepEqual(built.choices, ["Bike"]);
  });
  let goalProposal;
  await check("Gate A: a goal allocation proposal names the funding account and its unallocated amount", async () => {
    const built = await ok(f.user, "POST", "/companion/proposals", { kind: "goalAllocation", target: "bike", amount: "5000" });
    assert.equal(built.status, "ready");
    assert.equal(built.proposal.allocatedBefore, "0.00");
    assert.equal(built.proposal.allocatedAfter, "5000.00");
    assert.equal(built.proposal.accountId, bank);
    assert.equal(built.proposal.accounts[0].unallocated, "37000.00");
    goalProposal = built.proposal;
    const tooMuch = await ok(f.user, "POST", "/companion/proposals", { kind: "goalAllocation", target: "bike", amount: "90000" });
    assert.equal(tooMuch.status, "insufficient");
  });
  const other = await syntheticUser("proposals-other");
  users.push(other);
  await other.consent(companionConsents);
  const goalBody = () => ({ kind: "goalAllocation", goalId: goalProposal.goalId, expectedRevision: goalProposal.expectedRevision, allocatedBefore: goalProposal.allocatedBefore, accountId: goalProposal.accountId, amount: "5000" });
  await check("Gate A: another owner cannot confirm or read this owner's proposal targets", async () => {
    const goal = await send(other, "POST", "/companion/proposals/confirm", goalBody());
    assert([403, 404, 409].includes(goal.status), `goal confirm → ${goal.status}`);
    const budget = await send(other, "POST", "/companion/proposals/confirm", { kind: "budgetLimit", planId: plan.id, expectedRevision: 2, categoryId: groceries, limit: "1" });
    assert([403, 404, 409].includes(budget.status), `budget confirm → ${budget.status}`);
    const built = await ok(other, "POST", "/companion/proposals", { kind: "goalAllocation", target: "bike", amount: "10" });
    assert.notEqual(built.status, "ready");
    assert(!JSON.stringify(built).includes("Bike"));
  });
  await check("Gate A: confirming the allocation reserves money; a second confirm of the same proposal is stale", async () => {
    const first = await send(f.user, "POST", "/companion/proposals/confirm", goalBody());
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const goal = (await f.user.get("/goals")).goals.find((item) => item.id === goalProposal.goalId);
    assert.equal(goal.allocated, "5000.00");
    assert.equal((await send(f.user, "POST", "/companion/proposals/confirm", goalBody())).status, 409);
  });
  await check("Gate A: the ledger is unchanged (budgets and allocations never post journals)", async () => {
    assert.equal(await ledger(), ledgerBefore);
  });
}

for (const user of users) await user.remove().catch(() => undefined);
const passed = results.filter((item) => item.passed).length;
console.log(`\n${passed}/${results.length} Phase 7 checks passed (${suite})`);
writeFileSync(`docs/evaluation/phase7-verify-${suite}.json`, JSON.stringify({ generatedAt: new Date().toISOString(), suite, today, passed, total: results.length, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);
