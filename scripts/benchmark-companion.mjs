// FINORA Companion benchmark (Phase 5.3, Task 8).
//
// For 100, 1,000 and 10,000 posted transactions it creates a disposable
// synthetic user, bulk-inserts a balanced double-entry history directly into
// the local ledger (the same technique as apps/api/prisma/finance-perf.ts),
// checks the API's totals against an independent SQL sum, then measures the
// signed Companion read pipeline over HTTP. Every synthetic user is deleted
// through the product's account-deletion endpoint afterwards.
//
// Requests are paced under the API's 120-requests-a-minute limit; the limit is
// not changed. Results go to docs/evaluation/companion-benchmark.json.
//
// Usage: node --env-file=.env scripts/benchmark-companion.mjs
//   Needs scripts/companion-stack.sh running (API 4503).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import * as fx from "./lib/companion-fixtures.mjs";
import { resolveQuestion } from "../apps/web/lib/companion-resolve.ts";
import { browserReply } from "../apps/web/lib/companion-reply.ts";

const root = resolve(import.meta.dirname, "..");
const api = (
  process.env.FINORA_TEST_API_URL ?? "http://127.0.0.1:4503/api/v1"
).replace(/\/$/, "");
process.env.FINORA_TEST_API_URL = api;
const sizes = (process.env.FINORA_BENCH_SIZES ?? "100,1000,10000")
  .split(",")
  .map(Number);
const samples = Number(process.env.FINORA_BENCH_SAMPLES ?? 20);
const warmup = 3;
const paceMs = 520; // just under two requests a second

const sql = (query) =>
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_finora",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-Atq",
    ],
    {
      input: query,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  ).trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) =>
    sorted[
      Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
    ];
  const round = (v) => Math.round(v * 10) / 10;
  return {
    n: sorted.length,
    median: round(at(50)),
    p90: round(at(90)),
    p95: round(at(95)),
    max: round(sorted.at(-1)),
  };
};
const apiPid = () => {
  try {
    return execFileSync("lsof", ["-ti", "tcp:4503", "-sTCP:LISTEN"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")[0];
  } catch {
    return undefined;
  }
};
const rssMb = (pid) => {
  try {
    return Math.round(
      Number(
        execFileSync("ps", ["-o", "rss=", "-p", pid], {
          encoding: "utf8",
        }).trim(),
      ) / 1024,
    );
  } catch {
    return undefined;
  }
};

async function timed(user, path, body) {
  let started = 0;
  const response = await fx.throttled(() => {
    started = performance.now();
    return fetch(api + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...user.headers,
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  });
  const json = await response.json();
  const ms = performance.now() - started;
  assert.equal(response.status, 201, `${path} ${response.status}`);
  return { ms, json };
}

/** Inserts `count` balanced posted journals over the last twelve months. */
async function seedHistory(user, count) {
  const bank = (
    await user.post("/accounts", {
      name: "Benchmark Bank",
      kind: "savings",
      opening: "0",
      openingDate: "2025-01-01",
    })
  ).id;
  const owner = sql(`select id from finora.users where email='${user.email}'`);
  const categories = [
    "Salary",
    "Groceries",
    "Dining",
    "Transport",
    "Shopping",
    "Utilities",
    "Rent",
  ];
  const rows = sql(
    `select name || '|' || id || '|' || ledger_account_id from finora.transaction_categories where user_id='${owner}' and name in (${categories.map((c) => `'${c}'`).join(",")})`,
  )
    .split("\n")
    .map((line) => line.split("|"));
  const id = (name) => rows.find((r) => r[0] === name);
  const values = id("Salary") && id("Rent");
  assert(values, "Benchmark categories missing");
  // One income in nine; expenses rotate across six categories and eight merchants.
  sql(`
    begin;
    create temp table bench on commit drop as
      select gen_random_uuid() as id, n,
        case when n % 9 = 0 then 'income' else 'expense' end as kind,
        (date '2025-12-01' + ((n * 7) % 365) * interval '1 day')::date as day,
        case when n % 9 = 0 then 300000 else 100 + (n % 50) * 25 end as paise,
        (array['Groceries','Dining','Transport','Shopping','Utilities','Rent'])[1 + n % 6] as category,
        (array['Fresh Basket','Cafe Uno','Metro','Style Hub','City Power','Home Lease','Quick Mart','Book Nook'])[1 + n % 8] as merchant
      from generate_series(1, ${count}) n;
    insert into finora.journal_transactions (id, user_id, kind, effective_date, merchant, category_id)
      select b.id, '${owner}'::uuid, b.kind, b.day,
        case when b.kind = 'expense' then b.merchant end,
        c.id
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
    commit;
  `);
  const independent = sql(`
    select
      coalesce(sum(case when j.kind='income' and e.direction='debit' then e.amount end),0)::numeric(14,2) || '|' ||
      coalesce(sum(case when j.kind='expense' and e.direction='credit' then e.amount end),0)::numeric(14,2) || '|' ||
      count(distinct j.id) || '|' ||
      (sum(case when e.direction='debit' then e.amount else 0 end) - sum(case when e.direction='credit' then e.amount else 0 end))::numeric(14,2)
    from finora.journal_transactions j join finora.ledger_entries e on e.journal_id = j.id
    where j.user_id = '${owner}'::uuid and j.effective_date between date '2025-12-01' and date '2026-11-30'`);
  const [income, expenses, journals, imbalance] = independent.split("|");
  return { owner, income, expenses, journals: Number(journals), imbalance };
}

const range = { from: "2025-12-01", to: "2026-11-30" };
const benchmarkIntents = [
  ["summary", { intent: "summary", ...range }],
  ["netWorth", { intent: "netWorth", ...range }],
  ["categories", { intent: "categories", ...range }],
  ["merchants", { intent: "merchants", ...range }],
  [
    "spendingChange",
    {
      intent: "spendingChange",
      from: "2026-11-01",
      to: "2026-11-30",
      compareFrom: "2026-10-01",
      compareTo: "2026-10-31",
    },
  ],
  ["savingsHistory", { intent: "savingsHistory", ...range }],
];

const report = {
  generatedAt: new Date().toISOString(),
  hardware: {
    cpu: cpus()[0]?.model,
    cores: cpus().length,
    memoryGb: Math.round(totalmem() / 2 ** 30),
  },
  runtime:
    "Host Node.js NestJS build (apps/api/dist) + FastAPI on loopback, local Supabase PostgreSQL in Colima (4 CPU, 5 GiB)",
  method: `${warmup} warm-up then ${samples} measured requests per intent and size, paced at ≤2 requests/s; signed tool pipeline via /companion/read; deterministic presentation (no local-model consent).`,
  sizes: {},
};

// Client-side resolution stages (same modules the browser runs).
{
  const now = new Date();
  const questions = [
    "What is my net worth in June 2025?",
    "How much did I spend on Swiggy last month?",
    "Compare my spending with last month",
    "Show my income for 2025",
  ];
  const times = [];
  for (let i = 0; i < 2000; i++) {
    const start = performance.now();
    resolveQuestion(
      questions[i % questions.length],
      {},
      { now, timezone: "Asia/Kolkata" },
    );
    times.push(performance.now() - start);
  }
  report.clientResolution = {
    note: "intent, date and entity resolution together, in-process",
    ...stats(times.slice(200)),
  };
}

const pid = apiPid();
report.apiRssMb = { start: pid && rssMb(pid) };
const onlyOllama = process.env.FINORA_BENCH_ONLY_OLLAMA === "1";
for (const size of onlyOllama ? [] : sizes) {
  const user = await fx.syntheticUser("bench-" + size);
  try {
    await user.consent(fx.companionConsents);
    const seedStart = performance.now();
    const seeded = await seedHistory(user, size);
    const seedMs = performance.now() - seedStart;
    assert.equal(seeded.journals, size);
    assert.equal(seeded.imbalance, "0.00");
    const summary = (
      await timed(user, "/companion/read", { intent: "summary", ...range })
    ).json;
    const value = (label) =>
      summary.metrics.find((m) => m.label === label)?.value;
    assert.equal(
      value("Income"),
      seeded.income,
      "income matches independent SQL",
    );
    assert.equal(
      value("Net expenses"),
      seeded.expenses,
      "expenses match independent SQL",
    );
    const result = {
      seedMs: Math.round(seedMs),
      independentCheck: {
        income: seeded.income,
        expenses: seeded.expenses,
        journals: seeded.journals,
        imbalance: seeded.imbalance,
      },
      intents: {},
    };
    const evidence = [];
    for (const [name, body] of benchmarkIntents) {
      const times = [];
      for (let i = 0; i < warmup + samples; i++) {
        const { ms, json } = await timed(user, "/companion/read", body);
        if (i >= warmup) {
          times.push(ms);
          const start = performance.now();
          browserReply(json);
          evidence.push(performance.now() - start);
        }
        await sleep(paceMs);
      }
      result.intents[name] = stats(times);
      console.log(`${size} ${name}`, JSON.stringify(result.intents[name]));
    }
    result.browserReplyConstruction = stats(evidence);
    result.apiRssMb = pid && rssMb(pid);
    report.sizes[size] = result;
  } finally {
    await user.remove();
  }
}

// Concurrency: 1, 3 and 5 simultaneous owners, each with a distinct ledger.
report.concurrency = {};
if (!onlyOllama) {
  const owners = [];
  try {
    for (let i = 0; i < 5; i++) {
      const user = await fx.syntheticUser("bench-concurrent-" + i);
      await user.post("/accounts", {
        name: "Owner " + i,
        kind: "savings",
        opening: String(1000 * (i + 1)),
        openingDate: "2025-06-01",
      });
      await user.consent(fx.companionConsents);
      owners.push(user);
    }
    for (const level of [1, 3, 5]) {
      const times = [];
      for (let round = 0; round < 6; round++) {
        const batch = owners.slice(0, level);
        const replies = await Promise.all(
          batch.map((user) =>
            timed(user, "/companion/read", {
              intent: "netWorth",
              from: "2025-06-01",
              to: "2025-06-30",
            }),
          ),
        );
        replies.forEach(({ ms, json }, index) => {
          assert.equal(
            json.metrics[0].value,
            `${1000 * (index + 1)}.00`,
            "owner isolation",
          );
          assert(!JSON.stringify(json).includes(owners[(index + 1) % 5].email));
          if (round > 0) times.push(ms);
        });
        await sleep(paceMs * level);
      }
      report.concurrency[level] = {
        ...stats(times),
        ownerIsolation: "each reply matched its own owner's ledger",
      };
      console.log(
        "concurrency",
        level,
        JSON.stringify(report.concurrency[level]),
      );
    }
  } finally {
    for (const user of owners) await user.remove();
  }
  // Live local model: Ollama presentation (plan) and interpretation, Reference A.
}
if (process.env.FINORA_BENCH_OLLAMA !== "0") {
  const user = await fx.syntheticUser("bench-ollama");
  try {
    await fx.referenceA(user, new Date().toISOString().slice(0, 8) + "02");
    await user.consent([
      ...fx.companionConsents,
      "companion_local_reasoning",
      "companion_local_model",
    ]);
    const read = [];
    const engines = {};
    const interpret = [];
    const outcomes = {};
    for (let i = 0; i < warmup + samples; i++) {
      const { ms, json } = await timed(user, "/companion/read", {
        intent: "summary",
      });
      const engine = json.presentation?.mode ?? "missing";
      if (i >= warmup) {
        read.push(ms);
        engines[engine] = (engines[engine] ?? 0) + 1;
      }
      await sleep(paceMs);
      let started = performance.now();
      const response = await fx.throttled(() => {
        started = performance.now();
        return fetch(api + "/companion/interpret", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...user.headers,
            "Idempotency-Key": randomUUID(),
          },
          body: JSON.stringify({
            question: "How much of my earnings did I keep this month",
          }),
          signal: AbortSignal.timeout(30000),
        });
      });
      const body = await response.json().catch(() => ({}));
      if (i >= warmup) {
        interpret.push(performance.now() - started);
        const key =
          response.status < 300
            ? (body.choice?.intent ?? "no choice")
            : "status " + response.status;
        outcomes[key] = (outcomes[key] ?? 0) + 1;
      }
      await sleep(paceMs);
    }
    report.ollama = {
      model: "llama3.2:latest on loopback",
      presentation: { ...stats(read), engines },
      interpretation: { ...stats(interpret), outcomes },
    };
    console.log("ollama", JSON.stringify(report.ollama));
  } finally {
    await user.remove();
  }
}
report.apiRssMb.end = pid && rssMb(pid);
const output = resolve(root, "docs/evaluation/companion-benchmark.json");
if (onlyOllama) {
  const saved = JSON.parse(readFileSync(output, "utf8"));
  saved.ollama = { ...report.ollama, measuredAt: report.generatedAt };
  Object.assign(report, saved);
}
mkdirSync(resolve(root, "docs/evaluation"), { recursive: true });
writeFileSync(
  resolve(root, "docs/evaluation/companion-benchmark.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report, null, 2));
