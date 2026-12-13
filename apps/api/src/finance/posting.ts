import { BadRequestException } from "@nestjs/common";
import type { LedgerClass } from "@prisma/client";
import { line, verifyLines, type Line } from "./domain";

type Account = { id: string; classification: LedgerClass; kind: string };
export type Event = {
  kind: string;
  amount: bigint;
  source: Account;
  destination?: Account;
  category?: Account;
  principal?: bigint;
  interest?: bigint;
  fees?: bigint;
  interestAccount?: Account;
  feesAccount?: Account;
};

export function postingLines(event: Event): Line[] {
  const {
    kind,
    amount,
    source,
    destination,
    category,
    principal,
    interest,
    fees,
    interestAccount,
    feesAccount,
  } = event;
  const asset = source.classification === "asset";
  const card = source.kind === "credit_card";
  const leaf = (account: Account | undefined, expected: LedgerClass) => {
    if (account?.classification !== expected) throw new BadRequestException();
    return account.id;
  };
  let lines: Line[];
  switch (kind) {
    case "income":
      if (!asset) throw new BadRequestException();
      lines = [
        line(source.id, "debit", amount),
        line(leaf(category, "income"), "credit", amount),
      ];
      break;
    case "expense":
    case "card_purchase":
      if (kind === "expense" ? !asset : !card) throw new BadRequestException();
      lines = [
        line(leaf(category, "expense"), "debit", amount),
        line(source.id, "credit", amount),
      ];
      break;
    case "transfer":
      if (!asset) throw new BadRequestException();
      lines = [
        line(leaf(destination, "asset"), "debit", amount),
        line(source.id, "credit", amount),
      ];
      break;
    case "card_repayment":
      if (!asset || destination?.kind !== "credit_card")
        throw new BadRequestException();
      lines = [
        line(destination.id, "debit", amount),
        line(source.id, "credit", amount),
      ];
      break;
    case "loan_disbursement":
      if (source.classification !== "liability" || card)
        throw new BadRequestException();
      lines = [
        line(leaf(destination, "asset"), "debit", amount),
        line(source.id, "credit", amount),
      ];
      break;
    case "loan_repayment":
      if (
        !asset ||
        destination?.classification !== "liability" ||
        destination.kind === "credit_card" ||
        principal === undefined ||
        interest === undefined ||
        fees === undefined ||
        principal + interest + fees !== amount
      )
        throw new BadRequestException();
      lines = [line(source.id, "credit", amount)];
      if (principal > 0n) lines.push(line(destination.id, "debit", principal));
      if (interest > 0n)
        lines.push(line(leaf(interestAccount, "expense"), "debit", interest));
      if (fees > 0n)
        lines.push(line(leaf(feesAccount, "expense"), "debit", fees));
      break;
    default:
      throw new BadRequestException();
  }
  if (destination?.id === source.id || amount <= 0n)
    throw new BadRequestException();
  verifyLines(lines);
  return lines;
}
