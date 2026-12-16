"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PrivateRegion } from "@/components/workspace/privacy";
import { inr, type Category } from "@/lib/finance";
import { planningRead, planningSimulate, planningWrite } from "@/lib/planning-actions";
import {
  key,
  Meter,
  Money,
  monthLabel,
  moneyPattern,
  Notice,
  paise,
  rupees,
  type BudgetAlert,
  type BudgetCategory,
  type BudgetPeriod,
  type BudgetPlan,
  type Rollover,
} from "./shared";

type Suggestions =
  | { status: "insufficient_history"; message: string; basis: { monthsWithData: number } }
  | {
      status: "suggested";
      method: string;
      assumptions: string[];
      basis: { from: string; to: string; monthsWithData: number };
      categories: { categoryId: string; name: string; median: string; suggested: string }[];
      overall: string;
      income: { medianMonthly: string } | null;
    };
type History = {
  months: {
    month: string;
    state: string;
    limit: string;
    spent: string;
    remaining: string;
    utilization: string | null;
    withinBudget: boolean;
    configurationRevision: number;
  }[];
  note: string;
};
type Row = { categoryId: string; limit: string; rollover: Rollover };
type Draft = {
  id?: string;
  expectedRevision?: number;
  name: string;
  recurrence: "monthly" | "once";
  month: string;
  overall: string;
  allowOverallocation: boolean;
  rows: Row[];
};

const statusText = { within: "Within limit", approaching: "Approaching limit", over: "Over limit" } as const;
const rolloverText: Record<Rollover, string> = {
  none: "No carryover",
  positive: "Carry unused amount",
  signed: "Carry unused amount or deficit",
};
const templates = [
  ["student", "Student"],
  ["professional", "Young professional"],
  ["general", "General monthly"],
  ["essentials", "Essential-expense focused"],
  ["custom", "Custom"],
] as const;

function shiftMonth(month: string, offset: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
}

export function BudgetWorkspace({
  plans,
  periods,
  alerts,
  categories,
  suggestions,
  month,
}: {
  plans: BudgetPlan[];
  periods: BudgetPeriod[];
  alerts: BudgetAlert[];
  categories: Category[];
  suggestions: Suggestions;
  month: string;
}) {
  const router = useRouter();
  const open = plans.filter((plan) => plan.status !== "archived");
  const [planId, setPlanId] = useState(periods[0]?.plan.id ?? open[0]?.id ?? "");
  const [viewMonth, setViewMonth] = useState(month);
  const [period, setPeriod] = useState<BudgetPeriod | null>(periods.find((item) => item.plan.id === planId) ?? null);
  const [history, setHistory] = useState<History | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "warn"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const plan = plans.find((item) => item.id === planId);
  const expense = categories.filter((item) => item.classification === "expense" && !item.archivedAt);

  useEffect(() => {
    if (!planId) return;
    let cancelled = false;
    planningRead(`/budgets/${planId}/period?month=${viewMonth}`).then((result) => {
      if (!cancelled) setPeriod(result.data ? (result.data as BudgetPeriod) : null);
    });
    planningRead(`/budgets/${planId}/history?months=6`).then((result) => {
      if (!cancelled) setHistory(result.data ? (result.data as History) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [planId, viewMonth, plans]);

  const newDraft = (): Draft => ({
    name: "Monthly budget",
    recurrence: "monthly",
    month,
    overall: "",
    allowOverallocation: false,
    rows: [],
  });
  const editDraft = (): Draft | null => {
    if (!plan) return null;
    const latest = plan.revisions.at(-1)!;
    return {
      id: plan.id,
      expectedRevision: plan.revision,
      name: plan.name,
      recurrence: plan.recurrence,
      month: plan.recurrence === "once" ? plan.startMonth.slice(0, 7) : viewMonth < month ? month : viewMonth,
      overall: latest.overall,
      allowOverallocation: latest.allowOverallocation,
      rows: latest.categories.map((item) => ({ categoryId: item.categoryId, limit: item.limit, rollover: item.rollover })),
    };
  };

  const lifecycle = (action: "pause" | "resume" | "archive") => {
    if (!plan) return;
    if (action === "archive" && !window.confirm(`Archive “${plan.name}”? Its history stays available; it stops tracking future months.`)) return;
    start(async () => {
      const result =
        action === "archive"
          ? await planningWrite(`/budgets/${plan.id}/archive`, "POST", { expectedRevision: plan.revision }, key())
          : await planningWrite(`/budgets/${plan.id}`, "PATCH", { expectedRevision: plan.revision, status: action === "pause" ? "paused" : "active" }, key());
      setMessage(result.error ? { tone: "error", text: result.error } : { tone: "ok", text: `Budget ${action === "archive" ? "archived" : action === "pause" ? "paused" : "resumed"}.` });
      router.refresh();
    });
  };

  const markAlert = (alert: BudgetAlert, action: "read" | "dismiss") =>
    start(async () => {
      await planningWrite(`/budgets/alerts/${alert.id}`, "POST", { action }, key());
      router.refresh();
    });

  if (draft)
    return (
      <BudgetWizard
        draft={draft}
        categories={expense}
        suggestions={suggestions}
        month={month}
        onCancel={() => setDraft(null)}
        onSaved={(id, text) => {
          setDraft(null);
          setPlanId(id);
          setMessage({ tone: "ok", text });
          router.refresh();
        }}
      />
    );

  return (
    <div className="finance-stack plan-stack">
      <div className="section-top">
        <div>
          <p className="eyebrow">PLANNING</p>
          <h1>Budgets</h1>
          <p className="muted">Monthly limits measured against your posted ledger. Transfers, card repayments and loan principal are not spending.</p>
        </div>
        <div className="button-row">
          <Button onClick={() => setDraft(newDraft())}>Create budget</Button>
          {plan && plan.status !== "archived" && (
            <Button variant="outline" onClick={() => setDraft(editDraft())}>
              Edit limits
            </Button>
          )}
        </div>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!open.length ? (
        <section className="panel finance-panel plan-empty">
          <h2>Create your first budget</h2>
          <p className="muted">
            Set an overall monthly limit and optional category limits. FINORA measures net spending from posted transactions, counting refunds as reductions.
          </p>
          <Button onClick={() => setDraft(newDraft())}>Create budget</Button>
        </section>
      ) : (
        <>
          <div className="plan-toolbar" role="group" aria-label="Budget and month">
            <label className="field">
              <span>Budget</span>
              <select value={planId} onChange={(event) => setPlanId(event.target.value)}>
                {plans.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.status !== "active" ? ` (${item.status})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="plan-month" aria-live="polite">
              <Button variant="quiet" aria-label="Previous month" onClick={() => setViewMonth(shiftMonth(viewMonth, -1))}>
                ‹
              </Button>
              <strong>{monthLabel(viewMonth)}</strong>
              <Button variant="quiet" aria-label="Next month" onClick={() => setViewMonth(shiftMonth(viewMonth, 1))} disabled={viewMonth >= shiftMonth(month, 1)}>
                ›
              </Button>
            </div>
            {plan && (
              <div className="button-row">
                {plan.status === "active" && (
                  <Button variant="quiet" onClick={() => lifecycle("pause")} disabled={pending}>
                    Pause
                  </Button>
                )}
                {plan.status === "paused" && (
                  <Button variant="quiet" onClick={() => lifecycle("resume")} disabled={pending}>
                    Resume
                  </Button>
                )}
                {plan.status !== "archived" && (
                  <Button variant="quiet" onClick={() => lifecycle("archive")} disabled={pending}>
                    Archive
                  </Button>
                )}
              </div>
            )}
          </div>
          {!period ? (
            <section className="panel finance-panel">
              <p className="empty">This budget has no period for {monthLabel(viewMonth)}.</p>
            </section>
          ) : (
            <BudgetPeriodView period={period} history={history} onAdjust={() => setDraft(editDraft())} />
          )}
          {period && plan && plan.status !== "archived" && period.state !== "complete" && (
            <AdjustSimulator period={period} onApplied={(text) => { setMessage({ tone: "ok", text }); router.refresh(); }} />
          )}
          <AlertList alerts={alerts} onMark={markAlert} pending={pending} />
        </>
      )}
      <SuggestionPanel suggestions={suggestions} onUse={(rows, overall) => setDraft({ ...newDraft(), overall, rows })} />
    </div>
  );
}

function BudgetPeriodView({ period, history, onAdjust }: { period: BudgetPeriod; history: History | null; onAdjust: () => void }) {
  const overallTone =
    paise(period.overall.spent)! > paise(period.overall.limit)! ? "over" : Number(period.overall.utilization ?? 0) >= 80 ? "approaching" : "within";
  return (
    <>
      <section className="panel finance-panel plan-hero" aria-labelledby="budget-overall">
        <div className="plan-hero-head">
          <div>
            <h2 id="budget-overall">{period.plan.name}</h2>
            <p className="muted">
              {period.period.start} to {period.period.endInclusive} ·{" "}
              {period.state === "current" ? `day ${period.pace.elapsed} of ${period.pace.days}` : period.state === "complete" ? "completed month" : "upcoming month"}
              {period.configuration.edited && ` · limits revised (revision ${period.configuration.revision})`}
            </p>
          </div>
          <span className="plan-chip" data-tone={overallTone}>
            {statusText[overallTone]}
          </span>
        </div>
        <PrivateRegion>
          <dl className="plan-figures">
            <div>
              <dt>Spent</dt>
              <dd>
                <Money value={period.overall.spent} />
              </dd>
            </div>
            <div>
              <dt>Limit</dt>
              <dd>
                <Money value={period.overall.limit} />
              </dd>
            </div>
            <div>
              <dt>{paise(period.overall.remaining)! < 0n ? "Over by" : "Remaining"}</dt>
              <dd>
                <Money value={period.overall.remaining.replace(/^-/, "")} />
              </dd>
            </div>
            <div>
              <dt>Used</dt>
              <dd>{period.overall.utilization === null ? "Not available (zero limit)" : `${period.overall.utilization}%`}</dd>
            </div>
          </dl>
          <Meter value={period.overall.utilization} label="Overall budget used" tone={overallTone} />
          {period.state === "current" && (
            <div className="plan-pace">
              <p>
                At an even pace you would have spent <Money value={period.pace.expectedToDate} /> by today.
                {period.pace.projected && (
                  <>
                    {" "}
                    Constant-pace month-end estimate: <Money value={period.pace.projected} />
                    {period.pace.projectedOverspend && (
                      <strong className="plan-warn">
                        {" "}
                        (about <Money value={period.pace.projectedOverspend} /> over)
                      </strong>
                    )}
                    .
                  </>
                )}
              </p>
              {period.pace.projectionNote && <p className="muted small">{period.pace.projectionNote}</p>}
              {period.pace.dailyAllowance && (
                <p>
                  <strong>Daily planning allowance:</strong> <Money value={period.pace.dailyAllowance} /> for the remaining {period.pace.remainingDays} days.{" "}
                  <span className="muted small">{period.pace.allowanceNote}</span>
                </p>
              )}
            </div>
          )}
          <dl className="plan-allocation">
            <div>
              <dt>Category limits</dt>
              <dd>
                <Money value={period.allocation.categoryLimits} />
              </dd>
            </div>
            <div>
              <dt>Unallocated</dt>
              <dd>
                <Money value={period.allocation.unallocated} />
              </dd>
            </div>
            {paise(period.allocation.overallocated)! > 0n && (
              <div>
                <dt>Overallocated</dt>
                <dd className="plan-warn">
                  <Money value={period.allocation.overallocated} />
                </dd>
              </div>
            )}
          </dl>
        </PrivateRegion>
      </section>
      <section className="panel finance-panel" aria-labelledby="budget-categories">
        <div className="plan-section-head">
          <h2 id="budget-categories">Categories</h2>
          <Button variant="quiet" onClick={onAdjust}>
            Edit limits
          </Button>
        </div>
        {!period.categories.length ? (
          <p className="empty">This budget has an overall limit only. Add category limits to track each category.</p>
        ) : (
          <PrivateRegion>
            <ul className="plan-categories">
              {period.categories.map((item) => (
                <CategoryCard key={item.categoryId} item={item} />
              ))}
            </ul>
          </PrivateRegion>
        )}
        {period.unbudgeted.length > 0 && (
          <PrivateRegion>
            <h3 className="plan-subhead">Spending without a category limit</h3>
            <ul className="demo-list">
              {period.unbudgeted.map((item) => (
                <li key={item.name}>
                  {item.name}
                  <strong>
                    <Money value={item.spent} />
                  </strong>
                </li>
              ))}
            </ul>
          </PrivateRegion>
        )}
      </section>
      <section className="panel finance-panel" aria-labelledby="budget-history">
        <h2 id="budget-history">Recent months</h2>
        {!history ? (
          <p className="empty">Loading history…</p>
        ) : (
          <PrivateRegion>
            <div className="plan-history-chart" aria-hidden="true">
              {history.months.map((item) => (
                <div key={item.month} className="plan-history-bar" data-tone={item.withinBudget ? "within" : "over"}>
                  <span style={{ blockSize: `${Math.min(100, Number(item.utilization ?? 0))}%` }} />
                  <small>{item.month.slice(0, 7)}</small>
                </div>
              ))}
            </div>
            <table className="plan-table">
              <caption className="sr-only">Budget history by month</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Limit</th>
                  <th scope="col">Spent</th>
                  <th scope="col">Remaining</th>
                  <th scope="col">Used</th>
                </tr>
              </thead>
              <tbody>
                {history.months.map((item) => (
                  <tr key={item.month}>
                    <th scope="row">
                      {monthLabel(item.month)}
                      {item.state === "current" && " (in progress)"}
                    </th>
                    <td>{inr(item.limit)}</td>
                    <td>{inr(item.spent)}</td>
                    <td className={item.withinBudget ? undefined : "plan-warn"}>{inr(item.remaining)}</td>
                    <td>{item.utilization === null ? "—" : `${item.utilization}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">{history.note}</p>
          </PrivateRegion>
        )}
      </section>
    </>
  );
}

function CategoryCard({ item }: { item: BudgetCategory }) {
  const over = paise(item.remaining)! < 0n;
  return (
    <li className="plan-category" data-tone={item.status}>
      <div className="plan-category-head">
        <h3>{item.name}</h3>
        <span className="plan-chip" data-tone={item.status}>
          {statusText[item.status]}
        </span>
      </div>
      <p className="plan-category-figure">
        <Money value={item.spent} /> of <Money value={item.available} />
      </p>
      <Meter value={item.utilization} label={`${item.name} budget used`} tone={item.status} />
      <p className="small">
        {over ? (
          <strong className="plan-warn">
            Over by <Money value={item.overspent} />
          </strong>
        ) : (
          <>
            <Money value={item.remaining} /> left
          </>
        )}
        {item.utilization !== null && ` · ${item.utilization}% used`}
      </p>
      {(paise(item.carryover)! !== 0n || paise(item.deficit)! > 0n) && (
        <p className="muted small">
          Base <Money value={item.base} />, carryover <Money value={item.carryover} />
          {item.carriedFrom && ` from ${monthLabel(item.carriedFrom.month)}`}
          {paise(item.deficit)! > 0n && (
            <>
              {" "}
              · unresolved deficit <Money value={item.deficit} />
            </>
          )}
        </p>
      )}
      <p className="muted small">{rolloverText[item.rollover]}</p>
    </li>
  );
}

function AlertList({ alerts, onMark, pending }: { alerts: BudgetAlert[]; onMark: (alert: BudgetAlert, action: "read" | "dismiss") => void; pending: boolean }) {
  const visible = alerts.filter((item) => !item.dismissed);
  return (
    <section className="panel finance-panel" aria-labelledby="budget-alerts">
      <h2 id="budget-alerts">Alerts</h2>
      {!visible.length ? (
        <p className="empty">No budget alerts. FINORA adds one when spending reaches 50%, 80% or 100% of a limit, goes over, or is projected to go over.</p>
      ) : (
        <ul className="plan-alerts">
          {visible.slice(0, 20).map((alert) => (
            <li key={alert.id} data-read={alert.read}>
              <div>
                <strong>{alert.message}</strong>
                <p className="muted small">
                  {alert.planName} · {monthLabel(alert.month)} · {new Date(alert.createdAt).toLocaleDateString("en-IN")}
                </p>
              </div>
              <div className="button-row">
                {!alert.read && (
                  <Button variant="quiet" onClick={() => onMark(alert, "read")} disabled={pending}>
                    Mark read
                  </Button>
                )}
                <Button variant="quiet" onClick={() => onMark(alert, "dismiss")} disabled={pending}>
                  Dismiss
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SuggestionPanel({ suggestions, onUse }: { suggestions: Suggestions; onUse: (rows: Row[], overall: string) => void }) {
  return (
    <section className="panel finance-panel" aria-labelledby="budget-suggestions">
      <h2 id="budget-suggestions">Suggestions from your history</h2>
      {suggestions.status === "insufficient_history" ? (
        <p className="empty">
          {suggestions.message} ({suggestions.basis.monthsWithData} of 3 months recorded.)
        </p>
      ) : (
        <PrivateRegion>
          <p className="muted small">
            {suggestions.method} Based on {suggestions.basis.monthsWithData} months from {suggestions.basis.from} to {suggestions.basis.to}.
          </p>
          <table className="plan-table">
            <caption className="sr-only">Suggested category limits</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Median month</th>
                <th scope="col">Suggested limit</th>
              </tr>
            </thead>
            <tbody>
              {suggestions.categories.map((item) => (
                <tr key={item.categoryId}>
                  <th scope="row">{item.name}</th>
                  <td>{inr(item.median)}</td>
                  <td>{inr(item.suggested)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="muted small">
            {suggestions.assumptions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Button
            variant="outline"
            onClick={() =>
              onUse(
                suggestions.categories.map((item) => ({ categoryId: item.categoryId, limit: item.suggested, rollover: "none" })),
                suggestions.overall,
              )
            }
          >
            Start a budget from these
          </Button>
        </PrivateRegion>
      )}
    </section>
  );
}

function AdjustSimulator({ period, onApplied }: { period: BudgetPeriod; onApplied: (text: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<null | {
    basedOn: { revision: number; month: string };
    overall: { current: string; proposed: string; remainingProposed: string };
    categories: { categoryId: string; name: string; current: string; proposed: string; difference: string; remainingProposed: string }[];
    allocation: { overallocated: string; unallocated: string };
    assumptions: string[];
    proposal: Record<string, unknown> & { allowOverallocation: boolean };
  }>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!period.categories.length) return null;
  const simulate = () =>
    start(async () => {
      setError(null);
      setConfirmed(false);
      const changes = Object.entries(values)
        .filter(([, value]) => value.trim())
        .map(([categoryId, value]) => ({ categoryId, kind: "set", value: value.trim() }));
      if (changes.some((item) => !moneyPattern.test(item.value))) return setError("Enter amounts in rupees, up to two decimals.");
      const response = await planningSimulate(`/budgets/${period.plan.id}/simulate`, { month: period.month.slice(0, 7), changes });
      if (response.error) setError(response.error);
      else setResult(response.data as typeof result);
    });
  const apply = () =>
    start(async () => {
      if (!result) return;
      const response = await planningWrite(`/budgets/${period.plan.id}`, "PATCH", result.proposal, key());
      if (response.error) {
        setError(response.status === 409 ? "This budget changed after the simulation. Run the simulation again before applying." : response.error);
        setResult(null);
      } else {
        setResult(null);
        setValues({});
        onApplied(`New limits apply from ${monthLabel(result.basedOn.month)}. Earlier months keep their limits.`);
      }
    });
  return (
    <section className="panel finance-panel" aria-labelledby="budget-simulator">
      <h2 id="budget-simulator">Try an adjustment</h2>
      <p className="muted small">Hypothetical: nothing changes until you review the result and confirm it.</p>
      <div className="plan-grid">
        {period.categories.map((item) => (
          <label className="field" key={item.categoryId}>
            <span>
              {item.name} (now {inr(item.base)})
            </span>
            <input
              inputMode="decimal"
              placeholder={item.base}
              value={values[item.categoryId] ?? ""}
              onChange={(event) => setValues({ ...values, [item.categoryId]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <Button variant="outline" onClick={simulate} disabled={pending}>
        Simulate
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <PrivateRegion>
          <table className="plan-table">
            <caption>Simulated limits for {monthLabel(result.basedOn.month)}</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Current</th>
                <th scope="col">Proposed</th>
                <th scope="col">Remaining after</th>
              </tr>
            </thead>
            <tbody>
              {result.categories.map((item) => (
                <tr key={item.categoryId}>
                  <th scope="row">{item.name}</th>
                  <td>{inr(item.current)}</td>
                  <td>{inr(item.proposed)}</td>
                  <td>{inr(item.remainingProposed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {paise(result.allocation.overallocated)! > 0n && (
            <Notice tone="warn">Category limits would exceed the overall limit by {inr(result.allocation.overallocated)}.</Notice>
          )}
          <label className="plan-confirm">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            I reviewed these limits and want to apply them from {monthLabel(result.basedOn.month)}
            {result.proposal.allowOverallocation ? ", including the overallocation" : ""}.
          </label>
          <Button onClick={apply} disabled={!confirmed || pending}>
            Apply limits
          </Button>
        </PrivateRegion>
      )}
    </section>
  );
}

function BudgetWizard({
  draft: initial,
  categories,
  suggestions,
  month,
  onCancel,
  onSaved,
}: {
  draft: Draft;
  categories: Category[];
  suggestions: Suggestions;
  month: string;
  onCancel: () => void;
  onSaved: (id: string, text: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [step, setStep] = useState(initial.id ? 2 : 1);
  const [template, setTemplate] = useState("custom");
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, start] = useTransition();
  const [submission] = useState(key);
  const names = new Map(categories.map((item) => [item.id, item.name]));
  const totals = useMemo(() => {
    const overall = paise(draft.overall || "0") ?? 0n;
    const limits = draft.rows.reduce((sum, row) => sum + (paise(row.limit || "0") ?? 0n), 0n);
    return { overall, limits, unallocated: overall - limits };
  }, [draft]);
  const valid =
    moneyPattern.test(draft.overall) &&
    draft.name.trim().length > 0 &&
    draft.rows.every((row) => row.categoryId && moneyPattern.test(row.limit)) &&
    new Set(draft.rows.map((row) => row.categoryId)).size === draft.rows.length;

  const applyTemplate = () =>
    start(async () => {
      setError(null);
      if (!moneyPattern.test(draft.overall)) return setError("Enter the overall monthly limit first.");
      if (template === "custom") return setStep(2);
      const result = await planningSimulate("/budgets/templates/preview", { template, overall: draft.overall });
      if (result.error) return setError(result.error);
      const preview = result.data as { categories: { categoryId: string; limit: string }[] };
      setDraft({ ...draft, rows: preview.categories.map((item) => ({ categoryId: item.categoryId, limit: item.limit, rollover: "none" })) });
      setStep(2);
    });

  const save = () =>
    start(async () => {
      setError(null);
      const body = {
        overall: draft.overall,
        allowOverallocation: totals.unallocated < 0n,
        categories: draft.rows.map((row) => ({ categoryId: row.categoryId, limit: row.limit, rollover: row.rollover })),
      };
      const result = draft.id
        ? await planningWrite(`/budgets/${draft.id}`, "PATCH", { expectedRevision: draft.expectedRevision, name: draft.name, ...(draft.recurrence === "monthly" ? { effectiveMonth: draft.month } : {}), ...body }, submission)
        : await planningWrite("/budgets", "POST", { name: draft.name, recurrence: draft.recurrence, month: draft.month, ...body }, submission);
      if (result.error)
        return setError(result.status === 409 && draft.id ? "This budget changed since you opened the editor. Close it and try again." : result.error);
      const saved = result.data as { id: string };
      onSaved(saved.id, draft.id ? `Limits saved. They apply from ${monthLabel(draft.month)}; earlier months keep their limits.` : "Budget created.");
    });

  return (
    <div className="finance-stack plan-stack">
      <div className="section-top">
        <div>
          <p className="eyebrow">{draft.id ? "EDIT BUDGET" : "NEW BUDGET"}</p>
          <h1>{draft.id ? `Edit ${draft.name}` : "Create a budget"}</h1>
        </div>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <ol className="plan-steps" aria-label="Steps">
        {["Basics", "Category limits", "Review"].map((label, index) => (
          <li key={label} aria-current={step === index + 1 ? "step" : undefined}>
            {index + 1}. {label}
          </li>
        ))}
      </ol>
      {error && <Notice tone="error">{error}</Notice>}
      {step === 1 && (
        <section className="panel finance-panel">
          <div className="plan-grid">
            <label className="field">
              <span>Name</span>
              <input value={draft.name} maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label className="field">
              <span>Overall monthly limit (₹)</span>
              <input inputMode="decimal" value={draft.overall} onChange={(event) => setDraft({ ...draft, overall: event.target.value.trim() })} />
            </label>
            <label className="field">
              <span>Starts</span>
              <input type="month" value={draft.month} min={shiftMonth(month, -12)} max={shiftMonth(month, 24)} onChange={(event) => setDraft({ ...draft, month: event.target.value })} />
            </label>
            <label className="field">
              <span>Repeats</span>
              <select value={draft.recurrence} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value as Draft["recurrence"] })}>
                <option value="monthly">Every month</option>
                <option value="once">This month only</option>
              </select>
            </label>
          </div>
          <fieldset className="plan-templates">
            <legend>Starting point</legend>
            {templates.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="template" value={value} checked={template === value} onChange={() => setTemplate(value)} />
                {label}
              </label>
            ))}
          </fieldset>
          <p className="muted small">Templates split your overall limit across common categories as an editable starting point, not a recommendation.</p>
          {suggestions.status === "suggested" && (
            <p className="muted small">Your recent median monthly spending across categories is {inr(suggestions.overall)}.</p>
          )}
          <Button onClick={applyTemplate} disabled={pending}>
            Continue
          </Button>
        </section>
      )}
      {step === 2 && (
        <section className="panel finance-panel">
          {draft.id && draft.recurrence === "monthly" && (
            <label className="field">
              <span>Apply from</span>
              <input type="month" value={draft.month} min={month} max={shiftMonth(month, 24)} onChange={(event) => setDraft({ ...draft, month: event.target.value })} />
            </label>
          )}
          {draft.id && (
            <label className="field">
              <span>Overall monthly limit (₹)</span>
              <input inputMode="decimal" value={draft.overall} onChange={(event) => setDraft({ ...draft, overall: event.target.value.trim() })} />
            </label>
          )}
          <ul className="plan-rows">
            {draft.rows.map((row, index) => (
              <li key={index}>
                <label className="field">
                  <span>Category</span>
                  <select
                    value={row.categoryId}
                    onChange={(event) => setDraft({ ...draft, rows: draft.rows.map((item, i) => (i === index ? { ...item, categoryId: event.target.value } : item)) })}
                  >
                    <option value="">Choose a category</option>
                    {categories.map((item) => (
                      <option key={item.id} value={item.id} disabled={draft.rows.some((other, i) => i !== index && other.categoryId === item.id)}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Limit (₹)</span>
                  <input
                    inputMode="decimal"
                    value={row.limit}
                    onChange={(event) => setDraft({ ...draft, rows: draft.rows.map((item, i) => (i === index ? { ...item, limit: event.target.value.trim() } : item)) })}
                  />
                </label>
                <label className="field">
                  <span>Unused amount</span>
                  <select
                    value={row.rollover}
                    onChange={(event) => setDraft({ ...draft, rows: draft.rows.map((item, i) => (i === index ? { ...item, rollover: event.target.value as Rollover } : item)) })}
                  >
                    <option value="none">Does not carry over</option>
                    <option value="positive">Carries over (surplus only)</option>
                    <option value="signed">Carries over, deficits too</option>
                  </select>
                </label>
                <Button variant="quiet" aria-label={`Remove ${names.get(row.categoryId) ?? "category"}`} onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, i) => i !== index) })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <Button variant="outline" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { categoryId: "", limit: "", rollover: "none" }] })} disabled={draft.rows.length >= 40}>
            Add category limit
          </Button>
          <p className="muted small" aria-live="polite">
            Category limits {inr(rupees(totals.limits))} of {inr(rupees(totals.overall))} ·{" "}
            {totals.unallocated >= 0n ? `${inr(rupees(totals.unallocated))} unallocated` : `${inr(rupees(-totals.unallocated))} over the overall limit`}
          </p>
          <div className="button-row">
            {!draft.id && (
              <Button variant="quiet" onClick={() => setStep(1)}>
                Back
              </Button>
            )}
            <Button onClick={() => (valid ? setStep(3) : setError("Choose each category once and enter amounts in rupees (up to two decimals)."))}>Review</Button>
          </div>
        </section>
      )}
      {step === 3 && (
        <section className="panel finance-panel">
          <h2>Review</h2>
          <dl className="plan-figures">
            <div>
              <dt>Overall limit</dt>
              <dd>{inr(rupees(totals.overall))}</dd>
            </div>
            <div>
              <dt>Category limits</dt>
              <dd>{inr(rupees(totals.limits))}</dd>
            </div>
            <div>
              <dt>{totals.unallocated >= 0n ? "Unallocated" : "Overallocated"}</dt>
              <dd className={totals.unallocated < 0n ? "plan-warn" : undefined}>{inr(rupees(totals.unallocated < 0n ? -totals.unallocated : totals.unallocated))}</dd>
            </div>
            <div>
              <dt>{draft.id ? "Applies from" : "Starts"}</dt>
              <dd>{monthLabel(draft.month)}</dd>
            </div>
          </dl>
          <ul className="demo-list">
            {draft.rows.map((row) => (
              <li key={row.categoryId}>
                {names.get(row.categoryId)} · {rolloverText[row.rollover]}
                <strong>{inr(row.limit)}</strong>
              </li>
            ))}
          </ul>
          {totals.unallocated < 0n && <Notice tone="warn">Category limits exceed the overall limit. The overall limit still caps total spending.</Notice>}
          <label className="plan-confirm">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            I confirm these limits{totals.unallocated < 0n ? ", including the overallocation" : ""}.
          </label>
          <div className="button-row">
            <Button variant="quiet" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button onClick={save} disabled={!confirmed || pending}>
              {draft.id ? "Save limits" : "Create budget"}
            </Button>
          </div>
        </section>
      )}
      <p className="muted small">
        Budgets never move money. <Link href="/dashboard/transactions">Review transactions</Link> to correct categories.
      </p>
    </div>
  );
}
