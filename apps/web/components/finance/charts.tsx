"use client";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { inr } from "@/lib/finance";

export function FinanceChart({
  points,
  series,
  description,
}: {
  points: Record<string, string>[];
  series: { key: string; label: string; colour: string }[];
  description: string;
}) {
  const values = points.map((point) =>
    Object.fromEntries(
      Object.entries(point).map(([key, value]) => [
        key,
        key === "date" ? value : Number(value),
      ]),
    ),
  );
  return (
    <div className="chart" aria-label={description}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart
          data={values}
          margin={{ left: 10, right: 12, top: 10, bottom: 4 }}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="date"
            tickLine={false}
            tick={{ fontSize: 11, fill: "var(--muted)" }}
          />
          <YAxis
            width={60}
            tick={{ fontSize: 10, fill: "var(--muted)" }}
            tickFormatter={(value) =>
              new Intl.NumberFormat("en-IN", { notation: "compact" }).format(
                value,
              )
            }
          />
          <Tooltip
            formatter={(value) => inr(String(value))}
            contentStyle={{
              background: "var(--surface)",
              color: "var(--ink)",
              border: "1px solid var(--border)",
            }}
          />
          {series.map(({ key, label, colour }) =>
            series.length === 1 ? (
              <Line
                key={key}
                dataKey={key}
                name={label}
                stroke={colour}
                dot={false}
                isAnimationActive={false}
              />
            ) : (
              <Bar
                key={key}
                dataKey={key}
                name={label}
                fill={colour}
                isAnimationActive={false}
              />
            ),
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryChart({
  items,
}: {
  items: { name: string; amount: string }[];
}) {
  if (!items.length) return null;
  const data = items
    .slice(0, 6)
    .map((item) => ({ ...item, amount: Number(item.amount) }));
  return (
    <div className="chart" aria-label="Net spending by category">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart
          layout="vertical"
          data={data}
          margin={{ left: 5, right: 15, top: 5, bottom: 5 }}
        >
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis
            type="number"
            tickFormatter={(value) =>
              new Intl.NumberFormat("en-IN", { notation: "compact" }).format(
                value,
              )
            }
            tick={{ fontSize: 10, fill: "var(--muted)" }}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={96}
            tickLine={false}
            tick={{ fontSize: 10, fill: "var(--muted)" }}
          />
          <Tooltip
            formatter={(value) => inr(String(value))}
            contentStyle={{ background: "var(--surface)", color: "var(--ink)" }}
          />
          <Bar
            dataKey="amount"
            name="Net spending"
            fill="#10b981"
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
