import { Prisma } from "@prisma/client";

export async function reconcileLedger(
  db: Prisma.TransactionClient,
  owner?: string,
) {
  const [result] = await db.$queryRaw<{ journals: bigint; invalid: bigint }[]>`
    SELECT count(*) AS journals, count(*) FILTER (WHERE NOT sealed OR accounts<2 OR net<>0) AS invalid
    FROM (
      SELECT j.id,j.sealed,count(DISTINCT e.ledger_account_id) AS accounts,
        coalesce(sum(CASE e.direction WHEN 'debit' THEN e.amount ELSE -e.amount END),0) AS net
      FROM journal_transactions j LEFT JOIN ledger_entries e ON e.journal_id=j.id
      ${owner ? Prisma.sql`WHERE j.user_id=${owner}::uuid` : Prisma.empty}
      GROUP BY j.id,j.sealed
    ) journals
  `;
  return {
    journals: result.journals.toString(),
    invalid: result.invalid.toString(),
  };
}
