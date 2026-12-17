"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PrivateRegion } from "@/components/workspace/privacy";
import { intelligenceCall } from "@/lib/intelligence-actions";
import { Meter, moneyPattern, Notice } from "@/components/planning/shared";
import type { Methodology, Preferences, PulseComparison, PulseSimulation, PulseSnapshot, PulseView } from "./types";
import { dateLabel, Metrics, ScoreRing } from "./ui";

const statusText = {
  complete: "Complete",
  provisional: "Provisional",
  insufficient: "Not enough information",
} as const;
const componentStatus = { available: "Measured", provisional: "Provisional", unavailable: "Not measured" } as const;

export function HealthScoreWorkspace({
  pulse,
  history,
  methodology,
  preferences,
}: {
  pulse: PulseView;
  history: PulseSnapshot[];
  methodology: Methodology;
  preferences: Preferences;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const saved = pulse.latestSaved?.current ?? false;
  const save = () =>
    start(async () => {
      const result = await intelligenceCall("/pulse/assessments", "POST", {});
      if (result.error) return setMessage({ tone: "error", text: result.error });
      const data = result.data as { saved: boolean; created?: boolean };
      setMessage({
        tone: "ok",
        text: !data.saved ? "Snapshot history is off in your settings, so nothing was saved." : data.created === false ? "This score is already saved for your current records." : "Snapshot saved.",
      });
      router.refresh();
    });
  return (
    <div className="finance-stack plan-stack intel-stack">
      <div className="section-top">
        <div>
          <p className="eyebrow">INTELLIGENCE</p>
          <h1>Health Score</h1>
          <p className="muted">FINORA Pulse summarises five indicators from your own records. It explains what it measured and what it could not.</p>
        </div>
        {preferences.pulseHistory && (
          <Button type="button" variant="outline" onClick={save} disabled={pending || saved}>
            {saved ? "Snapshot up to date" : pending ? "Saving…" : "Save snapshot"}
          </Button>
        )}
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Notice tone="warn">{pulse.notice}</Notice>

      <section className="panel finance-panel intel-hero" aria-labelledby="pulse-score">
        <ScoreRing score={pulse.displayScore} label={pulse.displayScore === null ? "No composite score" : `FINORA Pulse ${pulse.displayScore} out of 100`} />
        <div className="intel-hero-text">
          <h2 id="pulse-score">FINORA Pulse</h2>
          <p className="intel-band">{pulse.band ?? "No composite score yet"}</p>
          <p>
            <span className="plan-chip" data-tone={pulse.status === "complete" ? "within" : pulse.status === "provisional" ? "approaching" : "neutral"}>
              {statusText[pulse.status]}
            </span>{" "}
            <span className="muted small">
              {pulse.coverage}% of the score&apos;s weight measured · {dateLabel(pulse.period.from)} to {dateLabel(pulse.period.to)}
            </span>
          </p>
          {pulse.status === "provisional" && <p className="muted small">Provisional: at least one component could not be measured, so the score averages the components that could. Missing information never counts as zero.</p>}
          {pulse.status === "insufficient" && <p className="muted small">FINORA needs at least 80% of the weight and four components to show a composite. Each component below still shows what it found.</p>}
        </div>
      </section>

      <section aria-labelledby="pulse-components">
        <h2 id="pulse-components" className="plan-subhead">What the score is made of</h2>
        <ul className="intel-components">
          {pulse.components.map((item) => (
            <li key={item.component} className="intel-component" data-status={item.status}>
              <div className="plan-category-head">
                <h3>{item.label}</h3>
                <span className="plan-chip" data-tone={item.status === "unavailable" ? "neutral" : item.status === "provisional" ? "approaching" : "within"}>
                  {componentStatus[item.status]}
                </span>
              </div>
              <p className="intel-component-score">
                {item.score === null ? <span className="muted">No score</span> : <><strong>{Number(item.score).toFixed(0)}</strong><span className="muted"> / 100</span></>}
                <span className="muted small"> · weight {item.weight}%{item.contribution ? ` · adds ${item.contribution}` : ""}</span>
              </p>
              <Meter value={item.score} label={`${item.label} score`} tone={item.score === null ? "within" : Number(item.score) >= 75 ? "within" : Number(item.score) >= 50 ? "approaching" : "over"} />
              <PrivateRegion message="Figures are hidden in privacy mode.">
                <Metrics metrics={item.metrics} label={`${item.label} figures`} />
              </PrivateRegion>
              {item.status === "unavailable" && <p className="small">{item.limitations}</p>}
              <details className="intel-details">
                <summary>How this is calculated</summary>
                <p className="small">{item.method}</p>
                {item.status !== "unavailable" && <p className="muted small">{item.limitations}</p>}
              </details>
              {!!item.actions?.length && (
                <p className="intel-actions">
                  {item.actions.map((action) => (
                    <Link key={action.href + action.label} href={action.href}>
                      {action.label}
                    </Link>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <PulseSimulator />
      {/* Remount when the snapshot list changes so the comparison defaults follow it. */}
      <PulseHistory key={history.map((item) => item.id).join()} history={history} enabled={preferences.pulseHistory} />
      <PulseSettings key={preferences.revision} preferences={preferences} />

      <details className="panel finance-panel intel-method">
        <summary>
          <h2>Methodology ({methodology.version})</h2>
        </summary>
        <p className="small">{methodology.notice}</p>
        <p className="small">{methodology.coverage}</p>
        <table className="plan-table">
          <caption>Score bands</caption>
          <thead>
            <tr>
              <th scope="col">Range</th>
              <th scope="col">Meaning</th>
            </tr>
          </thead>
          <tbody>
            {methodology.bands.map((band) => (
              <tr key={band.range}>
                <td>{band.range}</td>
                <td>{band.label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const scenarioFields = [
  ["monthlyExpenseReduction", "Spend less each month (₹)"],
  ["monthlyIncomeIncrease", "Earn more each month (₹)"],
  ["emergencyReservation", "Add to emergency fund (₹)"],
  ["monthlyDebtServicingReduction", "Lower loan repayments each month (₹)"],
  ["goalReservation", "Add to goal reservations (₹)"],
] as const;

function PulseSimulator() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<PulseSimulation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (form: FormData) => {
    const body: Record<string, string> = {};
    for (const [name] of scenarioFields) {
      const value = String(form.get(name) ?? "").trim();
      if (!value) continue;
      if (!moneyPattern.test(value)) return setError("Use amounts like 2500 or 2500.50.");
      if (Number(value) > 0) body[name] = value;
    }
    if (!Object.keys(body).length) return setError("Enter at least one amount.");
    setError(null);
    start(async () => {
      const response = await intelligenceCall("/pulse/simulate", "POST", body);
      if (response.error) return setError(response.error);
      setResult(response.data as PulseSimulation);
    });
  };
  return (
    <section className="panel finance-panel" aria-labelledby="pulse-simulator">
      <h2 id="pulse-simulator">What if?</h2>
      <p className="muted small">Try a change and see how the same rules would score it. Nothing is saved, and no budget, goal or reservation changes.</p>
      <form action={run} className="plan-grid">
        {scenarioFields.map(([name, label]) => (
          <label key={name} className="field">
            <span>{label}</span>
            <input name={name} inputMode="decimal" autoComplete="off" />
          </label>
        ))}
        <div className="button-row plan-span">
          <Button type="submit" disabled={pending}>
            {pending ? "Calculating…" : "Calculate scenario"}
          </Button>
        </div>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <div className="intel-scenario" role="status">
          <p>
            <strong>
              {result.current.displayScore ?? "—"} → {result.scenario.displayScore ?? "—"}
            </strong>{" "}
            <span className="muted">hypothetical{result.difference ? ` (${result.difference.startsWith("-") ? "" : "+"}${result.difference} points)` : ""}</span>
          </p>
          <ul className="demo-list">
            {result.components
              .filter((item) => item.changed)
              .map((item) => (
                <li key={item.component}>
                  {item.label}
                  <strong>
                    {item.current ?? "—"} → {item.scenario ?? "—"}
                  </strong>
                </li>
              ))}
          </ul>
          {!result.components.some((item) => item.changed) && <p className="muted small">No component would change with these amounts.</p>}
          <p className="muted small">{result.note}</p>
        </div>
      )}
    </section>
  );
}

function PulseHistory({ history, enabled }: { history: PulseSnapshot[]; enabled: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [from, setFrom] = useState(history[1]?.id ?? "");
  const [to, setTo] = useState(history[0]?.id ?? "");
  const [comparison, setComparison] = useState<PulseComparison | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const ordered = [...history].reverse();
  const compare = () =>
    start(async () => {
      const result = await intelligenceCall("/pulse/compare", "POST", { from, to });
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setComparison(result.data as PulseComparison);
    });
  const remove = (target: string) =>
    start(async () => {
      const result = await intelligenceCall(target === "all" ? "/pulse/assessments" : `/pulse/assessments/${target}`, "DELETE");
      setConfirming(null);
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setComparison(null);
      setMessage({ tone: "ok", text: target === "all" ? "All snapshots deleted." : "Snapshot deleted." });
      router.refresh();
    });
  return (
    <section className="panel finance-panel" aria-labelledby="pulse-history">
      <div className="plan-section-head">
        <h2 id="pulse-history">Snapshot history</h2>
        {history.length > 0 && (
          <Button type="button" variant="quiet" onClick={() => setConfirming("all")}>
            Delete all
          </Button>
        )}
      </div>
      {!enabled && <p className="muted small">Snapshot history is off. Turn it on in the settings below to keep scores over time.</p>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {confirming && (
        <div className="plan-confirm-box" role="group" aria-label="Confirm deletion">
          <p>{confirming === "all" ? "Delete every saved snapshot? Your financial records are not affected." : "Delete this snapshot? Your financial records are not affected."}</p>
          <div className="button-row">
            <Button type="button" onClick={() => remove(confirming)} disabled={pending}>
              Delete
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(null)}>
              Keep
            </Button>
          </div>
        </div>
      )}
      {history.length === 0 ? (
        <p className="empty">No snapshots saved yet.</p>
      ) : (
        <>
          <div className="plan-history-chart intel-history-chart" role="img" aria-label={`Pulse scores: ${ordered.map((item) => `${dateLabel(item.createdAt)} ${item.displayScore ?? "no score"}`).join(", ")}`}>
            {ordered.slice(-12).map((item) => (
              <div key={item.id} className="plan-history-bar" data-tone={item.displayScore === null ? "over" : undefined}>
                <span style={{ blockSize: `${item.displayScore === null ? 2 : Number(item.displayScore)}%` }} />
                <small>{item.displayScore ?? "—"}</small>
              </div>
            ))}
          </div>
          <ul className="plan-alerts">
            {history.map((item) => (
              <li key={item.id}>
                <div className="plan-category-head">
                  <strong>
                    {item.displayScore ?? "No score"} · {statusText[item.status]}
                  </strong>
                  {item.outdated && <span className="plan-chip" data-tone="neutral">Records changed since</span>}
                </div>
                <p className="muted small">
                  Saved {dateLabel(item.createdAt)} · {item.coverage}% measured · {item.methodology}
                </p>
                <Button type="button" variant="quiet" onClick={() => setConfirming(item.id)} aria-label={`Delete snapshot from ${dateLabel(item.createdAt)}`}>
                  Delete
                </Button>
              </li>
            ))}
          </ul>
          {history.length > 1 && (
            <div className="plan-grid intel-compare">
              <label className="field">
                <span>Compare from</span>
                <select value={from} onChange={(event) => setFrom(event.target.value)}>
                  {history.map((item) => (
                    <option key={item.id} value={item.id}>
                      {dateLabel(item.createdAt)} · {item.displayScore ?? "no score"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>To</span>
                <select value={to} onChange={(event) => setTo(event.target.value)}>
                  {history.map((item) => (
                    <option key={item.id} value={item.id}>
                      {dateLabel(item.createdAt)} · {item.displayScore ?? "no score"}
                    </option>
                  ))}
                </select>
              </label>
              <div className="button-row plan-span">
                <Button type="button" variant="outline" onClick={compare} disabled={pending || from === to}>
                  Compare snapshots
                </Button>
              </div>
            </div>
          )}
          {comparison && (
            <div role="status">
              {comparison.comparable ? (
                <p>
                  Composite change: <strong>{comparison.change === null ? "—" : `${comparison.change.startsWith("-") ? "" : "+"}${comparison.change}`}</strong>
                </p>
              ) : (
                <Notice tone="warn">Not directly comparable: {comparison.reasons.join(" ")}</Notice>
              )}
              <table className="plan-table">
                <caption>Component scores</caption>
                <thead>
                  <tr>
                    <th scope="col">Component</th>
                    <th scope="col">From</th>
                    <th scope="col">To</th>
                    <th scope="col">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.components.map((item) => (
                    <tr key={item.component}>
                      <th scope="row">{item.label}</th>
                      <td>{item.from ?? "—"}</td>
                      <td>{item.to ?? "—"}</td>
                      <td>{item.change ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function PulseSettings({ preferences }: { preferences: Preferences }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [history, setHistory] = useState(preferences.pulseHistory);
  const [companion, setCompanion] = useState(preferences.pulseInCompanion);
  const [noDebt, setNoDebt] = useState(Boolean(preferences.noDebtConfirmedAt));
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const changed = history !== preferences.pulseHistory || companion !== preferences.pulseInCompanion || noDebt !== Boolean(preferences.noDebtConfirmedAt);
  const save = () =>
    start(async () => {
      const result = await intelligenceCall("/intelligence/preferences", "PATCH", {
        expectedRevision: preferences.revision,
        pulseHistory: history,
        pulseInCompanion: companion,
        ...(noDebt !== Boolean(preferences.noDebtConfirmedAt) ? { confirmNoDebt: noDebt } : {}),
      });
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setMessage({ tone: "ok", text: "Settings saved." });
      router.refresh();
    });
  return (
    <section id="settings" className="panel finance-panel" aria-labelledby="pulse-settings">
      <h2 id="pulse-settings">Pulse settings</h2>
      <fieldset className="plan-checks intel-settings">
        <legend className="sr-only">Pulse settings</legend>
        <label>
          <input type="checkbox" checked={history} onChange={(event) => setHistory(event.target.checked)} />
          Keep snapshot history
        </label>
        <label>
          <input type="checkbox" checked={companion} onChange={(event) => setCompanion(event.target.checked)} />
          Let the AI Companion read my Pulse
        </label>
        <label>
          <input type="checkbox" checked={noDebt} onChange={(event) => setNoDebt(event.target.checked)} />
          I have no loans or debts outside what FINORA records
        </label>
      </fieldset>
      {preferences.pulseHistory && !history && <Notice tone="warn">Turning history off deletes every saved snapshot when you save.</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="button-row">
        <Button type="button" onClick={save} disabled={pending || !changed}>
          Save settings
        </Button>
      </div>
    </section>
  );
}
