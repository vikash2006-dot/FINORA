"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PrivateRegion, PrivateValue, usePrivacy } from "@/components/workspace/privacy";
import { Money, Notice } from "@/components/planning/shared";
import { inr } from "@/lib/finance";
import { intelligenceCall } from "@/lib/intelligence-actions";
import type { Preferences, ReportDetail, ReportList, ReportSummary } from "./types";
import { dateLabel, PriorityChip } from "./ui";

const kindText: Record<ReportSummary["kind"], string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  month_to_date: "Month to date",
  custom: "Custom",
};
const signed = (value: string) => (value.startsWith("-") ? value : `+${value}`);

export function ReportsPanel({ list, selected, preferences }: { list: ReportList; selected: string | null; preferences: Preferences }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<ReportSummary["kind"]>("monthly");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // The checkboxes reflect the choice at once and fall back if saving fails.
  const [weekly, setWeekly] = useState(list.schedule.weekly);
  const [monthly, setMonthly] = useState(list.schedule.monthly);
  const generate = (form: FormData) => {
    const body: Record<string, string> = { kind };
    for (const name of ["month", "from", "to"]) {
      const value = String(form.get(name) ?? "");
      if (value) body[name] = value;
    }
    start(async () => {
      const result = await intelligenceCall("/reports", "POST", body);
      if (result.error) return setMessage({ tone: "error", text: result.error });
      const data = result.data as { id: string; created?: boolean };
      setMessage({ tone: "ok", text: data.created === false ? "This report already exists for your current records." : "Report ready." });
      router.push(`/dashboard/insights?tab=reports&id=${data.id}`, { scroll: false });
      router.refresh();
    });
  };
  const schedule = (nextWeekly: boolean, nextMonthly: boolean) => {
    setWeekly(nextWeekly);
    setMonthly(nextMonthly);
    start(async () => {
      const result = await intelligenceCall("/reports/schedule", "PUT", { weekly: nextWeekly, monthly: nextMonthly });
      if (result.error) {
        setWeekly(list.schedule.weekly);
        setMonthly(list.schedule.monthly);
        return setMessage({ tone: "error", text: result.error });
      }
      setMessage({ tone: "ok", text: "Schedule saved." });
      router.refresh();
    });
  };
  return (
    <div className="finance-stack plan-stack">
      <section className="panel finance-panel" aria-labelledby="report-create">
        <h2 id="report-create">Create a report</h2>
        <p className="muted small">Reports are built only from posted transactions, budgets and goals. Figures are exact; nothing is estimated by AI.</p>
        <form action={generate} className="plan-grid">
          <label className="field">
            <span>Report type</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as ReportSummary["kind"])}>
              {Object.entries(kindText).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {kind === "monthly" && (
            <label className="field">
              <span>Month (optional, default last month)</span>
              <input type="month" name="month" />
            </label>
          )}
          {kind === "weekly" && (
            <label className="field">
              <span>Any day in the week (optional)</span>
              <input type="date" name="from" />
            </label>
          )}
          {kind === "custom" && (
            <>
              <label className="field">
                <span>From</span>
                <input type="date" name="from" required />
              </label>
              <label className="field">
                <span>To</span>
                <input type="date" name="to" required />
              </label>
            </>
          )}
          <div className="button-row plan-span">
            <Button type="submit" disabled={pending}>
              {pending ? "Building…" : "Create report"}
            </Button>
          </div>
        </form>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <fieldset className="plan-checks">
          <legend>Automatic reports</legend>
          <label>
            <input type="checkbox" checked={weekly} disabled={pending} onChange={(event) => schedule(event.target.checked, monthly)} />
            Every Monday for the previous week{list.schedule.nextWeeklyAt ? ` (next ${dateLabel(list.schedule.nextWeeklyAt)})` : ""}
          </label>
          <label>
            <input type="checkbox" checked={monthly} disabled={pending} onChange={(event) => schedule(weekly, event.target.checked)} />
            On the 1st for the previous month{list.schedule.nextMonthlyAt ? ` (next ${dateLabel(list.schedule.nextMonthlyAt)})` : ""}
          </label>
        </fieldset>
        <p className="muted small">
          Reports are kept for {list.retentionDays} days{preferences.reportHistory ? "" : "; manual report history is off"}.
        </p>
      </section>

      <div className="intel-split">
        <section className="panel finance-panel" aria-labelledby="report-list">
          <h2 id="report-list">Your reports</h2>
          {list.items.length === 0 ? (
            <p className="empty">No reports yet.</p>
          ) : (
            <ul className="intel-recurring">
              {list.items.map((item) => (
                <li key={item.id} data-selected={item.id === selected}>
                  <button type="button" className="intel-recurring-row" aria-pressed={item.id === selected} onClick={() => router.push(`/dashboard/insights?tab=reports&id=${item.id}`, { scroll: false })}>
                    <span className="intel-recurring-name">
                      <strong>
                        {kindText[item.kind]} · {dateLabel(item.period.from)} to {dateLabel(item.period.to)}
                      </strong>
                      <span className="muted small">
                        {item.source === "scheduled" ? "Automatic" : "Created by you"} · {dateLabel(item.createdAt)}
                        {item.partial && " · partial period"}
                        {item.outdated && " · records changed since"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {selected && <ReportView id={selected} key={selected} />}
      </div>
    </div>
  );
}

function ReportView({ id }: { id: string }) {
  const router = useRouter();
  const { hidden } = usePrivacy();
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    void intelligenceCall(`/reports/${id}`).then((result) => {
      if (result.error) setError(result.error);
      else setReport(result.data as ReportDetail);
    });
  }, [id]);
  const download = () =>
    start(async () => {
      // Privacy mode exports a masked copy: amounts and highlights are replaced on the server.
      const result = await intelligenceCall(`/reports/${id}/export?privacy=${hidden}`);
      if (result.error) return setError(result.error);
      const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `finora-report-${report?.period.from ?? id}${hidden ? "-private" : ""}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
    });
  const remove = () =>
    start(async () => {
      const result = await intelligenceCall(`/reports/${id}`, "DELETE");
      if (result.error) return setError(result.error);
      router.push("/dashboard/insights?tab=reports", { scroll: false });
      router.refresh();
    });
  if (error && !report) return <section className="panel finance-panel"><Notice tone="error">{error}</Notice></section>;
  if (!report) return <section className="panel finance-panel"><p className="empty">Loading report…</p></section>;
  const { summary, spending, budget, goals, recurring, pulse, insights, dataQuality, highlights } = report.sections;
  const comparison = summary.comparison;
  return (
    <article className="panel finance-panel intel-report" aria-labelledby="report-title">
      <div className="plan-section-head">
        <h2 id="report-title">
          {kindText[report.kind]} report · {report.sections.period.label}
        </h2>
        <div className="button-row intel-report-actions">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            Print
          </Button>
          <Button type="button" variant="outline" onClick={download} disabled={pending}>
            {hidden ? "Export masked JSON" : "Export JSON"}
          </Button>
          <Button type="button" variant="quiet" onClick={() => setConfirming(true)}>
            Delete
          </Button>
        </div>
      </div>
      {confirming && (
        <div className="plan-confirm-box" role="group" aria-label="Confirm report deletion">
          <p>Delete this report? Your financial records are not affected.</p>
          <div className="button-row">
            <Button type="button" onClick={remove} disabled={pending}>
              Delete report
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {report.partial && <Notice tone="warn">This period is not finished yet, so figures will change.</Notice>}
      {report.outdated && <Notice tone="warn">Your records changed after this report was created. Create it again for the latest figures.</Notice>}
      <PrivateRegion>
        <dl className="plan-figures">
          <div>
            <dt>Income</dt>
            <dd>
              <Money value={summary.income} />
            </dd>
          </div>
          <div>
            <dt>Net expenses</dt>
            <dd>
              <Money value={summary.expenses} />
            </dd>
          </div>
          <div>
            <dt>Savings</dt>
            <dd>
              <Money value={summary.savings} />
            </dd>
          </div>
          <div>
            <dt>Savings rate</dt>
            <dd>{summary.savingsRate === null ? "—" : `${summary.savingsRate}%`}</dd>
          </div>
        </dl>
        {comparison && (
          <p className="small">
            Versus {comparison.label}: income {comparison.income.available ? `${signed(comparison.income.difference)} (${comparison.income.percent ?? "—"}%)` : "—"}, expenses{" "}
            {comparison.expenses.available ? `${signed(comparison.expenses.difference)} (${comparison.expenses.percent ?? "—"}%)` : "—"}, savings rate{" "}
            {comparison.savingsRatePoints === null ? "—" : `${signed(comparison.savingsRatePoints)} percentage points`}.
          </p>
        )}
        <h3 className="plan-subhead">Highlights</h3>
        <ul className="small">
          {highlights.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        {spending.categories.length > 0 && (
          <table className="plan-table">
            <caption>Spending by category</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Amount</th>
                <th scope="col">Share</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {spending.categories.map((item) => (
                <tr key={item.name}>
                  <th scope="row">{item.name}</th>
                  <td>{inr(item.amount)}</td>
                  <td>{item.share}%</td>
                  <td>{inr(item.difference)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {spending.merchants.length > 0 && (
          <table className="plan-table">
            <caption>Top merchants</caption>
            <thead>
              <tr>
                <th scope="col">Merchant</th>
                <th scope="col">Amount</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {spending.merchants.slice(0, 8).map((item) => (
                <tr key={item.merchant}>
                  <th scope="row">{item.merchant}</th>
                  <td>{inr(item.amount)}</td>
                  <td>{item.share}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="intel-report-grid">
          <section aria-label="Budget">
            <h3 className="plan-subhead">Budget</h3>
            {budget ? (
              <p className="small">
                {budget.plan}: <PrivateValue>{inr(budget.spent)}</PrivateValue> of <PrivateValue>{inr(budget.limit)}</PrivateValue>
                {budget.utilization !== null && ` (${budget.utilization}%)`}
                {budget.overCategories.length > 0 && ` · over in ${budget.overCategories.map((item) => item.name).join(", ")}`}
              </p>
            ) : (
              <p className="muted small">No budget covered this period.</p>
            )}
          </section>
          <section aria-label="Goals">
            <h3 className="plan-subhead">Goals</h3>
            <p className="small">
              Reserved <PrivateValue>{inr(goals.reserved)}</PrivateValue> · released <PrivateValue>{inr(goals.released)}</PrivateValue>
            </p>
          </section>
          <section aria-label="Recurring payments">
            <h3 className="plan-subhead">Recurring</h3>
            <p className="small">
              {recurring.subscriptions.count} subscriptions, <PrivateValue>{inr(recurring.subscriptions.monthly)}</PrivateValue> a month
              {recurring.priceIncreases.length > 0 && ` · price rises: ${recurring.priceIncreases.map((item) => item.name).join(", ")}`}
            </p>
          </section>
          <section aria-label="Health Score">
            <h3 className="plan-subhead">Health Score</h3>
            <p className="small">{pulse && !pulse.hidden && pulse.score ? `${pulse.score} · ${pulse.band ?? ""}` : "Not included"}</p>
            {pulse && <p className="muted small">{pulse.note}</p>}
          </section>
        </div>
      </PrivateRegion>
      {insights.length > 0 && (
        <>
          <h3 className="plan-subhead">Insights in this period</h3>
          <ul className="demo-list">
            {insights.map((item, index) => (
              <li key={index}>
                {item.title}
                <PriorityChip priority={item.priority as "informational"} />
              </li>
            ))}
          </ul>
        </>
      )}
      <details className="intel-details">
        <summary>Methodology and data quality</summary>
        <ul className="small">
          {report.methodology.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
          <li>{dataQuality.note}</li>
          {dataQuality.importsInReview > 0 && <li>{dataQuality.importsInReview} statement import(s) still in review are not included.</li>}
          {!dataQuality.previousPeriodAvailable && <li>No records for the previous period, so comparisons are not shown.</li>}
        </ul>
      </details>
    </article>
  );
}
