"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PrivateRegion } from "@/components/workspace/privacy";
import { Notice } from "@/components/planning/shared";
import { intelligenceCall } from "@/lib/intelligence-actions";
import type { Insight, InsightList, Preferences, RecurringList, ReportList } from "./types";
import { dateLabel, Metrics, PriorityChip } from "./ui";
import { RecurringPanel } from "./recurring";
import { ReportsPanel } from "./reports";

export type InsightTab = "feed" | "recurring" | "reports";
const tabs: [InsightTab, string][] = [
  ["feed", "Feed"],
  ["recurring", "Recurring payments"],
  ["reports", "Reports"],
];
const kinds = [
  ["", "All kinds"],
  ["spending", "Spending"],
  ["savings", "Savings"],
  ["budget", "Budgets"],
  ["goal", "Goals"],
  ["recurring", "Recurring"],
  ["wellness", "Health Score"],
  ["data_quality", "Data quality"],
] as const;

export function InsightsWorkspace({
  tab,
  selected,
  state,
  kind,
  insights,
  recurring,
  reports,
  preferences,
}: {
  tab: InsightTab;
  selected: string | null;
  state: "active" | "unread" | "dismissed" | "all";
  kind: string;
  insights: InsightList;
  recurring: RecurringList;
  reports: ReportList;
  preferences: Preferences;
}) {
  const unread = insights.counts.unread ?? 0;
  return (
    <div className="finance-stack plan-stack intel-stack">
      <div className="section-top">
        <div>
          <p className="eyebrow">INTELLIGENCE</p>
          <h1>Insights</h1>
          <p className="muted">Observations, recurring payments and reports built from your posted records. FINORA never moves money or cancels anything for you.</p>
        </div>
      </div>
      <nav className="intel-tabs" aria-label="Insights sections">
        {tabs.map(([value, label]) => (
          <Link key={value} href={`/dashboard/insights?tab=${value}`} aria-current={tab === value ? "page" : undefined}>
            {label}
            {value === "feed" && unread > 0 && (
              <span className="intel-count">
                {unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
            {value === "recurring" && recurring.summary.candidates > 0 && (
              <span className="intel-count">
                {recurring.summary.candidates}
                <span className="sr-only"> to review</span>
              </span>
            )}
          </Link>
        ))}
      </nav>
      {tab === "feed" && <InsightFeed list={insights} state={state} kind={kind} />}
      {tab === "recurring" && <RecurringPanel list={recurring} selected={selected} />}
      {tab === "reports" && <ReportsPanel list={reports} selected={selected} preferences={preferences} />}
    </div>
  );
}

function InsightFeed({ list, state, kind }: { list: InsightList; state: string; kind: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const filter = (next: { state?: string; kind?: string }) => {
    const query = new URLSearchParams({ tab: "feed", state: next.state ?? state, ...((next.kind ?? kind) ? { kind: next.kind ?? kind } : {}) });
    router.push(`/dashboard/insights?${query}`);
  };
  const act = (path: string, method: "POST" | "PATCH", body: unknown, done: string) =>
    start(async () => {
      const result = await intelligenceCall(path, method, body);
      if (result.error) return setMessage({ tone: "error", text: result.error });
      setMessage({ tone: "ok", text: done });
      router.refresh();
    });
  const unread = list.items.filter((item) => item.state === "unread");
  const refresh = () =>
    start(async () => {
      const result = await intelligenceCall("/insights/generate", "POST", { force: true });
      if (result.error) return setMessage({ tone: "error", text: result.error });
      const data = result.data as { created?: number; scanned?: boolean };
      setMessage({ tone: "ok", text: data.created ? `${data.created} new insight${data.created === 1 ? "" : "s"}.` : "Checked your latest records. Nothing new." });
      router.refresh();
    });
  return (
    <section className="panel finance-panel" aria-labelledby="insight-feed">
      <div className="plan-section-head">
        <h2 id="insight-feed">Insight feed</h2>
        <div className="button-row">
          {unread.length > 0 && (
            <Button type="button" variant="quiet" disabled={pending} onClick={() => act("/insights/bulk", "POST", { ids: unread.map((item) => item.id).slice(0, 100), state: "read" }, "Marked as read.")}>
              Mark all read
            </Button>
          )}
          <Button type="button" variant="outline" disabled={pending} onClick={refresh}>
            {pending ? "Checking…" : "Check for new insights"}
          </Button>
        </div>
      </div>
      <p className="muted small">{list.notice}</p>
      <div className="plan-grid intel-filters">
        <label className="field">
          <span>Show</span>
          <select value={state} onChange={(event) => filter({ state: event.target.value })}>
            <option value="active">Current</option>
            <option value="unread">Unread</option>
            <option value="dismissed">Dismissed</option>
            <option value="all">All, including past</option>
          </select>
        </label>
        <label className="field">
          <span>Kind</span>
          <select value={kind} onChange={(event) => filter({ kind: event.target.value })}>
            {kinds.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {list.items.length === 0 ? (
        <p className="empty">{state === "dismissed" ? "No dismissed insights." : "No insights right now. FINORA checks again when your records change."}</p>
      ) : (
        <ul className="intel-feed">
          {list.items.map((item) => (
            <InsightCard key={item.id} item={item} pending={pending} act={act} />
          ))}
        </ul>
      )}
    </section>
  );
}

function InsightCard({
  item,
  pending,
  act,
}: {
  item: Insight;
  pending: boolean;
  act: (path: string, method: "POST" | "PATCH", body: unknown, done: string) => void;
}) {
  const current = item.state === "unread" || item.state === "read";
  return (
    <li className="intel-insight" data-priority={item.priority} data-state={item.state}>
      <div className="plan-category-head">
        <h3>
          {item.state === "unread" && (
            <>
              <span className="intel-dot" aria-hidden="true" />
              <span className="sr-only">Unread: </span>
            </>
          )}
          {item.title}
        </h3>
        <PriorityChip priority={item.priority} />
      </div>
      <PrivateRegion message="Details are hidden in privacy mode.">
        <p>{item.body}</p>
      </PrivateRegion>
      <p className="muted small">
        {item.period.from === item.period.to ? dateLabel(item.period.from) : `${dateLabel(item.period.from)} to ${dateLabel(item.period.to)}`}
        {!current && ` · ${item.state}`}
      </p>
      <details className="intel-details">
        <summary>Why am I seeing this?</summary>
        <p className="small">{item.evidence.method}</p>
        <PrivateRegion message="Figures are hidden in privacy mode.">
          <Metrics metrics={item.evidence.metrics} label="Evidence" />
        </PrivateRegion>
        <p className="muted small">Source: {item.evidence.source}</p>
      </details>
      <div className="button-row">
        {item.action && (
          <Link className="button button-outline" href={item.action.href} onClick={() => item.state === "unread" && act(`/insights/${item.id}`, "PATCH", { state: "read" }, "Marked as read.")}>
            {item.action.label}
          </Link>
        )}
        {item.state === "unread" && (
          <Button type="button" variant="quiet" disabled={pending} onClick={() => act(`/insights/${item.id}`, "PATCH", { state: "read" }, "Marked as read.")}>
            Mark read
          </Button>
        )}
        {item.state === "read" && (
          <Button type="button" variant="quiet" disabled={pending} onClick={() => act(`/insights/${item.id}`, "PATCH", { state: "unread" }, "Marked as unread.")}>
            Mark unread
          </Button>
        )}
        {current && (
          <Button type="button" variant="quiet" disabled={pending} onClick={() => act(`/insights/${item.id}`, "PATCH", { state: "dismissed" }, "Insight dismissed.")} aria-label={`Dismiss: ${item.title}`}>
            Dismiss
          </Button>
        )}
      </div>
    </li>
  );
}
