"use client";

import Link from "next/link";
import type { FinancialReply } from "@/lib/companion-actions";
import { inr } from "@/lib/finance";
import { cardKind, type CardKind } from "@/lib/companion-card-kind";

export { cardKind };

type Metric = FinancialReply["metrics"][number];

const paise = (value: string) => {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return undefined;
  const [, sign, whole, fraction = ""] = match;
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return sign ? -amount : amount;
};

/** Formats a recorded value exactly as the ledger reported it. */
export function formatMetric(metric: Pick<Metric, "value" | "unit">) {
  if (metric.unit === "percent") return signed(metric.value) + "%";
  if (metric.unit === "percentage_points")
    return signed(metric.value) + " percentage points";
  if (metric.unit === "months")
    return signed(metric.value).replace(/\.00$/, "") + " months";
  // Scores and counts are not money.
  if (metric.unit === "score") return signed(metric.value) + " / 100";
  if (metric.unit === "count") return signed(metric.value).replace(/\.00$/, "");
  return inr(metric.value);
}
const signed = (value: string) =>
  /^-?\d+(?:\.\d+)?$/.test(value) ? value : "—";

/** Share of a positive total, to one decimal place, using integer paise. */
function share(part: bigint, total: bigint) {
  if (part <= 0n || total <= 0n) return undefined;
  const tenths = (part * 1000n + total / 2n) / total;
  return `${tenths / 10n}.${tenths % 10n}%`;
}

const headings: Record<CardKind, string> = {
  summary: "Financial summary",
  netWorth: "Net worth",
  accounts: "Account balances",
  breakdown: "Spending breakdown",
  merchants: "Merchant spending",
  comparison: "Period comparison",
  change: "Category changes",
  liabilities: "Liabilities",
  utilization: "Credit utilization",
  savings: "Savings",
  quality: "Statement data quality",
  history: "Recorded history",
  budget: "Monthly budget",
  budgetCategories: "Budget categories",
  goals: "Goals",
  pulse: "FINORA Pulse",
  recurring: "Recurring payments",
  insights: "Insights",
  report: "Report",
  metrics: "Recorded figures",
};

function PeriodLine({
  reply,
  kind,
}: {
  reply: FinancialReply;
  kind: CardKind;
}) {
  if (!reply.period) return null;
  if (kind === "goals")
    return (
      <p className="companion-card-period">As of {reply.period.to}</p>
    );
  if (kind === "budget" || kind === "budgetCategories")
    return (
      <p className="companion-card-period">
        Budget month {reply.period.from.slice(0, 7)} · spending to{" "}
        {reply.period.to}
      </p>
    );
  if (kind === "netWorth" || kind === "accounts" || kind === "liabilities")
    return (
      <p className="companion-card-period">
        Effective {reply.period.to} · end of the reporting period
      </p>
    );
  return (
    <p className="companion-card-period">
      Reporting period {reply.period.from} to {reply.period.to}
      {reply.comparisonPeriod &&
        ` · compared with ${reply.comparisonPeriod.from} to ${reply.comparisonPeriod.to}`}
    </p>
  );
}

function Breakdown({ metrics, label }: { metrics: Metric[]; label: string }) {
  const amounts = metrics.map((metric) => paise(metric.value) ?? 0n);
  const total = amounts.reduce(
    (sum, value) => (value > 0n ? sum + value : sum),
    0n,
  );
  const rank = (value: bigint) =>
    1 + amounts.filter((other) => other > value).length;
  const tied = (value: bigint) =>
    value > 0n && amounts.filter((other) => other === value).length > 1;
  return (
    <dl className="companion-breakdown" aria-label={label}>
      {metrics.map((metric, index) => {
        const amount = amounts[index];
        const portion = share(amount, total);
        return (
          <div key={index}>
            <dt>
              <span className="companion-rank">
                {amount > 0n ? `#${rank(amount)}` : "—"}
              </span>{" "}
              {metric.label}
              {tied(amount) && <span className="companion-tag">Tied</span>}
              {amount < 0n && <span className="companion-tag">Net refund</span>}
            </dt>
            <dd>
              <span className="companion-amount">{formatMetric(metric)}</span>
              {portion && (
                <>
                  <span className="companion-share"> · {portion}</span>
                  <span
                    className="companion-bar"
                    aria-hidden="true"
                    style={{
                      inlineSize: portion,
                    }}
                  />
                </>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Comparison({ reply }: { reply: FinancialReply }) {
  const [current, previous, ...changes] = reply.metrics;
  const byLabel = new Map(changes.map((metric) => [metric.label, metric]));
  const rows = (["Income", "Expenses", "Savings"] as const).map((name) => ({
    name,
    amount: byLabel.get(name + " change"),
    rate: byLabel.get(name + " change rate"),
  }));
  const points = byLabel.get("Savings rate change");
  return (
    <>
      <dl className="companion-grid">
        {current && (
          <div>
            <dt>Current period expenses</dt>
            <dd>{formatMetric(current)}</dd>
          </div>
        )}
        {previous && (
          <div>
            <dt>Previous period expenses</dt>
            <dd>{formatMetric(previous)}</dd>
          </div>
        )}
      </dl>
      <table className="companion-table">
        <caption className="sr-only">
          Changes from the previous period to the current period
        </caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">Difference</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .filter((row) => row.amount)
            .map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{formatMetric(row.amount!)}</td>
                <td>
                  {row.rate
                    ? formatMetric(row.rate)
                    : "Unavailable (previous value was zero)"}
                </td>
              </tr>
            ))}
          {points && (
            <tr>
              <th scope="row">Savings rate</th>
              <td>—</td>
              <td>{formatMetric(points)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function Quality({ reply }: { reply: FinancialReply }) {
  const rows = reply.rows;
  const total = rows ? rows.posted + rows.approvedUnposted : 0;
  return (
    <>
      <dl className="companion-grid">
        <div>
          <dt>Committed statement rows</dt>
          <dd>{rows?.posted ?? 0}</dd>
        </div>
        <div>
          <dt>Approved rows waiting to post</dt>
          <dd>{rows?.approvedUnposted ?? 0}</dd>
        </div>
        <div>
          <dt>Import completeness</dt>
          <dd>
            {total === 0
              ? "No approved statement rows"
              : rows!.approvedUnposted === 0
                ? "All approved rows posted"
                : `${rows!.posted} of ${total} approved rows posted`}
          </dd>
        </div>
      </dl>
      {Boolean(reply.imports?.length) && (
        <ul className="companion-list" aria-label="Statement imports by state">
          {reply.imports!.map((item) => (
            <li key={item.state}>
              {item.state.replaceAll("_", " ")} · {item.count}
            </li>
          ))}
        </ul>
      )}
      <p className="companion-note">
        Rows waiting to post are excluded from balances and reports.
        Reconciliation compares only rows FINORA received from your statements.
      </p>
    </>
  );
}

export function FinancialCard({
  reply,
  focusIndex,
}: {
  reply: FinancialReply;
  focusIndex?: number;
}) {
  const kind = cardKind(reply);
  if (reply.clarification) return null;
  const empty = !reply.metrics.length && kind !== "quality";
  return (
    <section
      className="companion-card"
      aria-label={headings[kind]}
      data-card={kind}
    >
      <header>
        <h4>{headings[kind]}</h4>
        {reply.dataAvailability === "limited" && (
          <span className="companion-tag companion-tag-warn">Limited data</span>
        )}
      </header>
      <PeriodLine reply={reply} kind={kind} />
      {empty ? (
        <p className="companion-note">
          No recorded value is available for this request. FINORA does not
          estimate missing figures.
        </p>
      ) : kind === "comparison" ? (
        <Comparison reply={reply} />
      ) : kind === "quality" ? (
        <Quality reply={reply} />
      ) : kind === "budgetCategories" ? (
        <dl className="companion-list-grid" aria-label="Remaining by category">
          {reply.metrics.map((metric, index) => {
            const over = (paise(metric.value) ?? 0n) < 0n;
            return (
              <div key={index}>
                <dt>
                  {metric.label.replace(/ · remaining$/, "")}
                  {over && (
                    <span className="companion-tag companion-tag-warn">
                      Over limit
                    </span>
                  )}
                </dt>
                <dd>
                  {over
                    ? `${inr(metric.value.slice(1))} over`
                    : `${formatMetric(metric)} left`}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : kind === "breakdown" || kind === "merchants" || kind === "change" ? (
        <Breakdown
          metrics={reply.metrics}
          label={
            kind === "change"
              ? "Change in net expenses by category"
              : headings[kind]
          }
        />
      ) : (
        <dl
          className={
            kind === "history" || kind === "accounts" || kind === "liabilities"
              ? "companion-list-grid"
              : "companion-grid"
          }
        >
          {reply.metrics.map((metric, index) => (
            <div
              key={index}
              className={index === focusIndex ? "companion-focus" : undefined}
            >
              <dt>
                {index === focusIndex ? (
                  <strong>{metric.label}</strong>
                ) : (
                  metric.label
                )}
              </dt>
              <dd>{formatMetric(metric)}</dd>
            </div>
          ))}
        </dl>
      )}
      {(kind === "budget" || kind === "budgetCategories") && (
        <p className="companion-note">
          {reply.limitation}{" "}
          <Link href="/dashboard/budgets">
            {kind === "budgetCategories"
              ? "Review or adjust limits in Budgets"
              : "Open Budgets"}
          </Link>
          . Companion never changes a budget; you review and confirm every
          change there.
        </p>
      )}
      {kind === "goals" && (
        <p className="companion-note">
          {reply.limitation}{" "}
          <Link href="/dashboard/goals">Open Goals</Link>.
        </p>
      )}
      {(kind === "pulse" || kind === "recurring" || kind === "insights" || kind === "report") && (
        <p className="companion-note">
          {reply.limitation}{" "}
          <Link href={kind === "pulse" ? "/dashboard/health-score" : kind === "recurring" ? "/dashboard/insights?tab=recurring" : kind === "report" ? "/dashboard/insights?tab=reports" : "/dashboard/insights"}>
            {kind === "pulse" ? "Open Health Score" : kind === "recurring" ? "Review recurring payments" : kind === "report" ? "Open reports" : "Open Insights"}
          </Link>
          .{kind === "pulse" && " FINORA Pulse is not a credit score."}
          {kind === "recurring" && " FINORA never cancels a subscription for you."}
        </p>
      )}
      {kind === "utilization" && (
        <p className="companion-note">
          Cards without a recorded credit limit are left out. FINORA does not
          hold repayment due dates for cards or loans.
        </p>
      )}
      {kind === "liabilities" && (
        <p className="companion-note">
          Outstanding balances come from posted entries. Repayment dates and
          credit limits appear only where you recorded them.
        </p>
      )}
      {kind === "breakdown" &&
        reply.metrics.some((metric) => (paise(metric.value) ?? 0n) < 0n) && (
          <p className="companion-note">
            A negative category means refunds exceeded purchases. It is left out
            of the share calculation.
          </p>
        )}
    </section>
  );
}

/** Deterministic next questions that each map to a supported ledger tool. */
export function suggestedQuestions(reply: FinancialReply) {
  const kind = cardKind(reply);
  const map: Partial<Record<CardKind, string[]>> = {
    summary: ["What is my savings rate?", "Show spending by category"],
    netWorth: ["Show my account balances", "What do I owe?"],
    savings: ["Compare with last month", "Show my savings history"],
    breakdown: ["Show my top merchants", "Compare with last month"],
    merchants: ["Show spending by category"],
    comparison: ["Which category contributed most to the increase?"],
    accounts: ["What is my net worth?"],
    liabilities: ["What is my credit utilization?"],
    budget: ["Which budget categories are over the limit?", "Show my goal progress"],
    budgetCategories: ["How much budget is left this month?"],
    goals: ["How much should I save each month for my goals?", "How is my emergency fund?"],
    pulse: ["What is pulling my health score down?", "Show my Pulse history"],
    recurring: ["Which subscriptions renew soon?", "Did any subscription get more expensive?"],
    insights: ["Anything unusual in my spending?", "Why did my savings change?"],
    report: ["Compare last month with the month before", "What changed in my savings?"],
    metrics: ["What is my net worth?"],
  };
  return reply.clarification ? [] : (map[kind] ?? []);
}
