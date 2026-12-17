"use client";

import { PrivateValue } from "@/components/workspace/privacy";
import { inr } from "@/lib/finance";
import type { Metric } from "./types";

/** A metric value: rupees are masked in privacy mode; rates and months are not money. */
export function MetricValue({ metric }: { metric: Metric }) {
  if (metric.unit === "percent") return <>{metric.value}%</>;
  if (metric.unit === "percentage_points") return <>{metric.value.startsWith("-") ? metric.value : `+${metric.value}`} pp</>;
  if (metric.unit === "months") return <>{metric.value} months</>;
  if (metric.unit === "score") return <>{metric.value} / 100</>;
  if (metric.unit === "count") return <>{metric.value.replace(/\.00$/, "")}</>;
  return <PrivateValue>{inr(metric.value)}</PrivateValue>;
}

export function Metrics({ metrics, label }: { metrics: Metric[]; label: string }) {
  if (!metrics.length) return null;
  return (
    <dl className="intel-metrics" aria-label={label}>
      {metrics.map((metric, index) => (
        // Labels can repeat with different units (an amount and a percent change).
        <div key={`${index}:${metric.label}`}>
          <dt>{metric.label}</dt>
          <dd>
            <MetricValue metric={metric} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const dateLabel = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: value.length === 10 ? "UTC" : "Asia/Kolkata" }).format(
        new Date(value.length === 10 ? value + "T00:00:00Z" : value),
      )
    : "—";

const toneOf = { informational: "neutral", positive: "within", attention: "approaching", important: "over" } as const;
export function PriorityChip({ priority }: { priority: keyof typeof toneOf }) {
  return (
    <span className="plan-chip" data-tone={toneOf[priority]}>
      {priority === "informational" ? "Information" : priority[0].toUpperCase() + priority.slice(1)}
    </span>
  );
}

/** Circular score indicator; the number is also given as text for assistive technology. */
export function ScoreRing({ score, label, size = 168 }: { score: string | null; label: string; size?: number }) {
  const value = score === null ? 0 : Math.max(0, Math.min(100, Number(score)));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  return (
    <figure className="intel-ring" style={{ inlineSize: size, blockSize: size }}>
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r={radius} className="intel-ring-track" />
        {score !== null && (
          <circle
            cx="50"
            cy="50"
            r={radius}
            className="intel-ring-value"
            data-tone={value >= 75 ? "within" : value >= 50 ? "approaching" : "over"}
            strokeDasharray={`${(value / 100) * circumference} ${circumference}`}
            transform="rotate(-90 50 50)"
          />
        )}
      </svg>
      <figcaption>
        <strong>{score ?? "—"}</strong>
        <span className="sr-only">{label}</span>
        <small aria-hidden="true">{score === null ? "No score" : "of 100"}</small>
      </figcaption>
    </figure>
  );
}
