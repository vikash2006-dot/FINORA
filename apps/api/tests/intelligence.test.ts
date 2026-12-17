import { minor } from "../src/finance/domain";
import { contributionsNeeded } from "../src/finance/planning";
import {
  addCalendarMonths,
  amountChange,
  change,
  composite,
  debtManagement,
  detectRecurrence,
  emergencyPreparedness,
  fixed,
  goalPace,
  normalized,
  paise,
  pulseBand,
  rational,
  savingsDecomposition,
  savingsHealth,
  significantIncrease,
  spendingDiscipline,
  unusualAmount,
  whole,
  add,
  type Payment,
} from "../src/intelligence/math";

const r = (value: number) => whole(value);
const money = (rupees: string) => minor(rupees);

describe("Phase 7 Pulse references", () => {
  test("A · complete assessment is exactly 70 with listed contributions", () => {
    const result = composite([
      { component: "savings", score: r(80) },
      { component: "debt", score: r(70) },
      { component: "emergency", score: r(50) },
      { component: "spending", score: r(85) },
      { component: "goals", score: r(60) },
    ]);
    expect(result.status).toBe("complete");
    expect(result.coverage).toBe(100);
    expect(fixed(result.score!, 8)).toBe("70.00000000");
    expect(Object.fromEntries(Object.entries(result.contributions).map(([key, value]) => [key, fixed(value!, 2)]))).toEqual({
      savings: "20.00",
      debt: "14.00",
      emergency: "10.00",
      spending: "17.00",
      goals: "9.00",
    });
    expect(pulseBand(result.score)).toBe("Developing");
  });

  test("B · provisional assessment divides by available weight", () => {
    const result = composite([
      { component: "savings", score: r(80) },
      { component: "debt", score: r(70) },
      { component: "emergency", score: r(50) },
      { component: "spending", score: r(85) },
      { component: "goals", score: null },
    ]);
    expect(result.status).toBe("provisional");
    expect(result.coverage).toBe(85);
    expect(fixed(result.weightedTotal, 2)).toBe("61.00");
    expect(fixed(result.score!, 8)).toBe("71.76470588");
    expect(fixed(result.score!, 0)).toBe("72");
    expect(result.missing).toEqual(["goals"]);
  });

  test("C · insufficient coverage suppresses the composite", () => {
    const result = composite([
      { component: "savings", score: r(80) },
      { component: "spending", score: r(85) },
      { component: "goals", score: r(60) },
      { component: "debt", score: null },
      { component: "emergency", score: null },
    ]);
    expect(result.status).toBe("insufficient");
    expect(result.coverage).toBe(60);
    expect(result.score).toBeNull();
    expect(result.missing).toEqual(["debt", "emergency"]);
  });

  test("D · savings health anchors, interpolation and unavailable income", () => {
    const d = savingsHealth(money("40000"), money("32000"))!;
    expect(fixed(d.rate, 2)).toBe("20.00");
    expect(fixed(d.score, 2)).toBe("80.00");
    expect(fixed(savingsHealth(money("40000"), money("34000"))!.score, 2)).toBe("65.00");
    expect(savingsHealth(0n, money("1000"))).toBeNull();
    expect(savingsHealth(-100n, 0n)).toBeNull();
    expect(fixed(savingsHealth(money("1000"), money("2000"))!.score, 2)).toBe("0.00");
    expect(fixed(savingsHealth(money("1000"), money("100"))!.score, 2)).toBe("100.00");
  });

  test("E · emergency preparedness is backed reserve over target, capped", () => {
    const target = money("15000") * 6n;
    expect(target).toBe(money("90000"));
    const e = emergencyPreparedness(money("45000"), target)!;
    expect(fixed(e.score, 2)).toBe("50.00");
    expect(fixed(emergencyPreparedness(money("120000"), target)!.score, 2)).toBe("100.00");
    expect(emergencyPreparedness(money("1000"), 0n)).toBeNull();
  });

  test("F · spending discipline from completed-period utilization", () => {
    const f = spendingDiscipline(money("22000"), money("20000"))!;
    expect(fixed(f.utilization, 2)).toBe("110.00");
    expect(fixed(f.score, 2)).toBe("80.00");
    const g = spendingDiscipline(money("23500"), money("20000"))!;
    expect(fixed(g.utilization, 2)).toBe("117.50");
    expect(fixed(g.score, 2)).toBe("65.00");
    expect(fixed(spendingDiscipline(money("15000"), money("20000"))!.score, 2)).toBe("100.00");
    expect(fixed(spendingDiscipline(money("-500"), money("20000"))!.score, 2)).toBe("100.00");
    expect(spendingDiscipline(money("100"), 0n)).toBeNull();
  });

  test("debt management anchors and goal pace", () => {
    expect(fixed(debtManagement(0n, money("40000"))!.score, 2)).toBe("100.00");
    expect(fixed(debtManagement(money("10000"), money("40000"))!.score, 2)).toBe("62.50");
    expect(fixed(debtManagement(money("30000"), money("40000"))!.score, 2)).toBe("0.00");
    expect(debtManagement(money("100"), 0n)).toBeNull();
    expect(fixed(goalPace(money("20000"), money("30000"))!, 2)).toBe("66.67");
    expect(fixed(goalPace(money("40000"), money("30000"))!, 2)).toBe("100.00");
    expect(goalPace(money("100"), 0n)).toBeNull();
  });
});

const payments = (rows: [string, string][]): Payment[] => rows.map(([date, amount], index) => ({ id: `p${index}`, date, amount: money(amount) }));

describe("Phase 7 recurring references", () => {
  test("G · month-end monthly pattern with April 30 estimate and annual equivalent", () => {
    const detection = detectRecurrence(payments([["2026-01-31", "499"], ["2026-02-28", "499"], ["2026-03-31", "499"]]))!;
    expect(detection.interval).toBe("monthly");
    expect(detection.occurrences).toHaveLength(3);
    expect(detection.representative).toBe(money("499"));
    expect(detection.amountKind).toBe("fixed");
    expect(detection.nextEstimate).toBe("2026-04-30");
    expect(paise(normalized(detection.representative, "monthly").annual)).toBe("5988.00");
  });

  test("calendar arithmetic: leap years, clamping and month end", () => {
    expect(addCalendarMonths("2024-01-31", 1, true)).toBe("2024-02-29");
    expect(addCalendarMonths("2024-01-30", 1)).toBe("2024-02-29");
    expect(addCalendarMonths("2026-01-15", 1)).toBe("2026-02-15");
    expect(addCalendarMonths("2026-11-30", 3, true)).toBe("2027-02-28");
    expect(addCalendarMonths("2024-02-29", 12)).toBe("2025-02-28");
  });

  test("weekly, quarterly, annual and insufficient patterns", () => {
    expect(detectRecurrence(payments([["2026-01-05", "100"], ["2026-01-12", "100"], ["2026-01-19", "100"], ["2026-01-26", "100"]]))!.interval).toBe("weekly");
    expect(detectRecurrence(payments([["2026-01-05", "100"], ["2026-01-12", "100"], ["2026-01-19", "100"]]))).toBeNull();
    expect(detectRecurrence(payments([["2025-04-10", "1200"], ["2025-07-11", "1200"], ["2025-10-09", "1200"]]))!.interval).toBe("quarterly");
    const annual = detectRecurrence(payments([["2025-03-02", "2400"], ["2026-03-05", "2400"]]))!;
    expect(annual.interval).toBe("annual");
    expect(annual.confidence).toBeLessThan(80);
    expect(detectRecurrence(payments([["2026-03-01", "499"]]))).toBeNull();
    expect(detectRecurrence(payments([["2026-01-03", "499"], ["2026-02-20", "499"], ["2026-03-04", "499"]]))).toBeNull();
  });

  test("variable bills stay recurring but are not fixed-price", () => {
    const detection = detectRecurrence(payments([["2026-01-07", "1840"], ["2026-02-06", "2210"], ["2026-03-08", "1975"]]))!;
    expect(detection.interval).toBe("monthly");
    expect(detection.amountKind).toBe("variable");
  });

  test("H · normalization of confirmed subscriptions", () => {
    const items: [string, "monthly" | "annual" | "quarterly"][] = [["499", "monthly"], ["199", "monthly"], ["2400", "annual"], ["1200", "quarterly"]];
    const totals = items.reduce(
      (sum, [amount, interval]) => {
        const value = normalized(money(amount), interval);
        return { monthly: add(sum.monthly, value.monthly), annual: add(sum.annual, value.annual) };
      },
      { monthly: whole(0), annual: whole(0) },
    );
    expect(paise(totals.monthly)).toBe("1298.00");
    expect(paise(totals.annual)).toBe("15576.00");
    const weekly = normalized(money("100"), "weekly");
    expect(paise(weekly.annual)).toBe("5200.00");
    expect(paise(weekly.monthly)).toBe("433.33");
  });

  test("I · a step change stays fixed-price with an observed change", () => {
    const detection = detectRecurrence(payments([["2026-01-10", "299"], ["2026-02-10", "299"], ["2026-03-10", "349"]]))!;
    expect(detection.amountKind).toBe("fixed");
    expect(detection.representative).toBe(money("349"));
    expect(detection.latestChange).toEqual({ previous: money("299"), latest: money("349") });
  });

  test("I · observed recurring amount increase", () => {
    const result = amountChange(money("299"), money("349"), "monthly");
    expect(result.difference).toBe(money("50"));
    expect(fixed(result.relative!, 2)).toBe("16.72");
    expect(paise(result.annualImpact)).toBe("600.00");
    expect(fixed(amountChange(money("499"), money("599")).relative!, 2)).toBe("20.04");
  });

  test("N · subscription reduction simulation totals", () => {
    const selected: [string, "monthly" | "annual"][] = [["499", "monthly"], ["199", "monthly"], ["2400", "annual"]];
    const monthly = selected.reduce((sum, [amount, interval]) => add(sum, normalized(money(amount), interval).monthly), whole(0));
    const annual = selected.reduce((sum, [amount, interval]) => add(sum, normalized(money(amount), interval).annual), whole(0));
    expect(paise(monthly)).toBe("898.00");
    expect(paise(annual)).toBe("10776.00");
  });
});

describe("Phase 7 insight references", () => {
  test("J · spending increase passes both thresholds", () => {
    const result = change(money("5000"), money("6600"));
    expect(result.absolute).toBe(money("1600"));
    expect(fixed(result.relative!, 2)).toBe("32.00");
    expect(significantIncrease(money("5000"), money("6600"), money("500"), 25)).toBe(true);
    expect(significantIncrease(money("5000"), money("5400"), money("500"), 25)).toBe(false);
    expect(significantIncrease(money("100"), money("400"), money("500"), 25)).toBe(false);
  });

  test("K · zero baseline has no relative change", () => {
    const result = change(0n, money("1500"));
    expect(result.absolute).toBe(money("1500"));
    expect(result.relative).toBeNull();
    expect(result.newlyObserved).toBe(true);
    expect(significantIncrease(0n, money("1500"), money("500"), 25)).toBe(false);
  });

  test("L · savings change decomposition", () => {
    const result = savingsDecomposition({ income: money("40000"), expenses: money("25000") }, { income: money("40000"), expenses: money("30000") });
    expect(result.incomeChange).toBe(0n);
    expect(result.expenseChange).toBe(money("5000"));
    expect(result.savingsChange).toBe(-money("5000"));
    expect(fixed(result.previousRate!, 2)).toBe("37.50");
    expect(fixed(result.currentRate!, 2)).toBe("25.00");
    expect(fixed(result.rateChangePoints!, 2)).toBe("-12.50");
  });

  test("M · report arithmetic", () => {
    const rate = savingsHealth(money("40000"), money("14500"))!.rate;
    expect(fixed(rate, 2)).toBe("63.75");
    expect(fixed(spendingDiscipline(money("14500"), money("20000"))!.utilization, 2)).toBe("72.50");
  });

  test("O · multi-domain non-overlapping scenario", () => {
    const shoppingReduction = (money("5000") * 20n) / 100n;
    expect(shoppingReduction).toBe(money("1000"));
    expect(contributionsNeeded(money("55000"), money("5000"))).toBe(11n);
    expect(contributionsNeeded(money("55000"), money("6000"))).toBe(10n);
  });

  test("robust anomaly detection needs eight comparable payments", () => {
    const history = ["400", "420", "380", "410", "395", "405", "415", "390"].map(money);
    expect(unusualAmount(money("2500"), history)!.unusual).toBe(true);
    expect(unusualAmount(money("430"), history)!.unusual).toBe(false);
    expect(unusualAmount(money("2500"), history.slice(0, 7))).toBeNull();
    const flat = Array(8).fill(money("500"));
    expect(unusualAmount(money("1600"), flat)!.unusual).toBe(true);
    expect(unusualAmount(money("700"), flat)!.unusual).toBe(false);
  });

  test("rationals never produce NaN or Infinity", () => {
    expect(() => rational(1n, 0n)).toThrow(RangeError);
    expect(fixed(rational(-1n, 3n), 2)).toBe("-0.33");
    expect(fixed(rational(1n, 200n), 2)).toBe("0.01");
  });
});
