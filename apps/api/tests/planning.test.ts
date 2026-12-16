import { decimal, minor } from "../src/finance/domain";
import {
  addMonths,
  carryover,
  ceilDiv,
  contributionDate,
  contributionsNeeded,
  daysInMonth,
  emergencyFund,
  expenseReduction,
  goalProgress,
  median,
  multiGoal,
  opportunitiesUntil,
  pace,
  quotient,
  requiredContribution,
  rolloverChain,
  savingsProjection,
  usage,
} from "../src/finance/planning";

const m = (value: string) => minor(value);
const d = (value: bigint | null) => (value === null ? null : decimal(value));

describe("Reference A: budget usage", () => {
  const limits = { Food: "5000", Transport: "3000", Shopping: "4000", Entertainment: "2000", Other: "6000" };
  const spent = { Food: "4200", Transport: "1800", Shopping: "4500", Entertainment: "1200", Other: "2800" };
  test("overall", () => {
    const total = Object.values(spent).reduce((sum, value) => sum + m(value), 0n);
    const result = usage(m("20000"), total);
    expect(d(result.spent)).toBe("14500.00");
    expect(d(result.remaining)).toBe("5500.00");
    expect(result.utilization).toBe("72.50");
    const allocated = Object.values(limits).reduce((sum, value) => sum + m(value), 0n);
    expect(d(allocated)).toBe("20000.00");
    expect(d(m("20000") - allocated)).toBe("0.00");
  });
  test.each([
    ["Food", "800.00", "84.00", "0.00"],
    ["Transport", "1200.00", "60.00", "0.00"],
    ["Shopping", "-500.00", "112.50", "500.00"],
    ["Entertainment", "800.00", "60.00", "0.00"],
    ["Other", "3200.00", "46.67", "0.00"],
  ] as const)("%s", (name, remaining, utilization, overspent) => {
    const result = usage(m(limits[name]), m(spent[name]));
    expect(d(result.remaining)).toBe(remaining);
    expect(result.utilization).toBe(utilization);
    expect(d(result.overspent)).toBe(overspent);
  });
  test("zero limit never produces NaN or Infinity", () => {
    expect(usage(0n, m("100")).utilization).toBeNull();
    expect(usage(0n, 0n).utilization).toBeNull();
  });
});

describe("Reference C: rollover", () => {
  const next = (policy: "none" | "positive" | "signed", spent: string) =>
    rolloverChain([
      { month: "2026-10-01", base: m("5000"), policy, spent: m(spent), closed: true },
      { month: "2026-11-01", base: m("5000"), policy, spent: 0n, closed: false },
    ])[1];
  test.each([
    ["none", "3800", "5000.00", "0.00"],
    ["positive", "3800", "6200.00", "0.00"],
    ["signed", "3800", "6200.00", "0.00"],
    ["none", "5600", "5000.00", "0.00"],
    ["positive", "5600", "5000.00", "0.00"],
    ["signed", "5600", "4400.00", "0.00"],
  ] as const)("%s after %s spent", (policy, spent, effective, deficit) => {
    const row = next(policy, spent);
    expect(d(row.effective)).toBe(effective);
    expect(d(row.deficit)).toBe(deficit);
  });
  test("signed deficit larger than the base is preserved separately", () => {
    const [, row] = rolloverChain([
      { month: "2026-10-01", base: m("1000"), policy: "signed", spent: m("2500"), closed: true },
      { month: "2026-11-01", base: m("1000"), policy: "signed", spent: 0n, closed: false },
    ]);
    expect(d(row.effective)).toBe("-500.00");
    expect(d(row.available)).toBe("0.00");
    expect(d(row.deficit)).toBe("500.00");
  });
  test("carryover is derived, so repeated evaluation never duplicates it", () => {
    const months = [
      { month: "2026-10-01", base: m("5000"), policy: "positive" as const, spent: m("3800"), closed: true },
      { month: "2026-11-01", base: m("5000"), policy: "positive" as const, spent: 0n, closed: false },
    ];
    const first = rolloverChain(months);
    const second = rolloverChain(months);
    expect(second).toEqual(first);
    expect(d(second[1].carry)).toBe("1200.00");
  });
  test("late refund in the prior month recalculates carryover deterministically", () => {
    const run = (spent: string) =>
      rolloverChain([
        { month: "2026-10-01", base: m("5000"), policy: "positive", spent: m(spent), closed: true },
        { month: "2026-11-01", base: m("5000"), policy: "positive", spent: 0n, closed: false },
      ])[1].carry;
    expect(d(run("5600"))).toBe("0.00");
    expect(d(run("4600"))).toBe("400.00");
  });
  test("an open month does not carry over yet, and gaps reset carryover", () => {
    const rows = rolloverChain([
      { month: "2026-10-01", base: m("5000"), policy: "positive", spent: m("1000"), closed: false },
      { month: "2026-11-01", base: m("5000"), policy: "positive", spent: 0n, closed: false },
    ]);
    expect(rows[1].carry).toBe(0n);
    const gap = rolloverChain([
      { month: "2026-09-01", base: m("5000"), policy: "positive", spent: 0n, closed: true },
      { month: "2026-10-01", spent: 0n, closed: true },
      { month: "2026-11-01", base: m("5000"), policy: "positive", spent: 0n, closed: false },
    ]);
    expect(gap.at(-1)!.carry).toBe(0n);
    expect(carryover("none", m("-50"))).toBe(0n);
  });
});

describe("pace", () => {
  test("constant-pace projection needs seven days and positive spending", () => {
    const early = pace({ limit: m("30000"), spent: m("9000"), days: 30, elapsed: 6 });
    expect(early.projected).toBeNull();
    const result = pace({ limit: m("30000"), spent: m("9000"), days: 30, elapsed: 10 });
    expect(d(result.projected)).toBe("27000.00");
    expect(d(result.expectedToDate)).toBe("10000.00");
    expect(d(result.dailyAllowance)).toBe("1000.00");
    expect(result.remainingDays).toBe(21);
  });
  test("future and complete months", () => {
    expect(pace({ limit: m("100"), spent: 0n, days: 31, elapsed: 0 }).state).toBe("future");
    const done = pace({ limit: m("100"), spent: m("50"), days: 31, elapsed: 31 });
    expect(done.state).toBe("complete");
    expect(done.dailyAllowance).toBeNull();
  });
  test("overspent month gives zero allowance", () => {
    expect(d(pace({ limit: m("100"), spent: m("150"), days: 30, elapsed: 10 }).dailyAllowance)).toBe("0.00");
  });
});

describe("Reference F: goal planning", () => {
  const progress = goalProgress(m("80000"), m("25000"));
  test("progress", () => {
    expect(d(progress.remaining)).toBe("55000.00");
    expect(progress.progress).toBe("31.25");
    expect(contributionsNeeded(progress.remaining, m("5000"))).toBe(11n);
  });
  test("required contribution rounds up to the paisa", () => {
    const required = requiredContribution(progress.remaining, 6)!;
    expect(d(required)).toBe("9166.67");
    expect(d(required - m("5000"))).toBe("4166.67");
  });
  test("zero contribution has no completion date", () => {
    expect(contributionsNeeded(progress.remaining, 0n)).toBeNull();
    expect(requiredContribution(progress.remaining, 0)).toBeNull();
  });
  test("contribution calendar", () => {
    expect(opportunitiesUntil("2026-12-16", "2027-06-30")).toBe(6);
    expect(opportunitiesUntil("2026-12-16", "2027-06-01")).toBe(6);
    expect(opportunitiesUntil("2026-12-16", "2026-12-31")).toBe(0);
    expect(contributionDate("2026-12-16", 11)).toBe("2027-11-01");
  });
});

describe("Reference G: emergency fund", () => {
  test("target, coverage and contributions", () => {
    const result = emergencyFund({
      essentialMonthly: m("15000"),
      coverageMonths: 6,
      allocated: m("30000"),
      backed: m("30000"),
      monthly: m("5000"),
    });
    expect(d(result.target)).toBe("90000.00");
    expect(d(result.remaining)).toBe("60000.00");
    expect(result.coverageMonths).toBe("2.00");
    expect(result.progress).toBe("33.33");
    expect(result.contributionsNeeded).toBe(12n);
  });
  test("zero essential expenses never divides by zero", () => {
    const result = emergencyFund({ essentialMonthly: 0n, coverageMonths: 6, allocated: m("100"), backed: 0n });
    expect(result.coverageMonths).toBeNull();
    expect(result.progress).toBeNull();
  });
});

describe("Reference H and I: simulators", () => {
  test("H: 20% shopping reduction", () => {
    const result = expenseReduction([{ key: "shopping", monthly: m("5000") }], 2000n);
    expect(d(result.monthly)).toBe("1000.00");
    expect(d(result.annual)).toBe("12000.00");
  });
  test("overlapping scopes count once", () => {
    const result = expenseReduction(
      [
        { key: "shopping", monthly: m("5000") },
        { key: "shopping", monthly: m("5000") },
      ],
      2000n,
    );
    expect(d(result.monthly)).toBe("1000.00");
  });
  test("I: capacity", () => {
    const base = multiGoal(m("10000"), [
      { key: "emergency", amount: m("4000") },
      { key: "laptop", amount: m("3000") },
      { key: "education", amount: m("3000") },
    ]);
    expect(d(base.unallocated)).toBe("0.00");
    expect(base.exceedsCapacity).toBe(false);
    const raised = multiGoal(m("10000"), [
      { key: "emergency", amount: m("4000") },
      { key: "laptop", amount: m("3000") },
      { key: "education", amount: m("5000") },
    ]);
    expect(d(raised.total)).toBe("12000.00");
    expect(d(raised.shortfall)).toBe("2000.00");
    expect(raised.exceedsCapacity).toBe(true);
  });
  test("savings projection excludes returns", () => {
    const result = savingsProjection({ initial: m("10000"), monthly: m("5000"), months: 12, target: m("80000") });
    expect(d(result.final)).toBe("70000.00");
    expect(result.reachesTarget).toBe(false);
    expect(result.monthsToTarget).toBe(14n);
  });
});

describe("helpers", () => {
  test("integer arithmetic", () => {
    expect(ceilDiv(10n, 3n)).toBe(4n);
    expect(quotient(m("30000"), m("15000"))).toBe("2.00");
    expect(quotient(1n, 0n)).toBeNull();
    expect(median([3n, 1n, 2n])).toBe(2n);
    expect(median([1n, 2n])).toBe(2n);
    expect(median([])).toBeNull();
    expect(addMonths("2026-12-01", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-01", -1)).toBe("2025-12-01");
    expect(daysInMonth("2028-02-01")).toBe(29);
  });
});
