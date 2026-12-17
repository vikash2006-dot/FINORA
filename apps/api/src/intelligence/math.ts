// Phase 7 pure financial intelligence arithmetic. Money is integer paise
// (bigint); scores and ratios are exact rationals (bigint numerator and
// denominator) and are rounded only for presentation. Nothing here reads or
// writes the database.

export type Rational = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
export const rational = (n: bigint, d = 1n): Rational => {
  if (d === 0n) throw new RangeError("division by zero");
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};
export const add = (a: Rational, b: Rational) => rational(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rational, b: Rational) => rational(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rational, b: Rational) => rational(a.n * b.n, a.d * b.d);
export const div = (a: Rational, b: Rational) => rational(a.n * b.d, a.d * b.n);
export const cmp = (a: Rational, b: Rational) => {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
};
export const min = (a: Rational, b: Rational) => (cmp(a, b) <= 0 ? a : b);
export const max = (a: Rational, b: Rational) => (cmp(a, b) >= 0 ? a : b);
export const whole = (value: number | bigint) => rational(BigInt(value));

/** Decimal string with `places` digits, rounded half away from zero. */
export function fixed(value: Rational, places = 2): string {
  const scale = 10n ** BigInt(places);
  const negative = value.n < 0n;
  const n = negative ? -value.n : value.n;
  let units = (n * scale) / value.d;
  if (((n * scale) % value.d) * 2n >= value.d) units += 1n;
  const text = units.toString().padStart(places + 1, "0");
  const body = places ? `${text.slice(0, -places)}.${text.slice(-places)}` : text;
  return negative && units !== 0n ? `-${body}` : body;
}

/** Percentage (×100) of part over total, or null when total is not positive. */
export const percentOf = (part: bigint, total: bigint): Rational | null =>
  total > 0n ? rational(part * 100n, total) : null;

/**
 * Piecewise-linear interpolation through anchors (x ascending). Inputs below
 * the first anchor take its score and above the last anchor take the last.
 */
export function interpolate(x: Rational, anchors: [number, number][]): Rational {
  const points = anchors.map(([ax, ay]) => [rational(BigInt(Math.round(ax * 1000)), 1000n), whole(ay)] as const);
  if (cmp(x, points[0][0]) <= 0) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (cmp(x, x1) <= 0) {
      const [x0, y0] = points[i - 1];
      return add(y0, div(mul(sub(x, x0), sub(y1, y0)), sub(x1, x0)));
    }
  }
  return points.at(-1)![1];
}

// ---------------------------------------------------------------- Pulse v1

export const PULSE_METHODOLOGY = "pulse-v1";
export const pulseComponents = ["savings", "debt", "emergency", "spending", "goals"] as const;
export type PulseComponent = (typeof pulseComponents)[number];
export const pulseWeights: Record<PulseComponent, number> = {
  savings: 25,
  debt: 20,
  emergency: 20,
  spending: 20,
  goals: 15,
};
export const pulseAnchors = {
  savings: [[0, 0], [5, 25], [10, 50], [20, 80], [30, 100]] as [number, number][],
  debt: [[0, 100], [10, 90], [20, 75], [30, 50], [40, 25], [50, 0]] as [number, number][],
  spending: [[100, 100], [110, 80], [125, 50], [150, 0]] as [number, number][],
};

/** Savings health from recorded income and net expenses; null when income ≤ 0. */
export function savingsHealth(income: bigint, expenses: bigint) {
  const rate = percentOf(income - expenses, income);
  return rate ? { rate, score: interpolate(rate, pulseAnchors.savings) } : null;
}
export function debtManagement(servicing: bigint, income: bigint) {
  const burden = percentOf(servicing, income);
  return burden ? { burden, score: interpolate(burden, pulseAnchors.debt) } : null;
}
export function spendingDiscipline(spent: bigint, limit: bigint) {
  const utilization = percentOf(spent, limit);
  return utilization ? { utilization, score: interpolate(utilization, pulseAnchors.spending) } : null;
}
/** Backed reserve over target, capped at 100. */
export function emergencyPreparedness(backed: bigint, target: bigint) {
  if (target <= 0n) return null;
  const score = min(rational((backed < 0n ? 0n : backed) * 100n, target), whole(100));
  return { score, coverageRatio: rational(backed, target) };
}
/** Funded progress over expected progress to date, capped at 100. */
export function goalPace(funded: bigint, expected: bigint) {
  if (expected <= 0n) return null;
  return min(rational((funded < 0n ? 0n : funded) * 100n, expected), whole(100));
}

export type ComponentScore = { component: PulseComponent; score: Rational | null };
export function composite(components: ComponentScore[]) {
  const available = components.filter((item) => item.score !== null);
  const coverage = available.reduce((sum, item) => sum + pulseWeights[item.component], 0);
  const weighted = available.reduce(
    (sum, item) => add(sum, mul(item.score!, whole(pulseWeights[item.component]))),
    whole(0),
  );
  const contributions = Object.fromEntries(
    available.map((item) => [item.component, div(mul(item.score!, whole(pulseWeights[item.component])), whole(100))]),
  ) as Partial<Record<PulseComponent, Rational>>;
  const status =
    available.length === pulseComponents.length
      ? ("complete" as const)
      : coverage >= 80 && available.length >= 4
        ? ("provisional" as const)
        : ("insufficient" as const);
  const score = status === "insufficient" ? null : div(weighted, whole(coverage));
  return {
    status,
    coverage,
    weightedTotal: div(weighted, whole(100)),
    score,
    contributions,
    missing: pulseComponents.filter((component) => !available.some((item) => item.component === component)),
  };
}
export function pulseBand(score: Rational | null) {
  if (!score) return null;
  if (cmp(score, whole(90)) >= 0) return "Strong across measured dimensions";
  if (cmp(score, whole(75)) >= 0) return "Generally strong";
  if (cmp(score, whole(50)) >= 0) return "Developing";
  return "Areas requiring attention";
}

// ---------------------------------------------------------------- dates

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);
export const parseDay = (value: string) => new Date(value + "T00:00:00.000Z");
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);
export const addDays = (value: string, days: number) => isoDay(new Date(parseDay(value).getTime() + days * 86_400_000));
const lastDay = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
/**
 * Calendar month arithmetic anchored to the payment's day of month: a
 * month-end payment (31 Jan, 28 Feb in a common year, 30 Apr) stays at month
 * end; other days clamp to the target month's length.
 */
export function addCalendarMonths(value: string, months: number, monthEnd = false) {
  const date = parseDay(value);
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month0 = total - year * 12;
  const day = monthEnd ? lastDay(year, month0) : Math.min(date.getUTCDate(), lastDay(year, month0));
  return isoDay(new Date(Date.UTC(year, month0, day)));
}
export const isMonthEnd = (value: string) => {
  const date = parseDay(value);
  return date.getUTCDate() === lastDay(date.getUTCFullYear(), date.getUTCMonth());
};

// ---------------------------------------------------------------- recurring

export const RECURRING_METHODOLOGY = "recurring-v1";
export const intervals = ["weekly", "biweekly", "monthly", "quarterly", "semiannual", "annual"] as const;
export type Interval = (typeof intervals)[number] | "custom";
export const intervalRules: Record<(typeof intervals)[number], { days?: number; months?: number; tolerance: number; minimum: number }> = {
  weekly: { days: 7, tolerance: 2, minimum: 4 },
  biweekly: { days: 14, tolerance: 3, minimum: 4 },
  monthly: { months: 1, tolerance: 5, minimum: 3 },
  quarterly: { months: 3, tolerance: 10, minimum: 3 },
  semiannual: { months: 6, tolerance: 14, minimum: 2 },
  annual: { months: 12, tolerance: 21, minimum: 2 },
};

/** Next expected date after `from` for an interval (calendar-aware for months). */
export function nextDate(from: string, interval: Interval, customDays?: number | null, monthEnd = false) {
  if (interval === "custom") return addDays(from, customDays ?? 30);
  const rule = intervalRules[interval];
  return rule.months ? addCalendarMonths(from, rule.months, monthEnd) : addDays(from, rule.days!);
}

export type Payment = { id: string; date: string; amount: bigint };
const median = (values: bigint[]) => {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2n;
};
export const medianPaise = median;
/** Fixed-price tolerance: the larger of ₹10 or 5% of the representative amount. */
export const amountTolerance = (representative: bigint) => {
  const fivePercent = (representative * 5n + 99n) / 100n;
  return fivePercent > 1000n ? fivePercent : 1000n;
};

export type Detection = {
  interval: (typeof intervals)[number];
  occurrences: Payment[];
  representative: bigint;
  amountKind: "fixed" | "variable";
  monthEnd: boolean;
  lastObserved: string;
  nextEstimate: string;
  confidence: number;
  factors: { merchant: number; interval: number; amount: number; occurrences: number };
  reasons: string[];
  latestChange: { previous: bigint; latest: bigint } | null;
};

/**
 * Detects the best-supported recurrence among a single merchant's payments.
 * Each consecutive interval must match the rule within its tolerance
 * (calendar-aware for monthly and longer intervals; the month-end policy
 * keeps 31 Jan → 28 Feb → 31 Mar aligned). Only the most recent unbroken run
 * counts. Returns null when no rule has its minimum qualifying occurrences.
 */
export function detectRecurrence(input: Payment[], merchantConsistent = true): Detection | null {
  const payments = [...input].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  let best: Detection | null = null;
  for (const interval of intervals) {
    const rule = intervalRules[interval];
    // Longest run ending at the latest payment.
    const run: Payment[] = [payments.at(-1)!];
    let deviations = 0;
    for (let i = payments.length - 2; i >= 0; i--) {
      const later = run[0];
      const candidate = payments[i];
      const gap = daysBetween(candidate.date, later.date);
      if (gap === 0) continue;
      const monthEnd = isMonthEnd(candidate.date) && isMonthEnd(later.date);
      const expected = rule.months ? addCalendarMonths(candidate.date, rule.months, monthEnd) : addDays(candidate.date, rule.days!);
      const deviation = Math.abs(daysBetween(expected, later.date));
      if (deviation > rule.tolerance) {
        if (gap < (rule.days ?? rule.months! * 28) - rule.tolerance) continue; // an extra purchase inside the cycle
        break;
      }
      deviations += deviation;
      run.unshift(candidate);
    }
    if (rule.months) {
      const months = new Set(run.map((item) => item.date.slice(0, 7)));
      if (months.size !== run.length) continue;
    }
    if (run.length < rule.minimum) continue;
    // Stable segments: consecutive amounts within the fixed-price tolerance of
    // their segment's first payment. One segment is a fixed price; two
    // segments (the latest with at least one payment) is a fixed price with an
    // observed change; more is a variable recurring payment.
    const amounts = run.map((item) => item.amount);
    const segments: bigint[][] = [];
    for (const value of amounts) {
      const last = segments.at(-1);
      const anchor = last?.[0];
      if (last && anchor !== undefined && (value > anchor ? value - anchor : anchor - value) <= amountTolerance(anchor)) last.push(value);
      else segments.push([value]);
    }
    const amountKind = segments.length <= 2 ? ("fixed" as const) : ("variable" as const);
    const representative = amountKind === "fixed" ? median(segments.at(-1)!) : median(amounts);
    const tolerance = amountTolerance(representative);
    const within = segments.length === 1 ? amounts.length : segments.length === 2 ? amounts.length - 1 : Math.max(...segments.map((item) => item.length));
    const monthEnd = run.every((item) => isMonthEnd(item.date)) && Boolean(rule.months);
    // Confidence factors (heuristic, not a calibrated probability).
    const merchant = merchantConsistent ? 30 : 15;
    const meanDeviation = deviations / Math.max(1, run.length - 1);
    const intervalScore = Math.round(35 * Math.max(0, 1 - meanDeviation / (rule.tolerance + 1)));
    const amountScore = Math.round((20 * within) / amounts.length);
    // Evidence beyond the minimum earns up to 15; limited-history semiannual
    // and annual patterns are capped as possible candidates.
    const occurrenceScore = Math.min(15, Math.round((15 * (run.length - rule.minimum + 1)) / 4));
    const raw = merchant + intervalScore + amountScore + occurrenceScore;
    const confidence = (interval === "annual" || interval === "semiannual") && run.length < 3 ? Math.min(raw, 70) : raw;
    const latest = run.at(-1)!;
    const previous = run.at(-2)!;
    const detection: Detection = {
      interval,
      occurrences: run,
      representative,
      amountKind,
      monthEnd,
      lastObserved: latest.date,
      nextEstimate: rule.months ? addCalendarMonths(latest.date, rule.months, monthEnd) : addDays(latest.date, rule.days!),
      confidence,
      factors: { merchant, interval: intervalScore, amount: amountScore, occurrences: occurrenceScore },
      reasons: [
        `${run.length} payments to the same merchant ${rule.months ? `in ${run.length} distinct ${interval === "monthly" ? "calendar months" : "periods"}` : "at regular intervals"}, about ${rule.months ? `${rule.months} month${rule.months > 1 ? "s" : ""}` : `${rule.days} days`} apart (tolerance ±${rule.tolerance} days).`,
        amountKind === "fixed"
          ? `Amounts stay within ₹${(Number(tolerance) / 100).toFixed(2)} of the typical payment.`
          : "Amounts vary between payments, so this is treated as a variable recurring payment.",
      ],
      latestChange:
        segments.length === 2
          ? { previous: median(segments[0]), latest: median(segments[1]) }
          : amountKind === "variable" && previous.amount !== latest.amount
            ? { previous: previous.amount, latest: latest.amount }
            : null,
    };
    if (!best || detection.occurrences.length * 100 + detection.confidence > best.occurrences.length * 100 + best.confidence)
      best = detection;
  }
  return best;
}
export const confidenceLabel = (confidence: number) =>
  confidence >= 80 ? "Strong recurring candidate" : confidence >= 60 ? "Possible recurring candidate" : "Insufficient evidence";

/**
 * Exact monthly and annual equivalents. Weekly uses 52 weeks a year,
 * biweekly 26, semiannual 2; custom intervals use 365 days a year.
 */
export function normalized(amount: bigint, interval: Interval, customDays?: number | null) {
  const perYear: Rational =
    interval === "weekly" ? whole(52)
    : interval === "biweekly" ? whole(26)
    : interval === "monthly" ? whole(12)
    : interval === "quarterly" ? whole(4)
    : interval === "semiannual" ? whole(2)
    : interval === "annual" ? whole(1)
    : rational(365n, BigInt(customDays ?? 30));
  const annual = mul(rational(amount), perYear);
  return { annual, monthly: div(annual, whole(12)) };
}
export const paise = (value: Rational) => fixed(div(value, whole(100)), 2);

/** Observed change between two comparable payments. */
export function amountChange(previous: bigint, latest: bigint, interval: Interval = "monthly", customDays?: number | null) {
  const difference = latest - previous;
  const relative = previous > 0n ? rational(difference * 100n, previous) : null;
  const annual = mul(rational(difference), normalized(1n, interval, customDays).annual);
  return { difference, relative, annualImpact: annual };
}

// ---------------------------------------------------------------- insights

/** Change between two comparable totals; relative change is null when the baseline is not positive. */
export function change(previous: bigint, current: bigint) {
  return {
    absolute: current - previous,
    relative: previous > 0n ? rational((current - previous) * 100n, previous) : null,
    newlyObserved: previous <= 0n && current > 0n,
  };
}
/** Spending increase rule: both the absolute and relative thresholds must be met. */
export function significantIncrease(previous: bigint, current: bigint, minimumPaise: bigint, minimumPercent: number) {
  const result = change(previous, current);
  return result.absolute >= minimumPaise && result.relative !== null && cmp(result.relative, whole(minimumPercent)) >= 0;
}
export function savingsDecomposition(previous: { income: bigint; expenses: bigint }, current: { income: bigint; expenses: bigint }) {
  const previousSavings = previous.income - previous.expenses;
  const currentSavings = current.income - current.expenses;
  const previousRate = percentOf(previousSavings, previous.income);
  const currentRate = percentOf(currentSavings, current.income);
  return {
    incomeChange: current.income - previous.income,
    expenseChange: current.expenses - previous.expenses,
    savingsChange: currentSavings - previousSavings,
    previousSavings,
    currentSavings,
    previousRate,
    currentRate,
    rateChangePoints: previousRate && currentRate ? sub(currentRate, previousRate) : null,
  };
}

/**
 * Robust unusual-amount test using the median absolute deviation of the
 * comparable history (which must exclude the evaluated payment). Needs at
 * least eight comparable payments. When the MAD is zero the fallback is a
 * fixed 50% margin over the median. A minimum absolute difference avoids
 * flagging trivial amounts. Returns null when the history is insufficient.
 */
export function unusualAmount(amount: bigint, history: bigint[], minimumDifference = 100000n) {
  if (history.length < 8) return null;
  const center = median(history);
  const deviations = history.map((value) => (value > center ? value - center : center - value));
  const mad = median(deviations);
  // Modified z-score > 3.5 ⇔ |x − median| × 0.6745 > 3.5 × MAD.
  const distance = amount - center;
  const unusual =
    distance >= minimumDifference &&
    (mad === 0n ? distance * 2n > center : distance * 6745n > 35000n * mad);
  return { unusual, median: center, mad, distance };
}

/** Category share of total net expenses; null when the denominator is not positive. */
export const share = (part: bigint, total: bigint) => (total > 0n && part >= 0n ? rational(part * 100n, total) : null);
