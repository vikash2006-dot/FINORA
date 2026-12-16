import {
  companionQuery,
  companionToolContracts,
  hasBoundToolOutput,
} from "../src/finance/companion-tools";

const ledgerReport = {
  title: "Recorded financial data",
  period: { from: "2025-06-01", to: "2025-06-30" },
  chart: null,
  metrics: [{ label: "Net worth", value: "82000.00" }],
  source: "FINORA posted ledger",
  limitation: "Synthetic report",
};

describe("Companion financial tool contracts", () => {
  test.each(Object.keys(companionToolContracts))(
    "accepts the scoped input for %s",
    (intent) => {
      const entity =
        intent === "accountEntity" ||
        intent === "spendingEntity" ||
        intent === "accountHistory"
          ? { entity: "Synthetic" }
          : {};
      expect(companionQuery.safeParse({ intent, ...entity }).success).toBe(
        true,
      );
      expect(
        companionQuery.safeParse({ intent, ...entity, owner: "override" })
          .success,
      ).toBe(false);
    },
  );

  test("rejects financial values in formats outside the exact ledger contract", () => {
    expect(hasBoundToolOutput("netWorth", ledgerReport)).toBe(true);
    expect(
      hasBoundToolOutput("netWorth", {
        ...ledgerReport,
        metrics: [{ label: "Net worth", value: 82000 }],
      }),
    ).toBe(false);
    expect(
      hasBoundToolOutput("netWorth", {
        ...ledgerReport,
        metrics: [{ label: "Net worth", value: "82000.001" }],
      }),
    ).toBe(false);
  });

  test("rejects a ledger report outside the scope of an import status tool", () => {
    expect(hasBoundToolOutput("quality", ledgerReport)).toBe(false);
    expect(
      hasBoundToolOutput("quality", {
        title: "Statement coverage",
        rows: { approvedUnposted: 3, posted: 4 },
        metrics: [],
        imports: [{ state: "review", count: 1 }],
        source: "Statement imports",
        limitation: "Only committed rows contribute",
      }),
    ).toBe(true);
  });

  test("rejects output that exceeds the tool metric budget", () => {
    expect(
      hasBoundToolOutput("income", {
        ...ledgerReport,
        metrics: [ledgerReport.metrics[0], ledgerReport.metrics[0]],
      }),
    ).toBe(false);
  });
});
