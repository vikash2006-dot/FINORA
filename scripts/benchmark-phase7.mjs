// FINORA Phase 7 benchmark: Pulse, recurring payments, insights, reports and
// the Phase 7 Companion tools. Derived from scripts/benchmark-phase6.mjs (same
// sealed bulk seeding, pacing and statistics); only the measured requests differ.
//
// For 100, 1,000 and 10,000 posted transactions it creates a disposable
// synthetic user, bulk-inserts a balanced, sealed double-entry history over the
// last twelve months (same technique as scripts/benchmark-companion.mjs),
// reconciles the budget's spending against an independent SQL sum, then
// measures budget, goal, planning and Companion requests over HTTP.
// Concurrency is measured at 1, 3 and 5 simultaneous clients, including a
// correctness check that concurrent allocations never over-allocate.
// Requests are paced under the API rate limit, which stays unchanged.
//
// Usage: node --env-file=.env scripts/benchmark-phase6.mjs
//   Needs scripts/companion-stack.sh running (API 4503; Ollama for the AI part).
//   FINORA_BENCH_SIZES, FINORA_BENCH_SAMPLES, FINORA_BENCH_OLLAMA=0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { resolve } from "node:path";
import * as fx from "./lib/companion-fixtures.mjs";

const root = resolve(import.meta.dirname, "..");
const api = (process.env.FINORA_TEST_API_URL ?? "http://127.0.0.1:4503/api/v1").replace(/\/$/, "");
process.env.FINORA_TEST_API_URL = api;
const sizes = (process.env.FINORA_BENCH_SIZES ?? "100,1000,10000").split(",").map(Number);
const samples = Number(process.env.FINORA_BENCH_SAMPLES ?? 20);
const warmup = 3;
const paceMs = 520;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (query) =>
  execFileSync("docker", ["exec", "-i", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"], {
    input: query,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
  const round = (v) => Math.round(v * 10) / 10;
  return { n: sorted.length, median: round(at(50)), p90: round(at(90)), p95: round(at(95)), max: round(sorted.at(-1)) };
};
async function call(user, method, path, body) {
  let started = 0;
  const response = await fx.throttled(() => {
    started = performance.now();
    return fetch(api + path, {
      method,
      headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": randomUUID() },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  });
  const text = await response.text();
  const ms = performance.now() - started;
  return { status: response.status, ms, json: text ? JSON.parse(text) : undefined };
}
async function measure(user, method, path, body, expect = [200, 201]) {
  const times = [];
  for (let i = 0; i < warmup + samples; i++) {
    const result = await call(user, method, path, body);
    assert.ok(expect.includes(result.status), `${method} ${path} → ${result.status}`);
    if (i >= warmup) times.push(result.ms);
    await sleep(paceMs);
  }
  return stats(times);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const month = today.slice(0, 7);

async function seed(user, count) {
  const bank = (await user.post("/accounts", { name: "Benchmark Bank", kind: "savings", opening: "500000", openingDate: "2025-01-01" })).id;
  const owner = sql(`select id from finora.users where email='${user.email}'`);
  sql(`
    begin;
    create temp table bench on commit drop as
      select gen_random_uuid() as id, n,
        case when n % 9 = 0 then 'income' else 'expense' end as kind,
        (date '${today}' - ((n * 7) % 365))::date as day,
        case when n % 9 = 0 then 300000 else 100 + (n % 50) * 25 end as paise,
        (array['Groceries','Dining','Transport','Shopping','Utilities','Rent'])[1 + n % 6] as category
      from generate_series(1, ${count}) n;
    insert into finora.journal_transactions (id, user_id, kind, effective_date, merchant, category_id)
      select b.id, '${owner}'::uuid, b.kind, b.day, case when b.kind = 'expense' then 'Bench Store' end, c.id
      from bench b join finora.transaction_categories c
        on c.user_id = '${owner}'::uuid and c.name = case when b.kind = 'income' then 'Salary' else b.category end;
    insert into finora.ledger_entries (id, user_id, journal_id, ledger_account_id, direction, amount)
      select gen_random_uuid(), '${owner}'::uuid, b.id, line.account, line.direction::finora."LedgerDirection", b.paise / 100.0
      from bench b
      join finora.transaction_categories c
        on c.user_id = '${owner}'::uuid and c.name = case when b.kind = 'income' then 'Salary' else b.category end
      cross join lateral (values
        (case when b.kind = 'income' then '${bank}'::uuid else c.ledger_account_id end, 'debit'),
        (case when b.kind = 'income' then c.ledger_account_id else '${bank}'::uuid end, 'credit')
      ) line(account, direction);
    update finora.journal_transactions set sealed = true where user_id = '${owner}'::uuid and sealed = false;
    commit;`);
  // A direct bulk insert leaves planner statistics stale until autovacuum's
  // analyze runs (observed: a 14 s nested-loop plan seconds after seeding
  // 10,000 journals). Refresh them as autovacuum would before measuring.
  sql("analyze finora.journal_transactions; analyze finora.ledger_entries;");
  const monthSpend = sql(`
    select coalesce(sum(case when e.direction='debit' then e.amount else -e.amount end),0)::numeric(14,2)
    from finora.journal_transactions j join finora.ledger_entries e on e.journal_id=j.id
    join finora.ledger_accounts a on a.id=e.ledger_account_id and a.classification='expense'
    where j.user_id='${owner}'::uuid and j.effective_date >= date '${month}-01' and j.effective_date <= date '${today}'`);
  const journals = Number(sql(`select count(*) from finora.journal_transactions where user_id='${owner}'::uuid and kind <> 'opening'`));
  return { owner, bank, monthSpend, journals };
}

const report = {
  generatedAt: new Date().toISOString(),
  hardware: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30) },
  runtime: "Host Node.js NestJS build (apps/api/dist) + FastAPI on loopback, local Supabase PostgreSQL in Colima",
  method: `${warmup} warm-up then ${samples} measured requests per operation and size, paced at ≤2 requests/s over HTTP with authentication.`,
  sizes: {},
};
const users = [];
try {
  for (const size of sizes) {
    const user = await fx.syntheticUser("bench7-" + size);
    users.push(user);
    const seeded = await seed(user, size);
    assert.equal(seeded.journals, size);
    const categories = await user.get("/categories");
    const id = (name) => categories.find((item) => item.name === name && item.classification === "expense").id;
    const names = ["Groceries", "Dining", "Transport", "Shopping", "Utilities", "Rent"];
    const plan = (
      await call(user, "POST", "/budgets", {
        name: "Benchmark",
        month: `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`, // twelve months of history
        overall: "900000",
        categories: names.map((name, index) => ({ categoryId: id(name), limit: "100000", rollover: index % 2 ? "positive" : "signed" })),
      })
    ).json;
    assert.ok(plan.id, JSON.stringify(plan));
    const period = (await call(user, "GET", `/budgets/${plan.id}/period?month=${month}`)).json;
    const reconciled = period.overall.spent === seeded.monthSpend;
    const goals = [];
    for (const [name, target] of [["Laptop", "80000"], ["Trip", "60000"], ["Bike", "90000"]])
      goals.push((await call(user, "POST", "/goals", { name, category: "custom", target, monthlyContribution: "5000" })).json);
    for (const goal of goals) await call(user, "POST", `/goals/${goal.id}/allocations`, { accountId: seeded.bank, amount: "10000" });
    await user.consent(fx.companionConsents);
    const result = { journals: seeded.journals, reconciliation: { budgetSpent: period.overall.spent, independentSql: seeded.monthSpend, matches: reconciled } };
    result.pulse = await measure(user, "GET", "/pulse");
    result.pulseSimulation = await measure(user, "POST", "/pulse/simulate", { monthlyExpenseReduction: "1000" });
    result.recurringDetectForced = await measure(user, "POST", "/recurring/detect", { force: true });
    result.recurringList = await measure(user, "GET", "/recurring");
    const recurringIds = (await call(user, "GET", "/recurring")).json.items.slice(0, 3).map((item) => item.id);
    if (recurringIds.length) result.recurringSimulation = await measure(user, "POST", "/recurring/simulate", { ids: recurringIds });
    result.insightsGenerateForced = await measure(user, "POST", "/insights/generate", { force: true });
    result.insightsList = await measure(user, "GET", "/insights");
    result.reportMonthly = await measure(user, "POST", "/reports", { kind: "month_to_date" });
    result.reportList = await measure(user, "GET", "/reports");
    result.companionPulse = await measure(user, "POST", "/companion/read", { intent: "wellness", period: "current" });
    result.companionRecurring = await measure(user, "POST", "/companion/read", { intent: "recurringSummary", period: "current" });
    report.sizes[size] = result;
    console.log(size, JSON.stringify({ reconciled, pulse: result.pulse.median, detect: result.recurringDetectForced.median, insights: result.insightsGenerateForced.median, report: result.reportMonthly.median, companion: result.companionPulse.median }));
    if (size === Math.max(...sizes)) {
      // Concurrency at the largest size.
      report.concurrency = {};
      for (const clients of [1, 3, 5]) {
        const times = [];
        for (let round = 0; round < Math.ceil(samples / clients) + 1; round++) {
          const batch = await Promise.all(Array.from({ length: clients }, () => call(user, "GET", "/pulse")));
          if (round > 0) times.push(...batch.map((item) => item.ms));
          batch.forEach((item) => assert.equal(item.status, 200));
          await sleep(paceMs * clients);
        }
        report.concurrency[clients] = { operation: `Pulse (${size.toLocaleString("en-IN")} transactions)`, ...stats(times) };
      }
      // Correctness under concurrency: 5 clients each reserve 7,000 against 10,000 free.
      const racer = await fx.syntheticUser("bench7-race");
      users.push(racer);
      const account = (await racer.post("/accounts", { name: "Race", kind: "savings", opening: "10000", openingDate: today })).id;
      const race = [];
      for (let n = 0; n < 5; n++) race.push((await call(racer, "POST", "/goals", { name: "G" + n, category: "custom", target: "50000" })).json);
      const outcomes = await Promise.all(race.map((goal) => call(racer, "POST", `/goals/${goal.id}/allocations`, { accountId: account, amount: "7000" })));
      const funding = (await call(racer, "GET", "/goals")).json.funding.totals;
      report.concurrency.allocationRace = {
        clients: 5,
        succeeded: outcomes.filter((item) => item.status === 201).length,
        rejected: outcomes.filter((item) => item.status === 409).length,
        reserved: funding.allocated,
        unallocated: funding.unallocated,
        overAllocated: Number(funding.allocated) > 10000,
      };
      console.log("concurrency", JSON.stringify(report.concurrency));
    }
  }
  if (process.env.FINORA_BENCH_OLLAMA !== "0") {
    const user = users[0];
    await user.consent([...fx.companionConsents, "companion_local_reasoning", "companion_local_model"]);
    const questions = [
      "How healthy are my finances overall?",
      "Which payments arrive automatically each month?",
      "Did anything unusual happen with my money lately?",
      "How did last month compare with the month before?",
    ];
    const times = [];
    let chosen = 0;
    for (let i = 0; i < warmup + samples; i++) {
      const result = await call(user, "POST", "/companion/interpret", { question: questions[i % questions.length] });
      assert.ok([200, 201].includes(result.status), String(result.status));
      if (i >= warmup) {
        times.push(result.ms);
        if (result.json?.choice?.intent) chosen++;
      }
      await sleep(paceMs);
    }
    report.ollamaInterpretation = { model: "llama3.2:latest (loopback)", accepted: chosen, ...stats(times) };
    console.log("ollama", JSON.stringify(report.ollamaInterpretation));
  }
} finally {
  for (const user of users) await user.remove().catch(() => undefined);
}
mkdirSync(resolve(root, "docs/evaluation"), { recursive: true });
writeFileSync(resolve(root, "docs/evaluation/phase7-benchmark.json"), JSON.stringify(report, null, 2) + "\n");
const reconciledAll = Object.values(report.sizes).every((item) => item.reconciliation.matches);
console.log(JSON.stringify({ reconciledAll, overAllocated: report.concurrency?.allocationRace?.overAllocated }));
process.exitCode = reconciledAll && report.concurrency?.allocationRace?.overAllocated === false ? 0 : 1;
