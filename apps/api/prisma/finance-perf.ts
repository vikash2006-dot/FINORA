import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { FinanceAnalytics } from "../src/finance/analytics";
import { FinanceService } from "../src/finance/service";
import { reconcileLedger } from "./reconcile-query";
import { loadEnv } from "../src/config/env";

const rollback = new Error("synthetic transaction rollback");

async function run() {
  const env = loadEnv();
  if (
    env.NODE_ENV !== "development" ||
    !["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw new Error(
      "Performance verification requires local development PostgreSQL.",
    );
  const db = new PrismaClient();
  const finance = new FinanceService();
  const analytics = new FinanceAnalytics(finance);
  try {
    await db.$transaction(
      async (tx) => {
        const user = await tx.user.create({
          data: {
            authProviderId: randomUUID(),
            email: `finance-perf-${randomUUID()}@example.test`,
            profile: { create: { fullName: "Synthetic Performance" } },
          },
        });
        const today = await finance.today(tx, user.id);
        const cash = await finance.createAccount(tx, user.id, {
          name: "Synthetic cash",
          kind: "cash",
          currency: "INR",
          opening: "0",
          openingDate: today,
        });
        const category = await finance.addCategory(tx, user.id, {
          name: "Synthetic pay",
          classification: "income",
        });
        const owned = await finance.category(tx, user.id, category.id);
        await tx.$executeRaw`
        INSERT INTO journal_transactions (id,user_id,kind,effective_date,merchant,category_id)
        SELECT gen_random_uuid(), ${user.id}::uuid,'income',${today}::date, 'Synthetic source',${category.id}::uuid FROM generate_series(1,10000)
      `;
        await tx.$executeRaw`
        INSERT INTO ledger_entries (id,user_id,journal_id,ledger_account_id,direction,amount)
        SELECT gen_random_uuid(), j.user_id,j.id,line.account_id,line.direction::"LedgerDirection",1.25
        FROM journal_transactions j CROSS JOIN (VALUES (${cash.id}::uuid,'debit'),(${owned.ledgerAccountId}::uuid,'credit')) line(account_id,direction)
        WHERE j.user_id=${user.id}::uuid
      `;
        await tx.$executeRaw`UPDATE journal_transactions SET sealed=true WHERE user_id=${user.id}::uuid`;
        await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
        const timings: Record<string, number[]> = {
          overview: [],
          list: [],
          history: [],
          accounts: [],
          reconciliation: [],
        };
        for (let iteration = 0; iteration < 5; iteration++) {
          let start = performance.now();
          const result = await analytics.overview(tx, user.id, {
            period: "current",
          });
          timings.overview.push(performance.now() - start);
          if (result.netWorth !== "12500.00" || result.income !== "12500.00")
            throw new Error("Synthetic accounting check failed.");
          start = performance.now();
          const transactions = await finance.transactions(tx, user.id, {
            page: 1,
            limit: 25,
            sort: "desc",
          });
          timings.list.push(performance.now() - start);
          if (transactions.total !== 10000 || transactions.items.length !== 25)
            throw new Error("Synthetic pagination check failed.");
          start = performance.now();
          const history = await analytics.history(tx, user.id, cash.id, {
            period: "current",
          });
          timings.history.push(performance.now() - start);
          if (history.points.at(-1)?.balance !== "12500.00")
            throw new Error("Synthetic history check failed.");
          start = performance.now();
          const accounts = await finance.accountViews(tx, user.id, today);
          timings.accounts.push(performance.now() - start);
          if (accounts[0]?.balance !== "12500.00")
            throw new Error("Synthetic account summary check failed.");
          start = performance.now();
          const reconciliation = await reconcileLedger(tx, user.id);
          timings.reconciliation.push(performance.now() - start);
          if (
            reconciliation.journals !== "10000" ||
            reconciliation.invalid !== "0"
          )
            throw new Error("Synthetic ledger failed reconciliation.");
        }
        await tx.$executeRaw`SAVEPOINT test_invalid_posting`;
        let rejected = false;
        try {
          await tx.$executeRaw`INSERT INTO journal_transactions (id,user_id,kind,effective_date) VALUES (gen_random_uuid(),${user.id}::uuid,'income',${today}::date)`;
        } catch {
          rejected = true;
        }
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT test_invalid_posting`;
        if (!rejected)
          throw new Error("Database accepted an incomplete journal.");
        await tx.$executeRaw`SAVEPOINT test_immutable_posting`;
        rejected = false;
        try {
          await tx.$executeRaw`UPDATE ledger_entries SET amount=2 WHERE user_id=${user.id}::uuid`;
        } catch {
          rejected = true;
        }
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT test_immutable_posting`;
        if (!rejected)
          throw new Error("Database allowed a change to a sealed entry.");
        console.log(
          JSON.stringify(
            Object.fromEntries(
              Object.entries(timings).map(([key, values]) => {
                values.sort((a, b) => a - b);
                return [
                  key,
                  {
                    medianMs: Math.round(values[2]),
                    maxMs: Math.round(values[4]),
                  },
                ];
              }),
            ),
          ),
        );
        console.log(
          "Verified 10,000 journals, 20,000 ledger entries, rejected an incomplete journal, and rejected a posted entry update.",
        );
        throw rollback;
      },
      { timeout: 120_000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await db.$disconnect();
  }
}

void run().catch((error) => {
  console.error(
    error instanceof Error
      ? error.name +
          ": " +
          (error === rollback
            ? "Rollback failed"
            : error.message.split("\n").at(-1))
      : "Performance verification failed",
  );
  process.exitCode = 1;
});
