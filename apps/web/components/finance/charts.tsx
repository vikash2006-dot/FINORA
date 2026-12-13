"use client";

import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useState } from "react";
import { inr } from "@/lib/finance";
import { usePrivacy } from "@/components/workspace/privacy";

type Series = { key: string; label: string; colour: string };
type Row = {
  label: string;
  raw: Record<string, string>;
  [key: string]: unknown;
};
const compact = new Intl.NumberFormat("en-IN", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const displayDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (!match) return value;
  const month = months[Number(match[2]) - 1];
  if (!month) return value;
  return match[3]
    ? `${Number(match[3])} ${month}`
    : `${month} ${match[1].slice(-2)}`;
};

function ExactTooltip({
  active,
  row,
  series,
}: {
  active?: boolean;
  row?: Row;
  series: Series[];
}) {
  if (!active || !row) return null;
  return (
    <div className="finance-tooltip">
      <strong>{row.label}</strong>
      {series.map((item) => (
        <div key={item.key}>
          <span>{item.label}</span>
          <strong>
            {row.raw[item.key] === undefined
              ? "Unavailable"
              : inr(row.raw[item.key])}
          </strong>
        </div>
      ))}
    </div>
  );
}

export function FinanceChart({
  points,
  series,
  description,
  variant,
  quiet = false,
}: {
  points: Record<string, string>[];
  series: Series[];
  description: string;
  variant?: "area" | "line" | "bar" | "category";
  quiet?: boolean;
}) {
  const { hidden } = usePrivacy();
  const [excluded, setExcluded] = useState<string[]>([]);
  const selected = series.filter((item) => !excluded.includes(item.key));
  const visible = selected.length ? selected : series;
  if (hidden)
    return (
      <p className="private-placeholder chart-mask">Chart values are hidden.</p>
    );
  if (!points.length)
    return (
      <p className="empty">There are no recorded values for this period.</p>
    );
  const category = variant === "category";
  const values: Row[] = points.map((point) => ({
    label: displayDate(point.date),
    raw: point,
    ...Object.fromEntries(
      series.map(({ key }) => [
        key,
        point[key] === undefined ? null : Number(point[key]),
      ]),
    ),
  }));
  return (
    <figure className={`finance-figure${quiet ? " finance-figure-quiet" : ""}`}>
      <figcaption className="sr-only">
        {description}. Values in Indian rupees. The table below provides exact
        plotted values.
      </figcaption>
      {series.length > 1 && (
        <fieldset className="chart-series">
          <legend className="sr-only">Chart series</legend>
          {series.map((item) => {
            const enabled = visible.some(
              (seriesItem) => seriesItem.key === item.key,
            );
            return (
              <label key={item.key}>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={enabled && visible.length === 1}
                  onChange={() =>
                    setExcluded((current) =>
                      enabled
                        ? [...current, item.key]
                        : current.filter((key) => key !== item.key),
                    )
                  }
                />
                {item.label}
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart
            data={values}
            layout={category ? "vertical" : "horizontal"}
            margin={{ left: 0, right: 16, top: 10, bottom: 4 }}
            accessibilityLayer
          >
            <CartesianGrid
              vertical={category}
              horizontal={!category}
              stroke="var(--chart-grid, var(--border))"
              strokeDasharray="3 4"
            />
            {category ? (
              <XAxis
                type="number"
                tickFormatter={(value) => compact.format(value)}
                tick={{
                  fontSize: 11,
                  fill: "var(--chart-muted, var(--muted))",
                }}
              />
            ) : (
              <XAxis
                dataKey="label"
                minTickGap={26}
                tickLine={false}
                axisLine={false}
                tick={{
                  fontSize: 11,
                  fill: "var(--chart-muted, var(--muted))",
                }}
              />
            )}
            {category ? (
              <YAxis
                type="category"
                width={104}
                dataKey="label"
                tickLine={false}
                tick={{
                  fontSize: 11,
                  fill: "var(--chart-muted, var(--muted))",
                }}
              />
            ) : (
              <YAxis
                width={46}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => compact.format(value)}
                tick={{
                  fontSize: 11,
                  fill: "var(--chart-muted, var(--muted))",
                }}
              />
            )}
            {category ? (
              <ReferenceLine x={0} stroke="var(--chart-grid, var(--border))" />
            ) : (
              <ReferenceLine y={0} stroke="var(--chart-grid, var(--border))" />
            )}
            <Tooltip
              cursor={{
                fill: "var(--chart-grid, var(--border))",
                fillOpacity: 0.28,
              }}
              content={({ active, payload }) => (
                <ExactTooltip
                  active={active}
                  row={payload?.[0]?.payload}
                  series={visible}
                />
              )}
            />
            {series.length > 1 && (
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            )}
            {visible.map(({ key, label, colour }) => {
              const options = {
                dataKey: key,
                name: label,
                isAnimationActive: false,
              };
              if (variant === "area")
                return (
                  <Area
                    {...options}
                    key={key}
                    type="linear"
                    stroke={colour}
                    strokeWidth={2.5}
                    fill={colour}
                    fillOpacity={0.12}
                  />
                );
              if (variant === "line" || (!variant && series.length === 1))
                return (
                  <Line
                    {...options}
                    key={key}
                    type="linear"
                    stroke={colour}
                    strokeWidth={2.5}
                    dot={false}
                  />
                );
              return (
                <Bar
                  {...options}
                  key={key}
                  fill={colour}
                  maxBarSize={32}
                  radius={3}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <details className="chart-data">
        <summary>View chart data</summary>
        <div
          className="chart-data-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${description} data`}
        >
          <table>
            <caption className="sr-only">{description}</caption>
            <thead>
              <tr>
                <th scope="col">{category ? "Category" : "Period"}</th>
                {series.map((item) => (
                  <th scope="col" key={item.key}>
                    {item.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {values.map((point, index) => (
                <tr key={index}>
                  <th scope="row">{point.label}</th>
                  {series.map((item) => (
                    <td key={item.key}>
                      {point.raw[item.key] === undefined
                        ? "—"
                        : inr(point.raw[item.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
export function CategoryChart({
  items,
}: {
  items: { name: string; amount: string }[];
}) {
  if (!items.length) return null;
  return (
    <FinanceChart
      points={items
        .slice(0, 6)
        .map((item) => ({ date: item.name, expenses: item.amount }))}
      series={[
        {
          key: "expenses",
          label: "Net spending",
          colour: "var(--chart-primary)",
        },
      ]}
      description="Net spending by category"
      variant="category"
    />
  );
}
