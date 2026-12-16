// Deterministic budget and goal arithmetic. All money is integer paise
// (bigint); percentages are returned as two-decimal strings. Nothing here reads
// or writes the ledger: callers pass authoritative ledger totals in.
import { decimal, ratio } from "./domain";

export type Rollover = "none" | "positive" | "signed";

/** Rounds a / b half-up to two decimals and returns it as a decimal string. */
export function quotient(numerator: bigint, denominator: bigint) {
  if (denominator <= 0n) return null;
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const value = (magnitude * 100n + denominator / 2n) / denominator;
  return decimal(negative ? -value : value);
}

/** Integer division rounded up, for whole contributions and paise. */
export function ceilDiv(numerator: bigint, denominator: bigint) {
  if (denominator <= 0n) throw new RangeError("Denominator must be positive");
  if (numerator <= 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** Limit usage for one scope. Utilization is null when the limit is zero. */
export function usage(limit: bigint, spent: bigint) {
  const remaining = limit - spent;
  return {
    limit,
    spent,
    remaining,
    overspent: max(0n, spent - limit),
    utilization: ratio(spent, limit),
  };
}

/**
 * Carryover into the next month. Overspending never reduces the next month
 * under "positive"; under "signed" it does, and the effective limit may go
 * negative (callers show zero available plus the unresolved deficit).
 */
export function carryover(policy: Rollover, remaining: bigint) {
  if (policy === "positive") return max(0n, remaining);
  if (policy === "signed") return remaining;
  return 0n;
}

export type MonthInput = {
  month: string;
  /** Base limit configured for the month; undefined when not budgeted. */
  base?: bigint;
  policy?: Rollover;
  spent: bigint;
  /** Whether the month has ended (carryover settles only after it ends). */
  closed: boolean;
};

/** Walks consecutive months and derives carryover and effective limits. */
export function rolloverChain(months: MonthInput[]) {
  const result: {
    month: string;
    base: bigint;
    carry: bigint;
    effective: bigint;
    available: bigint;
    deficit: bigint;
    spent: bigint;
    remaining: bigint;
    policy: Rollover;
    carriedFrom?: { month: string; remaining: bigint; policy: Rollover };
  }[] = [];
  let previous: (typeof result)[number] | undefined;
  let previousClosed = false;
  for (const item of months) {
    if (item.base === undefined) {
      previous = undefined;
      previousClosed = item.closed;
      continue;
    }
    const carry =
      previous && previousClosed
        ? carryover(previous.policy, previous.remaining)
        : 0n;
    const effective = item.base + carry;
    const row = {
      month: item.month,
      base: item.base,
      carry,
      effective,
      available: max(0n, effective),
      deficit: effective < 0n ? -effective : 0n,
      spent: item.spent,
      remaining: effective - item.spent,
      policy: item.policy ?? "none",
      ...(previous && previousClosed && carry !== 0n
        ? {
            carriedFrom: {
              month: previous.month,
              remaining: previous.remaining,
              policy: previous.policy,
            },
          }
        : {}),
    };
    result.push(row);
    previous = row;
    previousClosed = item.closed;
  }
  return result;
}

/**
 * Pace for a month: elapsed days include today. A constant-pace projection is
 * offered only after seven days with positive net spending.
 */
export function pace(input: {
  limit: bigint;
  spent: bigint;
  days: number;
  elapsed: number;
}) {
  const { limit, spent, days } = input;
  const elapsed = Math.max(0, Math.min(days, input.elapsed));
  const state =
    elapsed === 0 ? "future" : elapsed >= days ? "complete" : "current";
  const expected =
    elapsed === 0 ? 0n : (limit * BigInt(elapsed) + BigInt(days) / 2n) / BigInt(days);
  const reliable = state === "current" && elapsed >= 7 && spent > 0n;
  const projected = reliable
    ? (spent * BigInt(days) + BigInt(elapsed) / 2n) / BigInt(elapsed)
    : null;
  const remainingDays = state === "current" ? days - elapsed + 1 : 0;
  const positive = max(0n, limit - spent);
  return {
    state,
    days,
    elapsed,
    remainingDays,
    expectedToDate: expected,
    paceRatio: state === "future" ? null : ratio(spent, expected),
    projected,
    projectionNote: reliable
      ? "Constant-pace estimate: spending so far divided by elapsed days, times days in the month. Actual spending is rarely uniform."
      : state === "current"
        ? "Projection withheld until seven days have elapsed with positive net spending."
        : null,
    dailyAllowance:
      state === "current" ? positive / BigInt(remainingDays) : null,
  };
}

/** Months needed at a monthly contribution; null without a contribution. */
export function contributionsNeeded(remaining: bigint, monthly: bigint) {
  if (remaining <= 0n) return 0n;
  if (monthly <= 0n) return null;
  return ceilDiv(remaining, monthly);
}

/** Per-opportunity contribution rounded up to the paisa. */
export function requiredContribution(remaining: bigint, opportunities: number) {
  if (remaining <= 0n) return 0n;
  if (opportunities <= 0) return null;
  return ceilDiv(remaining, BigInt(opportunities));
}

/**
 * Monthly contributions fall on the first day of each month, starting the
 * month after `today`. Returns how many fall on or before the target date.
 */
export function opportunitiesUntil(today: string, target: string) {
  const [y, m] = today.split("-").map(Number);
  const [ty, tm] = target.split("-").map(Number);
  if (target <= today) return 0;
  // Every first of month after today up to and including the target month
  // counts, because the target date is never before its own month's first day.
  return Math.max(0, (ty - y) * 12 + (tm - m));
}

/** First-of-month date of the n-th contribution after today (n starts at 1). */
export function contributionDate(today: string, n: number) {
  const [y, m] = today.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + n, 1));
  return date.toISOString().slice(0, 10);
}

export function goalProgress(target: bigint, allocated: bigint) {
  return {
    target,
    allocated,
    remaining: max(0n, target - allocated),
    progress: ratio(allocated, target),
    reached: allocated >= target,
  };
}

export function emergencyFund(input: {
  essentialMonthly: bigint;
  coverageMonths: number;
  allocated: bigint;
  backed: bigint;
  monthly?: bigint;
}) {
  const target = input.essentialMonthly * BigInt(input.coverageMonths);
  const remaining = max(0n, target - input.allocated);
  return {
    target,
    remaining,
    progress: ratio(input.allocated, target),
    coverageMonths: quotient(input.allocated, input.essentialMonthly),
    backedCoverageMonths: quotient(input.backed, input.essentialMonthly),
    fullyBacked: input.backed >= input.allocated,
    contributionsNeeded:
      input.monthly === undefined
        ? null
        : contributionsNeeded(remaining, input.monthly),
  };
}

export function savingsProjection(input: {
  initial: bigint;
  monthly: bigint;
  months: number;
  target?: bigint;
}) {
  const points = Array.from({ length: input.months + 1 }, (_, n) => ({
    month: n,
    amount: input.initial + input.monthly * BigInt(n),
  }));
  const final = points[points.length - 1].amount;
  return {
    points,
    final,
    contributed: input.monthly * BigInt(input.months),
    reachesTarget:
      input.target === undefined ? null : final >= input.target,
    monthsToTarget:
      input.target === undefined
        ? null
        : contributionsNeeded(input.target - input.initial, input.monthly),
  };
}

/** Hypothetical reduction; overlapping scopes are counted once by key. */
export function expenseReduction(
  scopes: { key: string; monthly: bigint }[],
  percent: bigint,
) {
  const unique = new Map<string, bigint>();
  for (const scope of scopes) unique.set(scope.key, scope.monthly);
  const base = [...unique.values()].reduce((sum, value) => sum + max(0n, value), 0n);
  // percent is in hundredths (2000 = 20.00%).
  const monthly = (base * percent + 5000n) / 10000n;
  return { base, monthly, annual: monthly * 12n, scopes: unique.size };
}

export function multiGoal(
  capacity: bigint,
  contributions: { key: string; amount: bigint; remaining?: bigint }[],
) {
  const total = contributions.reduce((sum, item) => sum + item.amount, 0n);
  return {
    capacity,
    total,
    unallocated: max(0n, capacity - total),
    shortfall: max(0n, total - capacity),
    exceedsCapacity: total > capacity,
    goals: contributions.map((item) => ({
      key: item.key,
      amount: item.amount,
      months:
        item.remaining === undefined
          ? null
          : contributionsNeeded(item.remaining, item.amount),
    })),
  };
}

/** Median of integer paise values (mean of the middle pair, rounded half-up). */
export function median(values: bigint[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle] + 1n) / 2n;
}

/** Month helpers on YYYY-MM-01 strings. */
export function monthStart(value: string) {
  return value.slice(0, 7) + "-01";
}
export function addMonths(month: string, offset: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}
export function daysInMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
