// Phase 7 entry Gate E: reproduces the Phase 6 stale-statistics slowdown and
// compares the original monthly-expense query with the plan-robust rewrite.
//
// A disposable synthetic user receives N balanced journals by direct SQL bulk
// insert (as the benchmark does). Immediately afterwards — before autovacuum's
// analyze has run — both query forms are EXPLAIN ANALYZEd under a 20 s
// statement timeout. ANALYZE is then run and both are measured again. The
// synthetic user is removed through account deletion. Results are written to
// docs/evaluation/query-plan-investigation.json.
//
// Usage: node --env-file=.env scripts/investigate-query-plans.mjs [count]
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { syntheticUser } from "./lib/companion-fixtures.mjs";

const count = Number(process.argv[2] ?? 10000);
const sql = (query) =>
  execFileSync("docker", ["exec", "-i", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"], {
    input: query,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
const stats = () =>
  sql(`select relname || '=' || n_live_tup || '/' || coalesce(to_char(last_autoanalyze,'HH24:MI:SS'),'never') from pg_stat_user_tables where schemaname='finora' and relname in ('journal_transactions','ledger_entries') order by 1`).split("\n");

const original = (owner, from, until) => `
  SELECT date_trunc('month', j.effective_date)::date AS month,
    coalesce(c.id, a.id)::text AS key, c.id::text AS "categoryId",
    coalesce(c.name, a.name) AS name, (c.archived_at IS NOT NULL) AS archived,
    sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
  FROM finora.journal_transactions j
  JOIN finora.ledger_entries e ON e.journal_id=j.id AND e.user_id=j.user_id
  JOIN finora.ledger_accounts a ON a.id=e.ledger_account_id AND a.user_id=j.user_id AND a.classification='expense'
  LEFT JOIN finora.transaction_categories c ON c.user_id=j.user_id AND c.ledger_account_id=a.id
  WHERE j.user_id='${owner}'::uuid AND j.effective_date >= '${from}'::date AND j.effective_date < '${until}'::date
  GROUP BY 1, 2, 3, 4, 5`;
// Journals in the date range drive the plan; each journal's entries are
// fetched through the journal_id index (LATERAL with an OFFSET 0 fence, which
// stops the planner flattening the subquery back into the misestimated join),
// so the work stays linear in the number of journals whatever the planner
// believes about a new owner's row counts.
const robust = (owner, from, until) => `
  WITH per_account AS MATERIALIZED (
    SELECT date_trunc('month', j.effective_date)::date AS month, e.ledger_account_id,
      sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END) AS amount
    FROM finora.journal_transactions j
    CROSS JOIN LATERAL (
      SELECT le.ledger_account_id, le.direction, le.amount FROM finora.ledger_entries le
      WHERE le.journal_id = j.id AND le.user_id = j.user_id
      OFFSET 0
    ) e
    WHERE j.user_id='${owner}'::uuid AND j.effective_date >= '${from}'::date AND j.effective_date < '${until}'::date
    GROUP BY 1, 2
  )
  SELECT p.month, coalesce(c.id, a.id)::text AS key, c.id::text AS "categoryId",
    coalesce(c.name, a.name) AS name, (c.archived_at IS NOT NULL) AS archived,
    sum(p.amount) AS amount
  FROM per_account p
  JOIN finora.ledger_accounts a ON a.id=p.ledger_account_id AND a.user_id='${owner}'::uuid AND a.classification='expense'
  LEFT JOIN finora.transaction_categories c ON c.user_id='${owner}'::uuid AND c.ledger_account_id=a.id
  GROUP BY 1, 2, 3, 4, 5`;

function measure(label, query) {
  try {
    const plan = JSON.parse(sql(`set statement_timeout = '20s'; explain (analyze, format json) ${query}`))[0];
    const shape = [];
    const walk = (node, depth) => {
      shape.push(`${" ".repeat(depth * 2)}${node["Node Type"]}${node["Index Name"] ? " " + node["Index Name"] : ""} est=${node["Plan Rows"]} actual=${node["Actual Rows"]}x${node["Actual Loops"]}`);
      for (const child of node.Plans ?? []) walk(child, depth + 1);
    };
    walk(plan.Plan, 0);
    return { label, ms: Math.round(plan["Execution Time"] * 10) / 10, timedOut: false, shape };
  } catch (error) {
    return { label, ms: null, timedOut: /statement timeout/.test(String(error.stderr ?? error.message)), error: String(error.stderr ?? error.message).slice(0, 200) };
  }
}

const user = await syntheticUser("plan-investigation");
const report = { count, generatedAt: new Date().toISOString(), runs: [] };
try {
  const bank = (await user.post("/accounts", { name: "Plan Bank", kind: "savings", opening: "0", openingDate: "2025-01-01" })).id;
  const owner = sql(`select id from finora.users where email='${user.email}'`);
  report.statsBefore = stats();
  sql(`
    begin;
    create temp table bench on commit drop as
      select gen_random_uuid() as id, n,
        case when n % 9 = 0 then 'income' else 'expense' end as kind,
        (date '2026-12-01' - ((n * 7) % 365))::date as day,
        case when n % 9 = 0 then 300000 else 100 + (n % 50) * 25 end as paise,
        (array['Groceries','Dining','Transport','Shopping','Utilities','Rent'])[1 + n % 6] as category
      from generate_series(1, ${count}) n;
    insert into finora.journal_transactions (id, user_id, kind, effective_date, merchant, category_id)
      select b.id, '${owner}'::uuid, b.kind, b.day, 'Plan Store', c.id
      from bench b join finora.transaction_categories c
        on c.user_id = '${owner}'::uuid and c.name = case when b.kind = 'income' then 'Salary' else b.category end;
    insert into finora.ledger_entries (id, user_id, journal_id, ledger_account_id, direction, amount)
      select gen_random_uuid(), '${owner}'::uuid, b.id, line.account, line.direction::finora."LedgerDirection", b.paise / 100.0
      from bench b join finora.transaction_categories c
        on c.user_id = '${owner}'::uuid and c.name = case when b.kind = 'income' then 'Salary' else b.category end
      cross join lateral (values
        (case when b.kind = 'income' then '${bank}'::uuid else c.ledger_account_id end, 'debit'),
        (case when b.kind = 'income' then c.ledger_account_id else '${bank}'::uuid end, 'credit')
      ) line(account, direction);
    update finora.journal_transactions set sealed = true where user_id = '${owner}'::uuid and sealed = false;
    commit;`);
  report.statsAfterInsert = stats();
  const range = ["2025-12-01", "2027-01-01"];
  report.runs.push(measure("original, statistics as left by the bulk insert", original(owner, ...range)));
  report.runs.push(measure("robust, statistics as left by the bulk insert", robust(owner, ...range)));
  const a = sql(`select count(*) || '|' || coalesce(sum(amount),0) from (${original(owner, ...range)}) x`);
  const b = sql(`select count(*) || '|' || coalesce(sum(amount),0) from (${robust(owner, ...range)}) x`);
  report.resultsIdentical = a === b;
  report.resultSignature = a;
  sql("analyze finora.journal_transactions; analyze finora.ledger_entries;");
  report.statsAfterAnalyze = stats();
  report.runs.push(measure("original, after ANALYZE", original(owner, ...range)));
  report.runs.push(measure("robust, after ANALYZE", robust(owner, ...range)));
} finally {
  await user.remove();
}
writeFileSync(resolve(import.meta.dirname, "../docs/evaluation/query-plan-investigation.json"), JSON.stringify(report, null, 2) + "\n");
for (const run of report.runs) console.log(run.label, run.ms === null ? (run.timedOut ? "TIMEOUT >20s" : run.error) : run.ms + " ms", "\n  " + (run.shape ?? []).slice(0, 9).join("\n  "));
console.log({ statsAfterInsert: report.statsAfterInsert, identical: report.resultsIdentical, signature: report.resultSignature });
