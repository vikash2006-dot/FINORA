"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PrivateRegion } from "@/components/workspace/privacy";
import { inr, type Category } from "@/lib/finance";
import { planningRead, planningSimulate, planningWrite } from "@/lib/planning-actions";
import { intelligenceCall } from "@/lib/intelligence-actions";
import { key, Meter, Money, moneyPattern, Notice, paise, type Funding, type GoalView } from "./shared";

const goalTypes = [
  ["emergency", "Emergency fund"],
  ["electronics", "Electronics"],
  ["education", "Education"],
  ["travel", "Travel"],
  ["vehicle", "Vehicle"],
  ["home", "Home"],
  ["family", "Family"],
  ["savings", "General savings"],
  ["custom", "Custom"],
] as const;
const statusText = {
  on_track: "On track for target date",
  needs_more: "Needs a larger monthly contribution",
  reached: "Target reached",
  no_target_date: "No target date",
  no_contribution_opportunities: "No monthly contributions left before target date",
} as const;
type Detail = GoalView & {
  events: { id: string; kind: "allocate" | "release"; accountId: string; amount: string; note: string | null; createdAt: string }[];
  funding: Funding;
};

export function GoalsWorkspace({
  goals,
  funding,
  categories,
  hint,
}: {
  goals: GoalView[];
  funding: Funding;
  categories: Category[];
  hint: { monthsWithData: number; medianMonthlySavings: string | null; note: string };
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(goals[0]?.id ?? null);
  const [creating, setCreating] = useState(!goals.length);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const done = (text: string) => {
    setMessage({ tone: "ok", text });
    router.refresh();
  };
  const emergency = goals.find((goal) => goal.category === "emergency");
  return (
    <div className="finance-stack plan-stack">
      <div className="section-top">
        <div>
          <p className="eyebrow">PLANNING</p>
          <h1>Goals</h1>
          <p className="muted">Reserve part of your savings, current, cash and wallet balances for goals. Reservations never move money or change net worth.</p>
        </div>
        <Button onClick={() => setCreating(true)}>Create goal</Button>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <FundingSummary funding={funding} />
      {creating && (
        <GoalForm
          hasEmergency={Boolean(emergency)}
          onCancel={goals.length ? () => setCreating(false) : undefined}
          onSaved={(id) => {
            setCreating(false);
            setSelected(id);
            done("Goal created.");
          }}
        />
      )}
      {goals.length > 0 && (
        <section className="panel finance-panel" aria-labelledby="goal-list">
          <h2 id="goal-list">Your goals</h2>
          <PrivateRegion>
            <ul className="plan-goals">
              {goals.map((goal) => (
                <li key={goal.id} data-selected={goal.id === selected}>
                  <button type="button" className="plan-goal" onClick={() => setSelected(goal.id)} aria-pressed={goal.id === selected}>
                    <span className="plan-goal-head">
                      <strong>{goal.name}</strong>
                      <span className="plan-chip" data-tone={goal.fundingShortfall ? "over" : goal.reached ? "within" : "neutral"}>
                        {goal.fundingShortfall
                          ? "Funding shortfall"
                          : goal.status === "active"
                            ? `${goal.priority[0].toUpperCase()}${goal.priority.slice(1)} priority`
                            : `${goal.status[0].toUpperCase()}${goal.status.slice(1)}`}
                      </span>
                    </span>
                    <span className="small">
                      <Money value={goal.allocated} /> of <Money value={goal.target} /> · {goal.progress ?? "0.00"}%
                    </span>
                    <Meter value={goal.progress} label={`${goal.name} progress`} tone={goal.fundingShortfall ? "over" : "within"} />
                    <span className="muted small">
                      {goal.plan.estimatedCompletion
                        ? `Estimated ${goal.plan.estimatedCompletion}`
                        : goal.reached
                          ? "Target reserved"
                          : "Add a monthly contribution for an estimate"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </PrivateRegion>
        </section>
      )}
      {selected && goals.some((goal) => goal.id === selected) && (
        <GoalDetail id={selected} funding={funding} onChange={done} onError={(text) => setMessage({ tone: "error", text })} />
      )}
      <EmergencyPlanner categories={categories} emergency={emergency} />
      <Simulators goals={goals} categories={categories} hint={hint} />
    </div>
  );
}

function FundingSummary({ funding }: { funding: Funding }) {
  const shortfall = paise(funding.totals.shortfall)! > 0n;
  return (
    <section className="panel finance-panel" aria-labelledby="goal-funding">
      <h2 id="goal-funding">Goal funding</h2>
      <PrivateRegion>
        <dl className="plan-figures">
          <div>
            <dt>Liquid balances</dt>
            <dd>
              <Money value={funding.totals.balance} />
            </dd>
          </div>
          <div>
            <dt>Reserved for goals</dt>
            <dd>
              <Money value={funding.totals.allocated} />
            </dd>
          </div>
          <div>
            <dt>Unallocated</dt>
            <dd>
              <Money value={funding.totals.unallocated} />
            </dd>
          </div>
          <div>
            <dt>Shortfall</dt>
            <dd className={shortfall ? "plan-warn" : undefined}>
              <Money value={funding.totals.shortfall} />
            </dd>
          </div>
        </dl>
        {shortfall && (
          <Notice tone="warn">
            Some accounts hold less than is reserved for goals. FINORA does not release reservations automatically; release or rebalance them below.
          </Notice>
        )}
        <p className="muted small">{funding.note} Balances as of {funding.asOf}.</p>
      </PrivateRegion>
    </section>
  );
}

function GoalForm({
  hasEmergency,
  onCancel,
  onSaved,
}: {
  hasEmergency: boolean;
  onCancel?: () => void;
  onSaved: (id: string) => void;
}) {
  const [type, setType] = useState<string>(hasEmergency ? "electronics" : "emergency");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [submission] = useState(key);
  const submit = (form: FormData) =>
    start(async () => {
      setError(null);
      const text = (name: string) => String(form.get(name) ?? "").trim();
      const money = ["target", "monthly", "essential"].filter((name) => text(name));
      if (money.some((name) => !moneyPattern.test(text(name)))) return setError("Enter amounts in rupees, up to two decimals.");
      const body = {
        name: text("name"),
        category: type,
        priority: text("priority") || "medium",
        ...(text("targetDate") ? { targetDate: text("targetDate") } : {}),
        ...(text("monthly") ? { monthlyContribution: text("monthly") } : {}),
        ...(type === "emergency"
          ? { emergency: { essentialMonthly: text("essential"), coverageMonths: Number(text("months") || 6), source: "entered" } }
          : { target: text("target") }),
      };
      const result = await planningWrite("/goals", "POST", body, submission);
      if (result.error) return setError(result.status === 409 ? "You already have an open emergency fund goal." : result.error);
      onSaved((result.data as { id: string }).id);
    });
  return (
    <section className="panel finance-panel" aria-labelledby="goal-create">
      <h2 id="goal-create">Create a goal</h2>
      <form action={submit} className="plan-grid">
        <label className="field">
          <span>Goal type</span>
          <select value={type} onChange={(event) => setType(event.target.value)}>
            {goalTypes.map(([value, label]) => (
              <option key={value} value={value} disabled={value === "emergency" && hasEmergency}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Name</span>
          <input name="name" required maxLength={80} defaultValue={type === "emergency" ? "Emergency fund" : ""} key={type} />
        </label>
        {type === "emergency" ? (
          <>
            <label className="field">
              <span>Essential monthly expenses (₹)</span>
              <input name="essential" inputMode="decimal" required />
            </label>
            <label className="field">
              <span>Months to cover</span>
              <select name="months" defaultValue="6">
                {[3, 6, 9, 12].map((value) => (
                  <option key={value} value={value}>
                    {value} months
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label className="field">
            <span>Target amount (₹)</span>
            <input name="target" inputMode="decimal" required />
          </label>
        )}
        <label className="field">
          <span>Target date (optional)</span>
          <input name="targetDate" type="date" />
        </label>
        <label className="field">
          <span>Planned monthly contribution (₹, optional)</span>
          <input name="monthly" inputMode="decimal" />
        </label>
        <label className="field">
          <span>Priority</span>
          <select name="priority" defaultValue="medium">
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        <div className="button-row plan-span">
          {onCancel && (
            <Button type="button" variant="quiet" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={pending}>
            Create goal
          </Button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </section>
  );
}

function GoalDetail({ id, funding, onChange, onError }: { id: string; funding: Funding; onChange: (text: string) => void; onError: (text: string) => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [mode, setMode] = useState<"allocate" | "release">("allocate");
  const [accountId, setAccountId] = useState(funding.accounts[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const [submission, setSubmission] = useState(key);
  useEffect(() => {
    let cancelled = false;
    planningRead(`/goals/${id}`).then((result) => {
      if (!cancelled && result.data) setDetail(result.data as Detail);
    });
    return () => {
      cancelled = true;
    };
  }, [id, funding]);
  if (!detail) return <section className="panel finance-panel"><p className="empty">Loading goal…</p></section>;
  const account = funding.accounts.find((item) => item.id === accountId);
  const held = detail.accounts.find((item) => item.accountId === accountId)?.allocated ?? "0.00";
  const limit = mode === "allocate" ? account?.unallocated ?? "0.00" : held;
  const value = paise(amount);
  const invalid = !moneyPattern.test(amount) || !value || value <= 0n || value > paise(limit)!;
  const submit = () =>
    start(async () => {
      const result = await planningWrite(`/goals/${id}/${mode === "allocate" ? "allocations" : "releases"}`, "POST", { accountId, amount }, submission);
      setConfirming(false);
      setSubmission(key());
      if (result.error) return onError(result.error);
      setAmount("");
      const milestones = (result.data as { newMilestones?: number[] }).newMilestones ?? [];
      onChange(
        mode === "allocate"
          ? `Reserved ${inr(amount)} for ${detail.name}.${milestones.length ? ` Milestone reached: ${milestones.at(-1)}%.` : ""}`
          : `Released ${inr(amount)} from ${detail.name}.`,
      );
    });
  const lifecycle = (status: "paused" | "active" | "completed" | "archived" | "cancelled") =>
    start(async () => {
      if ((status === "archived" || status === "cancelled") && !window.confirm(`${status === "archived" ? "Archive" : "Cancel"} “${detail.name}”? Its reservations (${inr(detail.allocated)}) will be released.`)) return;
      const result =
        status === "archived" || status === "cancelled"
          ? await planningWrite(`/goals/${id}/close`, "POST", { expectedRevision: detail.revision, status, releaseAllocations: true }, key())
          : await planningWrite(`/goals/${id}`, "PATCH", { expectedRevision: detail.revision, status }, key());
      if (result.error) return onError(result.error);
      onChange(`Goal ${status === "active" ? "resumed" : status}.`);
    });
  return (
    <section className="panel finance-panel plan-detail" aria-labelledby="goal-detail">
      <div className="plan-section-head">
        <h2 id="goal-detail">{detail.name}</h2>
        <div className="button-row">
          {detail.status === "active" && (
            <Button variant="quiet" onClick={() => lifecycle("paused")} disabled={pending}>
              Pause
            </Button>
          )}
          {detail.status === "paused" && (
            <Button variant="quiet" onClick={() => lifecycle("active")} disabled={pending}>
              Resume
            </Button>
          )}
          {detail.reached && detail.status !== "completed" && (
            <Button variant="quiet" onClick={() => lifecycle("completed")} disabled={pending}>
              Mark completed
            </Button>
          )}
          <Button variant="quiet" onClick={() => lifecycle("archived")} disabled={pending}>
            Archive
          </Button>
        </div>
      </div>
      <PrivateRegion>
        <dl className="plan-figures">
          <div>
            <dt>Reserved</dt>
            <dd>
              <Money value={detail.allocated} />
            </dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>
              <Money value={detail.target} />
            </dd>
          </div>
          <div>
            <dt>Still needed</dt>
            <dd>
              <Money value={detail.remaining} />
            </dd>
          </div>
          <div>
            <dt>Progress</dt>
            <dd>{detail.progress ?? "0.00"}%</dd>
          </div>
        </dl>
        <Meter value={detail.progress} label={`${detail.name} progress`} />
        <ul className="plan-milestones" aria-label="Milestones">
          {[25, 50, 75, 100].map((threshold) => {
            const reached = detail.milestones.find((item) => item.threshold === threshold);
            return (
              <li key={threshold} data-reached={Boolean(reached)}>
                {threshold}% {reached ? `· ${reached.achievedAt.slice(0, 10)}` : ""}
              </li>
            );
          })}
        </ul>
        <div className="plan-plan">
          <p>
            <strong>{statusText[detail.plan.targetDateStatus]}.</strong>{" "}
            {detail.monthlyContribution ? (
              <>
                At <Money value={detail.monthlyContribution} /> a month:{" "}
                {detail.plan.contributionsNeeded === null ? "no estimate" : `${detail.plan.contributionsNeeded} contributions`}
                {detail.plan.estimatedCompletion && `, around ${detail.plan.estimatedCompletion}`}.
              </>
            ) : (
              "No planned monthly contribution."
            )}
          </p>
          {detail.plan.requiredMonthly && (
            <p>
              To reach it by {detail.targetDate}: <Money value={detail.plan.requiredMonthly} /> a month over {detail.plan.contributionOpportunities} contributions
              {paise(detail.plan.additionalMonthlyNeeded)! > 0n && (
                <>
                  {" "}
                  (<Money value={detail.plan.additionalMonthlyNeeded} /> more than planned)
                </>
              )}
              .
            </p>
          )}
          <p className="muted small">{detail.plan.estimateNote}</p>
          {detail.emergency && (
            <p>
              Covers {detail.emergency.coverage ?? "—"} of {detail.emergency.coverageMonths} months of essential expenses (
              <Money value={detail.emergency.essentialMonthly} /> a month, {detail.emergency.source.toLowerCase()}).
              {!detail.emergency.fullyBacked && <strong className="plan-warn"> Current balances back only {detail.emergency.backedCoverage} months.</strong>}
            </p>
          )}
        </div>
        {detail.status === "active" || mode === "release" ? (
          <div className="plan-allocate">
            <div className="plan-tabs" role="tablist" aria-label="Reservation action">
              {(["allocate", "release"] as const).map((item) => (
                <button key={item} type="button" role="tab" aria-selected={mode === item} onClick={() => { setMode(item); setConfirming(false); }}>
                  {item === "allocate" ? "Reserve" : "Release"}
                </button>
              ))}
            </div>
            <div className="plan-grid">
              <label className="field">
                <span>Account</span>
                <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                  {funding.accounts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {inr(mode === "allocate" ? item.unallocated : detail.accounts.find((row) => row.accountId === item.id)?.allocated ?? "0.00")}{" "}
                      {mode === "allocate" ? "unallocated" : "reserved here"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Amount (₹)</span>
                <input inputMode="decimal" value={amount} onChange={(event) => { setAmount(event.target.value.trim()); setConfirming(false); }} aria-describedby="allocation-limit" />
              </label>
            </div>
            <p id="allocation-limit" className="muted small">
              Up to {inr(limit)} {mode === "allocate" ? "is unallocated in this account" : "is reserved in this account"}. Nothing moves between accounts.
            </p>
            {!confirming ? (
              <Button variant="outline" onClick={() => setConfirming(true)} disabled={invalid || pending || !funding.accounts.length}>
                Review
              </Button>
            ) : (
              <div className="plan-confirm-box" role="group" aria-label="Confirm reservation">
                <p>
                  {mode === "allocate" ? "Reserve" : "Release"} {inr(amount)} {mode === "allocate" ? "from" : "back to"} {account?.name} {mode === "allocate" ? "for" : "from"} {detail.name}?
                </p>
                <div className="button-row">
                  <Button variant="quiet" onClick={() => setConfirming(false)}>
                    Back
                  </Button>
                  <Button onClick={submit} disabled={pending}>
                    Confirm
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="muted small">Resume this goal to reserve more money. You can still release reservations.</p>
        )}
        {detail.events.length > 0 && (
          <>
            <h3 className="plan-subhead">Reservation history</h3>
            <ul className="demo-list">
              {detail.events.slice(0, 12).map((event) => (
                <li key={event.id}>
                  {event.kind === "allocate" ? "Reserved" : "Released"} · {event.createdAt.slice(0, 10)}
                  {event.note && ` · ${event.note}`}
                  <strong>{inr(event.amount)}</strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </PrivateRegion>
    </section>
  );
}

function EmergencyPlanner({ categories, emergency }: { categories: Category[]; emergency?: GoalView }) {
  const expense = categories.filter((item) => item.classification === "expense" && !item.archivedAt);
  const [chosen, setChosen] = useState<string[]>([]);
  const [months, setMonths] = useState(6);
  const [result, setResult] = useState<null | { status: string; essentialMonthly: string | null; target: string | null; coverage: string | null; currentlyReserved: string; note: string; basis: { monthsWithData: number } }>(null);
  const [pending, start] = useTransition();
  return (
    <section className="panel finance-panel" aria-labelledby="emergency-planner">
      <h2 id="emergency-planner">Emergency fund planner</h2>
      <p className="muted small">Choose the categories you consider essential. FINORA estimates their median monthly spending; nothing is saved.</p>
      <fieldset className="plan-checks">
        <legend className="sr-only">Essential categories</legend>
        {expense.map((item) => (
          <label key={item.id}>
            <input
              type="checkbox"
              checked={chosen.includes(item.id)}
              onChange={(event) => setChosen(event.target.checked ? [...chosen, item.id] : chosen.filter((value) => value !== item.id))}
            />
            {item.name}
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>Months to cover</span>
        <select value={months} onChange={(event) => setMonths(Number(event.target.value))}>
          {[3, 6, 9, 12].map((value) => (
            <option key={value} value={value}>
              {value} months
            </option>
          ))}
        </select>
      </label>
      <Button
        variant="outline"
        disabled={!chosen.length || pending}
        onClick={() =>
          start(async () => {
            const response = await planningSimulate("/goals/simulations/emergency-essentials", { categoryIds: chosen, coverageMonths: months, lookbackMonths: 6 });
            setResult(response.data ? (response.data as typeof result) : null);
          })
        }
      >
        Estimate
      </Button>
      {result && (
        <PrivateRegion>
          {result.status === "insufficient_history" ? (
            <Notice tone="warn">{result.note}</Notice>
          ) : (
            <>
              <p>
                Essential spending about <Money value={result.essentialMonthly!} /> a month → target <Money value={result.target!} /> for {months} months. Reserved now{" "}
                <Money value={result.currentlyReserved} /> ({result.coverage ?? "—"} months).
              </p>
              <p className="muted small">{result.note}</p>
              {emergency && <p className="muted small">Update your emergency fund goal with this amount if it looks right.</p>}
            </>
          )}
        </PrivateRegion>
      )}
    </section>
  );
}

function Simulators({ goals, categories, hint }: { goals: GoalView[]; categories: Category[]; hint: { monthsWithData: number; medianMonthlySavings: string | null; note: string } }) {
  const expense = categories.filter((item) => item.classification === "expense" && !item.archivedAt);
  const [projection, setProjection] = useState<null | { final: string; contributed: string; reachesTarget: boolean | null; monthsToTarget: number | null; assumptions: string[] }>(null);
  const [reduction, setReduction] = useState<null | {
    status: string;
    monthlySaving?: string;
    annualSaving?: string;
    baseMonthly?: string;
    note?: string;
    question?: string;
    overlapPolicy?: "within_cut" | "excluding_cut" | null;
    options?: { overlap: "within_cut" | "excluding_cut"; monthlySaving: string; annualSaving: string; description: string }[];
    goalImpact?: { name: string; monthsBefore: number | null; monthsAfter: number | null; monthlyAfter?: string } | null;
    assumptions?: string[];
  }>(null);
  // Recurring payments the person may also stop in the "Spend less" scenario.
  const [recurring, setRecurring] = useState<{ id: string; displayName: string; status: string; flow: string }[]>([]);
  const [lastReduction, setLastReduction] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    void intelligenceCall("/recurring").then((result) => {
      const items = (result.data as { items?: { id: string; displayName: string; status: string; flow: string }[] } | undefined)?.items ?? [];
      setRecurring(items.filter((item) => item.flow === "expense" && ["confirmed", "paused"].includes(item.status)));
    });
  }, []);
  const [capacity, setCapacity] = useState<null | { total: string; unallocated: string; shortfall: string; exceedsCapacity: boolean; note: string; goals: { goalId: string; name: string; months: number | null; estimatedCompletion: string | null }[] }>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = goals.filter((goal) => goal.status !== "completed");
  const run = (path: string, body: unknown, set: (value: never) => void) =>
    start(async () => {
      setError(null);
      const response = await planningSimulate(path, body);
      if (response.error) setError(response.error);
      else set(response.data as never);
    });
  const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
  return (
    <section className="panel finance-panel" aria-labelledby="goal-simulators">
      <h2 id="goal-simulators">What-if planning</h2>
      <p className="muted small">Hypothetical scenarios only. Nothing is saved, and no investment returns or inflation are assumed.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="plan-sims">
        <form
          className="plan-sim"
          action={(form) => {
            const values = ["initial", "monthly", "target"].map((name) => text(form, name));
            if (values.some((value, index) => (index === 2 ? value && !moneyPattern.test(value) : !moneyPattern.test(value || "0")))) return setError("Enter amounts in rupees.");
            run("/goals/simulations/projection", { initial: values[0] || "0", monthly: values[1], months: Number(text(form, "months") || 12), ...(values[2] ? { target: values[2] } : {}) }, setProjection as never);
          }}
        >
          <h3>Savings projection</h3>
          <label className="field"><span>Starting amount (₹)</span><input name="initial" inputMode="decimal" defaultValue="0" /></label>
          <label className="field"><span>Monthly saving (₹)</span><input name="monthly" inputMode="decimal" required /></label>
          <label className="field"><span>Months</span><input name="months" type="number" min={1} max={120} defaultValue={12} /></label>
          <label className="field"><span>Target (₹, optional)</span><input name="target" inputMode="decimal" /></label>
          <Button variant="outline" type="submit" disabled={pending}>Project</Button>
          {projection && (
            <PrivateRegion>
              <p>
                After the period: <Money value={projection.final} /> (<Money value={projection.contributed} /> contributed).
                {projection.reachesTarget !== null && (projection.reachesTarget ? " Reaches the target." : ` Target reached after ${projection.monthsToTarget ?? "—"} months.`)}
              </p>
            </PrivateRegion>
          )}
        </form>
        <form
          className="plan-sim"
          action={(form) => {
            const ids = form.getAll("category").map(String);
            const percent = text(form, "percent");
            if (!ids.length || !/^\d{1,3}(\.\d{1,2})?$/.test(percent)) return setError("Choose categories and a percentage.");
            const stop = form.getAll("stop").map(String);
            const body = { categoryIds: ids, percent, ...(text(form, "goal") ? { goalId: text(form, "goal") } : {}), ...(stop.length ? { stopRecurringIds: stop } : {}) };
            setLastReduction(body);
            run("/goals/simulations/expense-reduction", body, setReduction as never);
          }}
        >
          <h3>Spend less</h3>
          <label className="field">
            <span>Categories</span>
            <select name="category" multiple size={4}>
              {expense.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="field"><span>Reduce by (%)</span><input name="percent" inputMode="decimal" defaultValue="20" /></label>
          {recurring.length > 0 && (
            <label className="field">
              <span>Also stop these payments (optional)</span>
              <select name="stop" multiple size={Math.min(4, recurring.length)}>
                {recurring.map((item) => (
                  <option key={item.id} value={item.id}>{item.displayName}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Put the saving towards (optional)</span>
            <select name="goal" defaultValue="">
              <option value="">No goal</option>
              {open.map((goal) => (
                <option key={goal.id} value={goal.id}>{goal.name}</option>
              ))}
            </select>
          </label>
          <Button variant="outline" type="submit" disabled={pending}>Simulate</Button>
          {reduction && (
            <PrivateRegion>
              {reduction.status === "needs_clarification" ? (
                <div className="plan-confirm-box" role="group" aria-label="Choose how to count the stopped payment">
                  <p>{reduction.question}</p>
                  {reduction.options?.map((option) => (
                    <p key={option.overlap}>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={() => run("/goals/simulations/expense-reduction", { ...lastReduction, overlap: option.overlap }, setReduction as never)}
                      >
                        {option.overlap === "within_cut" ? "Count it in the cut" : "Save it on top"}
                      </Button>{" "}
                      <span className="small">{option.description} About <Money value={option.monthlySaving} /> a month.</span>
                    </p>
                  ))}
                </div>
              ) : reduction.status !== "estimated" ? (
                <Notice tone="warn">{reduction.note}</Notice>
              ) : (
                <p>
                  Saves about <Money value={reduction.monthlySaving!} /> a month (<Money value={reduction.annualSaving!} /> a year) from a median of <Money value={reduction.baseMonthly!} />.
                  {reduction.overlapPolicy && ` (${reduction.overlapPolicy === "within_cut" ? "stopped payment counted in the cut" : "stopped payment saved on top of the cut"})`}
                  {reduction.goalImpact && ` ${reduction.goalImpact.name}: ${reduction.goalImpact.monthsBefore ?? "no estimate"} → ${reduction.goalImpact.monthsAfter ?? "—"} contributions${reduction.goalImpact.monthlyAfter ? ` at ${inr(reduction.goalImpact.monthlyAfter)} a month` : ""}; an estimate, not a guaranteed date.`}
                </p>
              )}
            </PrivateRegion>
          )}
        </form>
        {open.length > 0 && (
          <form
            className="plan-sim"
            action={(form) => {
              const total = text(form, "capacity");
              const contributions = open.map((goal) => ({ goalId: goal.id, amount: text(form, goal.id) || "0" }));
              if (!moneyPattern.test(total) || contributions.some((item) => !moneyPattern.test(item.amount))) return setError("Enter amounts in rupees.");
              run("/goals/simulations/capacity", { capacity: total, contributions: contributions.slice(0, 20) }, setCapacity as never);
            }}
          >
            <h3>Split monthly savings</h3>
            <label className="field">
              <span>Monthly amount you can save (₹)</span>
              <input name="capacity" inputMode="decimal" defaultValue={hint.medianMonthlySavings && paise(hint.medianMonthlySavings)! > 0n ? hint.medianMonthlySavings : ""} required />
            </label>
            <p className="muted small">
              {hint.medianMonthlySavings ? `Recent median monthly savings: ${inr(hint.medianMonthlySavings)}. ` : ""}
              {hint.note}
            </p>
            {open.slice(0, 20).map((goal) => (
              <label className="field" key={goal.id}>
                <span>{goal.name} (₹ a month)</span>
                <input name={goal.id} inputMode="decimal" defaultValue={goal.monthlyContribution ?? ""} />
              </label>
            ))}
            <Button variant="outline" type="submit" disabled={pending}>Check</Button>
            {capacity && (
              <PrivateRegion>
                <Notice tone={capacity.exceedsCapacity ? "warn" : "ok"}>{capacity.note}</Notice>
                <ul className="demo-list">
                  {capacity.goals.map((goal) => (
                    <li key={goal.goalId}>
                      {goal.name}
                      <strong>{goal.months === null ? "No estimate" : `${goal.months} months${goal.estimatedCompletion ? ` · ${goal.estimatedCompletion}` : ""}`}</strong>
                    </li>
                  ))}
                </ul>
              </PrivateRegion>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
