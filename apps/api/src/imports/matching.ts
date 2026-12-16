import type { Prisma } from "@prisma/client";
import { normal } from "../finance/domain";
import type { SourceLine } from "./parser";
import type { Tx } from "../finance/service";

const day = 86_400_000;
const movementKinds = [
  "transfer",
  "card_repayment",
  "loan_disbursement",
  "loan_repayment",
];
const ignored = new Set([
  "upi",
  "neft",
  "imps",
  "rtgs",
  "payment",
  "order",
  "txn",
  "pos",
  "purchase",
  "debit",
  "credit",
  "to",
  "from",
  "by",
]);
function words(value: string) {
  return new Set(
    normal(value)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 1 && !ignored.has(word)),
  );
}
export function similarity(left: string, right: string) {
  const a = words(left),
    b = words(right);
  const common = [...a].filter((word) => b.has(word)).length;
  return common ? Math.floor((200 * common) / (a.size + b.size)) : 0;
}
function dateWindow(source: SourceLine) {
  const center = Date.parse(source.date);
  const configured = Number(process.env.FINORA_IMPORT_MATCH_DAYS ?? 2);
  const days =
    Number.isInteger(configured) && configured >= 0 && configured <= 7
      ? configured
      : 2;
  return {
    gte: new Date(center - days * day),
    lte: new Date(center + days * day),
  };
}
function compatible(
  accountId: string,
  source: SourceLine,
): Prisma.FinancialJournalWhereInput {
  return {
    currency: "INR",
    effectiveDate: dateWindow(source),
    reversal: null,
    kind: { notIn: ["opening", "adjustment", "reversal"] },
    entries: {
      some: {
        ledgerAccountId: accountId,
        direction: source.direction === "debit" ? "credit" : "debit",
        amount: source.amount,
      },
    },
  };
}
export async function linkable(
  tx: Tx,
  owner: string,
  accountId: string,
  source: SourceLine,
  journalId: string,
) {
  return tx.financialJournal.findFirst({
    where: { userId: owner, id: journalId, ...compatible(accountId, source) },
    select: { id: true },
  });
}
export async function ledgerCandidate(
  tx: Tx,
  owner: string,
  accountId: string,
  source: SourceLine,
) {
  const journals = await tx.financialJournal.findMany({
    where: { userId: owner, ...compatible(accountId, source) },
    select: {
      id: true,
      kind: true,
      description: true,
      merchant: true,
      effectiveDate: true,
    },
    orderBy: [{ effectiveDate: "desc" }, { id: "asc" }],
    take: 40,
  });
  const matches = journals
    .flatMap((journal) => {
      const sameDay =
        journal.effectiveDate.toISOString().slice(0, 10) === source.date;
      const merchant = Math.max(
        similarity(source.description, journal.merchant ?? ""),
        similarity(source.description, journal.description ?? ""),
      );
      const movement =
        movementKinds.includes(journal.kind) &&
        /\b(transfer|repayment|loan|emi|card payment|neft|imps|rtgs)\b/i.test(
          source.description,
        );
      if (!sameDay && !movement && merchant < 50) return [];
      const score = Math.min(
        95,
        42 +
          (sameDay ? 12 : 0) +
          Math.floor(merchant / 3) +
          (movement ? 20 : 0),
      );
      return [
        {
          kind: movement
            ? "counterpart_movement"
            : merchant >= 50
              ? "fuzzy_merchant"
              : "same_day_amount",
          journalId: journal.id,
          score,
          reasons: [
            "Same account, direction and amount",
            sameDay ? "Same effective date" : "Nearby effective date",
            ...(merchant >= 50 ? ["Similar merchant or description"] : []),
            ...(movement ? ["Compatible transfer or repayment journal"] : []),
          ],
          conflicts: sameDay ? [] : ["Dates differ"],
          recommendedAction: "inspect",
        },
      ];
    })
    .sort((a, b) => b.score - a.score);
  return matches[0] ?? null;
}
