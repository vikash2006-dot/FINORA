import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";

const api = process.env.FINORA_TEST_API_URL ?? "http://localhost:4000/api/v1";
const auth = process.env.FINORA_TEST_AUTH_URL ?? "http://localhost:54321";
const key = process.env.FINORA_TEST_AUTH_KEY;
test.skip(
  !process.env.FINORA_TEST_WEB_URL || !key,
  "Requires the local FINORA stack.",
);

test("statement review links a fuzzy duplicate and keeps one ledger expense", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  for (const endpoint of [api, auth, process.env.FINORA_TEST_WEB_URL!])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(endpoint).hostname);
  const email = `finora-seed-import-${randomUUID()}@example.com`;
  const password = randomUUID() + "V9!";
  await promisify(execFile)("pnpm", ["db:seed"], {
    cwd: resolve(__dirname, "../../.."),
    env: {
      ...process.env,
      FINORA_SEED_EMAIL: email,
      FINORA_SEED_PASSWORD: password,
    },
    timeout: 20_000,
  });
  const session = await request.post(
    auth + "/auth/v1/token?grant_type=password",
    {
      headers: { apikey: key! },
      data: { email, password },
    },
  );
  expect(session.ok()).toBeTruthy();
  const headers = {
    Authorization: "Bearer " + (await session.json()).access_token,
  };
  async function create(path: string, data: unknown) {
    const result = await request.post(api + path, {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data,
    });
    expect(result.status()).toBe(201);
    return result.json();
  }
  try {
    const bank = await create("/accounts", {
      name: "Statement test bank",
      kind: "savings",
      opening: "10000.00",
      openingDate: "2025-08-01",
    });
    await create("/transactions", {
      accountId: bank.id,
      kind: "expense",
      date: "2025-08-10",
      amount: "500.00",
      merchant: "Swiggy",
    });
    await page.goto("/sign-in");
    await page.getByLabel("Email address", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/dashboard");
    await page.goto("/dashboard/imports");
    await page.getByLabel("Import into").selectOption(bank.id);
    await page.getByLabel("Statement", { exact: true }).setInputFiles({
      name: "synthetic-link.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Date,Description,Debit,Credit,Balance\nOpening balance,10000.00\n2025-08-11,UPI/SWIGGY/ORDER PAYMENT,500,,9500\nClosing balance,9500\n",
      ),
    });
    await page.getByRole("button", { name: "Upload for review" }).click();
    await expect(
      page.getByRole("heading", { name: "Import details" }),
    ).toBeVisible();
    await page
      .locator("summary")
      .filter({ hasText: "UPI/SWIGGY/ORDER PAYMENT" })
      .click();
    await expect(
      page.getByText(/Similar merchant or description/),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Link to existing transaction" })
      .click();
    await expect(
      page.getByText(/UPI\/SWIGGY\/ORDER PAYMENT.*linked/),
    ).toBeVisible();
    await expect(page.getByText("Net worth change")).toBeVisible();
    await page.getByLabel("I authorize posting the approved rows.").check();
    await page.getByRole("button", { name: "Post to ledger" }).click();
    await expect(
      page.getByRole("heading", { name: "Reverse this import" }),
    ).toBeVisible();
    const result = await request.get(api + "/accounts/" + bank.id, { headers });
    expect((await result.json()).balance).toBe("9500.00");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.getByText(/UPI\/SWIGGY/)).toHaveCount(0);
  } finally {
    await create("/privacy/account-deletion", { confirmation: "DELETE" });
  }
});
