import { createHash } from "node:crypto";
import { z } from "zod";
import { minor, decimal, normal } from "../finance/domain";
import { statementLine, type SourceLine } from "./parser";

export const decision = z.enum([
  "approved",
  "rejected",
  "pending",
  "linked",
  "duplicate",
]);
const correction = z.strictObject({
  date: z.iso.date().optional(),
  amount: z
    .string()
    .regex(/^(?!0+\.00$)\d{1,14}\.\d{2}$/)
    .optional(),
  direction: z.enum(["debit", "credit"]).optional(),
  description: z.string().trim().min(1).max(400).optional(),
});
export const review = z.strictObject({
  correction: correction.optional(),
  decision,
  linkedJournalId: z.uuid().optional(),
  kind: z
    .enum([
      "income",
      "expense",
      "transfer",
      "refund",
      "card_purchase",
      "card_repayment",
      "loan_disbursement",
      "loan_repayment",
    ])
    .optional(),
  destinationId: z.uuid().optional(),
  originalRowId: z.uuid().optional(),
  originalJournalId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  duplicateOverride: z.boolean().default(false),
  verifiedExtraction: z.boolean().optional(),
  principal: z
    .string()
    .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
    .optional(),
  interest: z
    .string()
    .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
    .optional(),
  fees: z
    .string()
    .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
    .optional(),
});
export const payload = z.object({
  source: statementLine,
  review: review
    .omit({ decision: true, duplicateOverride: true, linkedJournalId: true })
    .partial()
    .default({}),
});
export function effectiveSource(value: z.output<typeof payload>) {
  return { ...value.source, ...value.review.correction };
}
export const revision = z.number().int().nonnegative();

export function signature(accountId: string, row: SourceLine) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        accountId,
        row.date,
        row.direction,
        row.amount,
        normal(row.description),
      ]),
    )
    .digest("hex");
}

export function reconcile(
  lines: SourceLine[],
  opening: string | null,
  closing: string | null,
  invalidRows: number,
) {
  let debit = 0n,
    credit = 0n;
  let running = opening === null ? null : minor(opening),
    mismatches = 0;
  for (const row of lines) {
    const value = minor(row.amount);
    if (row.direction === "credit") credit += value;
    else debit += value;
    if (running !== null) {
      running += row.direction === "credit" ? value : -value;
      if (row.balance !== null && running !== minor(row.balance)) mismatches++;
    }
  }
  const difference =
    running !== null && closing !== null ? running - minor(closing) : null;
  return {
    opening,
    closing,
    debits: decimal(debit),
    credits: decimal(credit),
    expectedClosing: running === null ? null : decimal(running),
    difference: difference === null ? null : decimal(difference),
    mismatches,
    status:
      invalidRows || mismatches || (difference !== null && difference !== 0n)
        ? "mismatch"
        : difference === null
          ? "unavailable"
          : "balanced",
  };
}
