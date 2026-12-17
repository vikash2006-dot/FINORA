"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PrivateRegion, PrivateValue } from "@/components/workspace/privacy";
import { Money, Notice } from "@/components/planning/shared";
import { inr } from "@/lib/finance";
import { intelligenceCall } from "@/lib/intelligence-actions";
import type { Recurring, RecurringDetail, RecurringList, RecurringSimulation } from "./types";
import { dateLabel } from "./ui";

const intervalText: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "Every 6 months",
  annual: "Yearly",
  custom: "Custom",
};
const statusText: Record<Recurring["status"], string> = {
  detected: "To review",
  needs_review: "To review",
  confirmed: "Confirmed",
  dismissed: "Dismissed",
  paused: "Paused",
  cancelled: "Marked cancelled",
  archived: "Archived",
};
type Action = "confirm" | "dismiss" | "pause" | "resume" | "cancel" | "archive";
const actionsFor: Record<Recurring["status"], Action[]> = {
  detected: ["confirm", "dismiss"],
  needs_review: ["confirm", "dismiss"],
  confirmed: ["pause", "cancel", "archive"],
  paused: ["resume", "cancel", "archive"],
  cancelled: ["resume", "archive"],
  dismissed: ["confirm", "archive"],
  archived: ["confirm"],
};
const actionText: Record<Action, [string, string]> = {
  confirm: ["Confirm recurring", "Count this payment in your recurring totals."],
  dismiss: ["Not recurring", "Hide this suggestion. FINORA will not suggest it again unless new payments appear."],
  pause: ["Pause tracking", "Keep the history but stop expecting renewals."],
  resume: ["Resume tracking", "Count this payment again."],
  cancel: ["I cancelled it", "Record that you cancelled it with the provider. FINORA does not contact providers or cancel anything; it will tell you if another payment appears."],
  archive: ["Archive", "Move it out of your lists. Payment history stays in your ledger."],
};
// Mirrors the API's classifications. Correcting the type changes which totals
// the payment counts in (subscriptions, bills, repayments); it never moves money.
const classificationText: Record<string, string> = {
  digital_subscription: "Digital subscription",
  entertainment_subscription: "Entertainment subscription",
  software_subscription: "Software subscription",
  membership: "Membership",
  utility: "Utility bill",
  rent: "Rent",
  insurance: "Insurance",
  loan_repayment: "Loan repayment",
  recurring_transfer: "Transfer between my accounts",
  other_expense: "Other regular expense",
  unknown: "Not sure",
};
const groups: [string, string, (item: Recurring) => boolean][] = [
  ["review", "To review", (item) => item.status === "detected" || item.status === "needs_review"],
  ["subscription", "Subscriptions", (item) => ["confirmed", "paused"].includes(item.status) && item.group === "subscription"],
  ["bill", "Bills", (item) => ["confirmed", "paused"].includes(item.status) && item.group === "bill"],
  ["repayment", "Loan repayments", (item) => ["confirmed", "paused"].includes(item.status) && item.group === "repayment"],
  ["transfer", "Transfers", (item) => ["confirmed", "paused"].includes(item.status) && item.group === "transfer"],
  ["inactive", "Inactive", (item) => ["cancelled", "dismissed", "archived"].includes(item.status)],
];

export function RecurringPanel({ list, selected }: { list: RecurringList; selected: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [simulation, setSimulation] = useState<RecurringSimulation | null>(null);
  const summary = list.summary;
  const detect = () =>
    start(async () => {
      const result = await intelligenceCall("/recurring/detect", "POST", { force: true });
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setMessage({ tone: "ok", text: "Checked your posted payments for recurring patterns." });
      router.refresh();
    });
  const simulate = () =>
    start(async () => {
      const result = await intelligenceCall("/recurring/simulate", "POST", { ids: chosen });
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setSimulation(result.data as RecurringSimulation);
    });
  const select = (id: string) => router.push(`/dashboard/insights?tab=recurring&id=${id}`, { scroll: false });
  return (
    <div className="finance-stack plan-stack">
      <section className="panel finance-panel" aria-labelledby="recurring-summary">
        <div className="plan-section-head">
          <h2 id="recurring-summary">Recurring payments</h2>
          <Button type="button" variant="outline" onClick={detect} disabled={pending}>
            {pending ? "Checking…" : "Scan for recurring payments"}
          </Button>
        </div>
        <PrivateRegion>
          <dl className="plan-figures">
            <div>
              <dt>Subscriptions ({summary.subscriptions.count})</dt>
              <dd>
                <Money value={summary.subscriptions.monthly} /> <span className="muted small">a month</span>
              </dd>
            </div>
            <div>
              <dt>Subscriptions a year</dt>
              <dd>
                <Money value={summary.subscriptions.annual} />
              </dd>
            </div>
            <div>
              <dt>Bills ({summary.bills.count})</dt>
              <dd>
                <Money value={summary.bills.monthly} /> <span className="muted small">a month</span>
              </dd>
            </div>
            <div>
              <dt>Price increases</dt>
              <dd>{summary.priceChanges}</dd>
            </div>
          </dl>
        </PrivateRegion>
        <p className="muted small">{summary.note}</p>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
      </section>

      <section className="panel finance-panel" aria-labelledby="recurring-renewals">
        <h2 id="recurring-renewals">Coming up in the next 30 days</h2>
        {list.renewals.length === 0 ? (
          <p className="empty">No confirmed payments are expected in the next 30 days.</p>
        ) : (
          <ul className="demo-list">
            {list.renewals.map((item) => (
              <li key={item.id}>
                <span>
                  {item.displayName} <span className="muted small">· {dateLabel(item.date)} (estimated)</span>
                </span>
                <strong>
                  <PrivateValue>
                    {item.amountKind === "variable" ? "about " : ""}
                    {inr(item.amount)}
                  </PrivateValue>
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="intel-split">
        <section className="panel finance-panel" aria-labelledby="recurring-list">
          <h2 id="recurring-list">All recurring payments</h2>
          {list.items.length === 0 && <p className="empty">No recurring payments found yet. FINORA needs at least three similar payments to suggest one.</p>}
          {groups.map(([key, label, test]) => {
            const items = list.items.filter(test);
            if (!items.length) return null;
            return (
              <div key={key}>
                <h3 className="plan-subhead">{label}</h3>
                <ul className="intel-recurring">
                  {items.map((item) => (
                    <li key={item.id} data-selected={item.id === selected}>
                      <label className="intel-pick">
                        <input
                          type="checkbox"
                          checked={chosen.includes(item.id)}
                          onChange={(event) => setChosen((now) => (event.target.checked ? [...now, item.id] : now.filter((id) => id !== item.id)))}
                          aria-label={`Include ${item.displayName} in savings estimate`}
                          disabled={item.flow !== "expense"}
                        />
                      </label>
                      <button type="button" className="intel-recurring-row" onClick={() => select(item.id)} aria-pressed={item.id === selected}>
                        <span className="intel-recurring-name">
                          <strong>{item.displayName}</strong>
                          <span className="muted small">
                            {intervalText[item.interval] ?? item.interval} · {statusText[item.status]}
                            {item.priceChange?.direction === "increase" && " · price up"}
                            {item.paymentAfterCancellation && " · paid after cancelling"}
                          </span>
                        </span>
                        <span className="intel-recurring-amount">
                          <PrivateValue>{inr(item.amount)}</PrivateValue>
                          {item.confidence !== null && item.source === "detected" && <span className="muted small">{item.confidence}% confidence</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="intel-simulate">
            <Button type="button" variant="outline" disabled={pending || chosen.length === 0} onClick={simulate}>
              Estimate savings from stopping {chosen.length || ""} selected
            </Button>
            {simulation && (
              <div role="status" className="plan-confirm-box">
                <p>
                  <strong>
                    <PrivateValue>{inr(simulation.monthlyReduction)}</PrivateValue>
                  </strong>{" "}
                  a month ·{" "}
                  <strong>
                    <PrivateValue>{inr(simulation.annualReduction)}</PrivateValue>
                  </strong>{" "}
                  a year{simulation.variable ? " (some amounts vary)" : ""}
                </p>
                {simulation.excluded.length > 0 && <p className="muted small">{simulation.excluded.length} selected item(s) excluded: transfers, repayments or inactive payments.</p>}
                <p className="muted small">{simulation.note}</p>
              </div>
            )}
          </div>
        </section>
        {selected && <RecurringDetailPanel id={selected} key={selected} onClose={() => router.push("/dashboard/insights?tab=recurring", { scroll: false })} />}
      </div>
    </div>
  );
}

function RecurringDetailPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter();
  const [detail, setDetail] = useState<RecurringDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const load = () =>
    intelligenceCall(`/recurring/${id}`).then((result) => {
      if (result.error) setError(result.error);
      else setDetail(result.data as RecurringDetail);
    });
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const apply = (action: Action) =>
    start(async () => {
      if (!detail) return;
      const result = await intelligenceCall(`/recurring/${id}`, "PATCH", { expectedRevision: detail.revision, action });
      setConfirming(null);
      if (result.error) {
        setError(result.error);
        if (result.status === 409) await load();
        return;
      }
      setError(null);
      setDetail({ ...detail, ...(result.data as Recurring) });
      setNotice(`${actionText[action][0]}: saved.`);
      router.refresh();
    });
  const reclassify = (classification: string) =>
    start(async () => {
      if (!detail) return;
      const result = await intelligenceCall(`/recurring/${id}`, "PATCH", { expectedRevision: detail.revision, action: "edit", classification });
      if (result.error) {
        setError(result.error);
        if (result.status === 409) await load();
        return;
      }
      setError(null);
      setDetail({ ...detail, ...(result.data as Recurring) });
      setNotice(`Payment type: ${classificationText[classification] ?? classification}.`);
      router.refresh();
    });
  if (error && !detail) return <section className="panel finance-panel"><Notice tone="error">{error}</Notice></section>;
  if (!detail) return <section className="panel finance-panel"><p className="empty">Loading payment…</p></section>;
  return (
    <section className="panel finance-panel intel-detail" aria-labelledby="recurring-detail">
      <div className="plan-section-head">
        <h2 id="recurring-detail">{detail.displayName}</h2>
        <Button type="button" variant="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
      <p>
        <span className="plan-chip" data-tone={detail.status === "confirmed" ? "within" : "neutral"}>
          {statusText[detail.status]}
        </span>{" "}
        <span className="muted small">
          {intervalText[detail.interval] ?? detail.interval} · {detail.amountKind === "variable" ? "amount varies" : "fixed amount"} · {detail.source === "manual" ? "added by you" : "detected"}
        </span>
      </p>
      {detail.paymentAfterCancellation && <Notice tone="warn">A payment was recorded after you marked this cancelled. Check with the provider.</Notice>}
      <PrivateRegion>
        <dl className="plan-figures">
          <div>
            <dt>Typical payment</dt>
            <dd>
              <Money value={detail.amount} />
            </dd>
          </div>
          <div>
            <dt>Monthly equivalent</dt>
            <dd>
              <Money value={detail.monthlyEquivalent} />
            </dd>
          </div>
          <div>
            <dt>A year</dt>
            <dd>
              <Money value={detail.annualEquivalent} />
            </dd>
          </div>
          <div>
            <dt>Next payment</dt>
            <dd>{dateLabel(detail.nextEstimate)}</dd>
          </div>
        </dl>
        <p className="muted small">{detail.nextEstimateLabel}</p>
        {detail.priceChange && (
          <Notice tone={detail.priceChange.direction === "increase" ? "warn" : "info"}>
            Price {detail.priceChange.direction === "increase" ? "rose" : "fell"} from {inr(detail.priceChange.previous)} to {inr(detail.priceChange.latest)} ({detail.priceChange.percent}%), about {inr(detail.priceChange.annualImpact)} a year.
          </Notice>
        )}
      </PrivateRegion>
      {detail.reasons.length > 0 && (
        <details className="intel-details" open={detail.status === "detected" || detail.status === "needs_review"}>
          <summary>Why FINORA thinks this repeats{detail.confidence !== null ? ` (${detail.confidence}%: ${detail.confidenceLabel})` : ""}</summary>
          <ul className="small">
            {detail.reasons.map((reason, index) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
        </details>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="ok">{notice}</Notice>}
      {confirming ? (
        <div className="plan-confirm-box" role="group" aria-label="Confirm change">
          <p>
            <strong>{actionText[confirming][0]}?</strong> {actionText[confirming][1]}
          </p>
          <div className="button-row">
            <Button type="button" onClick={() => apply(confirming)} disabled={pending}>
              Confirm
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(null)}>
              Go back
            </Button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          {actionsFor[detail.status].map((action, index) => (
            <Button key={action} type="button" variant={index === 0 ? "primary" : "outline"} onClick={() => setConfirming(action)}>
              {actionText[action][0]}
            </Button>
          ))}
        </div>
      )}
      {detail.status !== "archived" && (
        <form
          className="intel-reclassify"
          action={(form) => {
            const value = String(form.get("classification") ?? "");
            if (value && value !== detail.classification) reclassify(value);
          }}
        >
          <label className="field">
            <span>Payment type</span>
            <select name="classification" defaultValue={detail.classification} key={`${detail.classification}:${detail.revision}`}>
              {Object.entries(classificationText).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" disabled={pending}>
            Save type
          </Button>
        </form>
      )}
      <h3 className="plan-subhead">Payments ({detail.occurrences.length})</h3>
      <PrivateRegion>
        <table className="plan-table">
          <caption className="sr-only">Recorded payments</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {detail.occurrences.map((item) => (
              <tr key={item.transactionId}>
                <td>{dateLabel(item.date)}</td>
                <td>{inr(item.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PrivateRegion>
      <p className="muted small">{detail.notice}</p>
    </section>
  );
}
