import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env";
import { reconcileLedger } from "./reconcile-query";

async function run() {
  const env = loadEnv();
  if (
    env.NODE_ENV !== "development" ||
    !["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw new Error("Reconciliation requires a loopback development database.");
  const db = new PrismaClient();
  try {
    const start = performance.now();
    const result = await reconcileLedger(db);
    console.log(
      JSON.stringify({
        ...result,
        milliseconds: Math.round(performance.now() - start),
      }),
    );
    if (result.invalid !== "0") process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

void run().catch(() => {
  console.error("Could not complete local ledger reconciliation.");
  process.exitCode = 1;
});
