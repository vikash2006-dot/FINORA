import {
  amount,
  decimal,
  flip,
  minor,
  ratio,
  verifyLines,
} from "../src/finance/domain";
import { postingLines, type Event } from "../src/finance/posting";

const bank = { id: "bank", kind: "savings", classification: "asset" } as const;
const cash = { id: "cash", kind: "cash", classification: "asset" } as const;
const card = {
  id: "card",
  kind: "credit_card",
  classification: "liability",
} as const;
const loan = {
  id: "loan",
  kind: "personal_loan",
  classification: "liability",
} as const;
const wages = {
  id: "wages",
  kind: "category",
  classification: "income",
} as const;
const groceries = {
  id: "groceries",
  kind: "category",
  classification: "expense",
} as const;

test.each([
  [
    { kind: "income", source: bank, category: wages },
    ["bank:debit", "wages:credit"],
  ],
  [
    { kind: "expense", source: bank, category: groceries },
    ["groceries:debit", "bank:credit"],
  ],
  [
    { kind: "transfer", source: bank, destination: cash },
    ["cash:debit", "bank:credit"],
  ],
  [
    { kind: "card_purchase", source: card, category: groceries },
    ["groceries:debit", "card:credit"],
  ],
  [
    { kind: "card_repayment", source: bank, destination: card },
    ["card:debit", "bank:credit"],
  ],
  [
    { kind: "loan_disbursement", source: loan, destination: bank },
    ["bank:debit", "loan:credit"],
  ],
  [
    {
      kind: "loan_repayment",
      source: bank,
      destination: loan,
      principal: 4000n,
      interest: 1000n,
      fees: 0n,
      interestAccount: groceries,
    },
    ["bank:credit", "loan:debit", "groceries:debit"],
  ],
] as [Omit<Event, "amount">, string[]][])(
  "posts a balanced %j",
  (event, expected) => {
    const lines = postingLines({ ...event, amount: 5000n });
    expect(
      lines.map((line) => `${line.ledgerAccountId}:${line.direction}`),
    ).toEqual(expected);
    expect(() =>
      verifyLines(
        lines.map((line) => ({ ...line, direction: flip(line.direction) })),
      ),
    ).not.toThrow();
  },
);

test("uses exact amounts and ties-away-from-zero percentage rounding", () => {
  expect(decimal(minor("0.10") + minor("0.20"))).toBe("0.30");
  expect(decimal(minor("99999999999999.99"))).toBe("99999999999999.99");
  expect(amount.safeParse("1.001").success).toBe(false);
  expect(ratio(1n, 32n)).toBe("3.13");
  expect(ratio(-1n, 32n)).toBe("-3.13");
  expect(ratio(0n, 0n)).toBeNull();
});
test("rejects unbalanced, duplicate-account and invalid classified postings", () => {
  expect(() =>
    verifyLines([
      { ledgerAccountId: "a", direction: "debit", amount: 10n },
      { ledgerAccountId: "b", direction: "credit", amount: 9n },
    ]),
  ).toThrow();
  expect(() =>
    postingLines({
      kind: "transfer",
      source: bank,
      destination: bank,
      amount: 10n,
    }),
  ).toThrow();
  expect(() =>
    postingLines({
      kind: "income",
      source: card,
      category: wages,
      amount: 10n,
    }),
  ).toThrow();
  expect(() =>
    postingLines({
      kind: "loan_repayment",
      source: bank,
      destination: loan,
      amount: 10n,
      principal: 9n,
      interest: 0n,
      fees: 0n,
    }),
  ).toThrow();
});

test("estimates dates from the entered due day and clamps short months", async () => {
  const { nextDayOfMonth } = await import("../src/finance/domain");
  expect(nextDayOfMonth(new Date("2026-02-10T00:00:00Z"), 31)).toBe(
    "2026-02-28",
  );
  expect(nextDayOfMonth(new Date("2026-12-30T00:00:00Z"), 1)).toBe(
    "2027-01-01",
  );
});
