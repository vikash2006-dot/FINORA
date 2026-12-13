import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import type { LedgerClass, LedgerDirection } from "@prisma/client";

export const assets = [
  "savings",
  "current",
  "cash",
  "wallet",
  "deposit",
  "investment",
  "other_asset",
] as const;
export const debts = [
  "credit_card",
  "personal_loan",
  "education_loan",
  "vehicle_loan",
  "home_loan",
  "other_liability",
] as const;
export const cashKinds: readonly string[] = [
  "savings",
  "current",
  "cash",
  "wallet",
];
export const assetKinds: readonly string[] = assets;
export const accountKinds = [...assets, ...debts] as const;
export const entryKinds = [
  "income",
  "expense",
  "transfer",
  "card_purchase",
  "card_repayment",
  "loan_disbursement",
  "loan_repayment",
] as const;
export const amount = z.string().regex(/^\d{1,14}(\.\d{1,2})?$/);
export const date = z.iso
  .date()
  .transform((value) => new Date(value + "T00:00:00.000Z"));
export const id = z.uuid();
export const label = z.string().trim().min(1).max(80);
export const note = z.string().trim().max(400);
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const cardDetails = z.strictObject({
  creditLimit: amount.optional(),
  closingDay: z.number().int().min(1).max(31).optional(),
  dueDay: z.number().int().min(1).max(31).optional(),
});
export const loanDetails = z.strictObject({
  originalPrincipal: amount.optional(),
  annualRate: amount.optional(),
  rateType: z.enum(["fixed", "variable"]).optional(),
  emi: amount.optional(),
  frequency: z.enum(["weekly", "monthly", "quarterly", "annual"]).optional(),
  nextPayment: z.iso.date().optional(),
  maturity: z.iso.date().optional(),
});
export const details = z.union([cardDetails, loanDetails]);
export const accountEdit = z
  .strictObject({
    name: label,
    institution: label.nullable().optional(),
    description: note.nullable().optional(),
    colour: colour.nullable().optional(),
    metadata: details.optional(),
  })
  .partial();
export const accountCreate = accountEdit.extend({
  name: label,
  kind: z.enum(accountKinds),
  currency: z.literal("INR").default("INR"),
  opening: amount.default("0"),
  openingDate: date,
});
export const posting = z.strictObject({
  kind: z.enum(entryKinds),
  accountId: id,
  destinationId: id.optional(),
  categoryId: id.optional(),
  amount,
  date,
  merchant: label.optional(),
  description: note.optional(),
  tags: z.array(label).max(10).default([]),
  principal: amount.optional(),
  interest: amount.optional(),
  fees: amount.optional(),
});
export const refund = z.strictObject({
  amount,
  date,
  destinationId: id.optional(),
  description: note.optional(),
});
export const adjustment = z.strictObject({
  balance: z.string().regex(/^-?\d{1,14}(\.\d{1,2})?$/),
  date,
  description: note.min(3),
});
export const categoryCreate = z.strictObject({
  name: label,
  classification: z.enum(["income", "expense"]),
  colour: colour.optional(),
  icon: label.optional(),
});
export const categoryEdit = categoryCreate
  .omit({ classification: true })
  .partial();
export const rule = z.strictObject({
  merchantPattern: label,
  categoryId: id,
  priority: z.number().int().min(0).max(1000).default(0),
  enabled: z.boolean().default(true),
});
export const filters = z.strictObject({
  accountId: id.optional(),
  categoryId: id.optional(),
  kind: z.enum([...entryKinds, "refund", "opening", "adjustment"]).optional(),
  from: date.optional(),
  to: date.optional(),
  search: label.optional(),
  min: amount.optional(),
  max: amount.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(["asc", "desc"]).default("desc"),
});
export const reporting = z.strictObject({
  from: date.optional(),
  to: date.optional(),
  period: z
    .enum(["current", "previous", "three", "six", "year"])
    .default("current"),
});
export const keySchema = z
  .string()
  .min(8)
  .max(120)
  .regex(/^[\w.-]+$/);
export function minor(value: string) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  return (
    (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) *
    (negative ? -1n : 1n)
  );
}
export function decimal(value: bigint) {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}
export function ratio(value: bigint, base: bigint) {
  if (base <= 0n) return null;
  const magnitude = value < 0n ? -value : value;
  const rounded = (magnitude * 10000n + base / 2n) / base;
  return decimal(value < 0n ? -rounded : rounded);
}
export function normal(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
export function day(value: Date) {
  return value.toISOString().slice(0, 10);
}
export function localDay(zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts()
      .map(({ type, value }) => [type, value]),
  );
  return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`);
}
export function validDate(value: Date, today: Date) {
  if (value > today || value.getUTCFullYear() < 1900)
    throw new BadRequestException();
}
export type Line = {
  ledgerAccountId: string;
  direction: LedgerDirection;
  amount: bigint;
};
export function line(
  ledgerAccountId: string,
  direction: LedgerDirection,
  amount: bigint,
): Line {
  return { ledgerAccountId, direction, amount };
}
export function flip(direction: LedgerDirection): LedgerDirection {
  return direction === "debit" ? "credit" : "debit";
}
export function signed(
  direction: LedgerDirection,
  classification: LedgerClass,
  amount: bigint,
) {
  const normalDirection =
    classification === "asset" || classification === "expense"
      ? "debit"
      : "credit";
  return direction === normalDirection ? amount : -amount;
}
export function verifyLines(lines: Line[]) {
  if (
    lines.length < 2 ||
    new Set(lines.map((item) => item.ledgerAccountId)).size < 2 ||
    lines.some(
      (item) => item.amount <= 0n || item.amount > 9999999999999999n,
    ) ||
    lines.reduce(
      (sum, item) =>
        sum + (item.direction === "debit" ? item.amount : -item.amount),
      0n,
    ) !== 0n
  )
    throw new BadRequestException();
}

export const incomeCategories = [
  "Salary",
  "Freelance income",
  "Business income",
  "Stipend",
  "Scholarship",
  "Allowance",
  "Interest income",
  "Dividend income",
  "Gifts received",
  "Other income",
];
export const expenseCategories = [
  "Groceries",
  "Dining",
  "Rent",
  "Utilities",
  "Transport",
  "Shopping",
  "Education",
  "Healthcare",
  "Entertainment",
  "Subscriptions",
  "Travel",
  "Insurance",
  "Interest",
  "Fees and charges",
  "Gifts and donations",
  "Other expenses",
];

export function nextDayOfMonth(today: Date, dueDay: number) {
  const candidate = (offset: number) => {
    const year = today.getUTCFullYear(),
      month = today.getUTCMonth() + offset;
    return new Date(
      Date.UTC(
        year,
        month,
        Math.min(dueDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()),
      ),
    );
  };
  const current = candidate(0);
  return day(current < today ? candidate(1) : current);
}
