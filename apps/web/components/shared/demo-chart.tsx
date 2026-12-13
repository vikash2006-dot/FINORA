"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
const months = [
  { month: "Jan", income: 31, expenses: 20 },
  { month: "Feb", income: 36, expenses: 23 },
  { month: "Mar", income: 33, expenses: 21 },
  { month: "Apr", income: 42, expenses: 26 },
  { month: "May", income: 39, expenses: 24 },
  { month: "Jun", income: 48, expenses: 29 },
];
export function DemoChart() {
  return (
    <div
      className="chart"
      aria-label="Example cash flow from January to June in thousands of rupees"
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart
          data={months}
          margin={{ top: 12, left: -14, right: 8, bottom: 0 }}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="month"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted)", fontSize: 12 }}
          />
          <YAxis
            tickFormatter={(value) => `₹${value}k`}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted)", fontSize: 11 }}
          />
          <Tooltip
            formatter={(value) => `₹${value},000`}
            contentStyle={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--ink)",
            }}
          />
          <Area
            type="monotone"
            dataKey="income"
            name="Income"
            stroke="#10b981"
            fill="#10b981"
            fillOpacity={0.15}
            strokeWidth={2.5}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="expenses"
            name="Expenses"
            stroke="#64748b"
            fill="transparent"
            strokeWidth={2}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
