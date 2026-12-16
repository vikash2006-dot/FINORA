import assert from "node:assert/strict";
import {
  compareExpenseContext,
  financialQuestion,
} from "../apps/web/lib/companion-education.ts";

const options = {
  now: new Date("2024-03-31T19:15:00Z"),
  timezone: "Asia/Kolkata",
};
const cases = [
  ["today", "2024-04-01", "2024-04-01"],
  ["yesterday", "2024-03-31", "2024-03-31"],
  ["this week", "2024-04-01", "2024-04-01"],
  ["previous week", "2024-03-25", "2024-03-31"],
  ["previous quarter", "2024-01-01", "2024-03-31"],
  ["this quarter", "2024-04-01", "2024-04-01"],
  ["previous year", "2023-01-01", "2023-12-31"],
  ["previous financial year", "2023-04-01", "2024-03-31"],
  ["financial year to date", "2024-04-01", "2024-04-01"],
  ["past seven days", "2024-03-26", "2024-04-01"],
  ["past 30 days", "2024-03-03", "2024-04-01"],
  ["past three months", "2024-01-02", "2024-04-01"],
  ["in February 2024", "2024-02-01", "2024-02-29"],
  ["from 2024-02-29 to 2024-03-02", "2024-02-29", "2024-03-02"],
];
for (const [phrase, from, to] of cases) {
  assert.deepEqual(
    financialQuestion("Show expenses " + phrase, undefined, options),
    { intent: "expenses", period: "current", from, to },
    phrase,
  );
}
for (const phrase of [
  "on 03/04/2024",
  "from 2024-02-30 to 2024-03-02",
  "from 2024-03-02 to 2024-02-29",
  "in June 2025",
  "in March or April",
  "next quarter",
]) {
  assert.equal(
    financialQuestion("Show expenses " + phrase, undefined, options),
    undefined,
    phrase,
  );
}
assert.deepEqual(
  financialQuestion(
    "What about yesterday?",
    { intent: "spendingEntity", period: "current", entity: "swiggy" },
    options,
  ),
  {
    intent: "spendingEntity",
    entity: "swiggy",
    period: "current",
    from: "2024-03-31",
    to: "2024-03-31",
  },
);
assert.deepEqual(
  financialQuestion("Show expenses today", undefined, {
    ...options,
    timezone: "UTC",
  }),
  {
    intent: "expenses",
    period: "current",
    from: "2024-03-31",
    to: "2024-03-31",
  },
);
console.log(
  "22 reporting period, ambiguity, entity follow-up and timezone assertions passed.",
);

const first = {
  intent: "expenses",
  period: "current",
  from: "2024-04-01",
  to: "2024-04-15",
};
const second = {
  intent: "expenses",
  period: "previous",
  from: "2024-03-01",
  to: "2024-03-31",
};
assert.deepEqual(compareExpenseContext("Compare both", second, first), {
  intent: "comparison",
  period: "current",
  from: first.from,
  to: first.to,
  compareFrom: second.from,
  compareTo: second.to,
});
assert.equal(
  compareExpenseContext("Compare both", { ...second, intent: "income" }, first),
  undefined,
);
console.log("2 contextual comparison assertions passed.");
