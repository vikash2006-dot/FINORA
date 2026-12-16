import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export async function verifyFinance(
  page: Page,
  request: APIRequestContext,
  base: string,
  access: string,
) {
  const headers = { Authorization: `Bearer ${access}` };
  const date = "2025-06-15";
  const send = (
    path: string,
    data: unknown,
    key = randomUUID(),
    method = "POST",
  ) =>
    request.fetch(base + path, {
      method,
      headers: { ...headers, "Idempotency-Key": key },
      data,
    });
  const get = (path: string) => request.get(base + path, { headers });
  async function created(path: string, data: unknown) {
    const response = await send(path, data);
    expect(response.ok(), `${path} returned ${response.status()}`).toBe(true);
    return (await response.json()).id as string;
  }
  const summary = async () => {
    const response = await get(
      "/dashboard/overview?from=2025-06-01&to=2025-06-30",
    );
    expect(response.ok()).toBe(true);
    return response.json();
  };
  await page.goto("/dashboard/accounts");
  await page.getByText("Add an account", { exact: true }).click();
  await page.getByLabel("Account name").fill("Savings for ledger tests");
  await page.getByLabel("Opening balance (INR)").fill("50000");
  await page.getByLabel("Opening balance date").fill(date);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText("Savings for ledger tests", { exact: true }),
  ).toBeVisible();
  const first = await summary();
  expect(first).toMatchObject({
    assets: "50000.00",
    netWorth: "50000.00",
    income: "0.00",
    expenses: "0.00",
  });
  const bank = first.accounts.find(
    (item: { name: string }) => item.name === "Savings for ledger tests",
  ).id as string;
  const wallet = await created("/accounts", {
    name: "Test wallet",
    kind: "cash",
    openingDate: date,
  });
  const card = await created("/accounts", {
    name: "Test card",
    kind: "credit_card",
    openingDate: date,
    metadata: { creditLimit: "20000" },
  });
  const loan = await created("/accounts", {
    name: "Test loan",
    kind: "personal_loan",
    openingDate: date,
    metadata: { originalPrincipal: "100000" },
  });
  await page.goto("/dashboard/transactions");
  await page.getByText("Add a transaction", { exact: true }).click();
  const transactionForm = page.locator("#add-transaction");
  await transactionForm
    .getByRole("combobox", { name: "Transaction type", exact: true })
    .selectOption("income", { timeout: 10_000 });
  await transactionForm
    .getByRole("combobox", { name: "Account", exact: true })
    .selectOption(bank, { timeout: 10_000 });
  await transactionForm.getByLabel("Amount (INR)").fill("40000");
  await transactionForm.getByLabel("Effective date").fill(date);
  await transactionForm.getByLabel("Merchant or source").fill("Test employer");
  await transactionForm
    .getByRole("button", { name: "Record transaction" })
    .click();
  await expect(page.getByText("Test employer", { exact: true })).toBeVisible();
  expect(await summary()).toMatchObject({
    income: "40000.00",
    netWorth: "90000.00",
  });
  const expense = await created("/transactions", {
    kind: "expense",
    accountId: bank,
    amount: "2000",
    date,
    merchant: "Test groceries",
  });
  await created("/transfers", {
    accountId: bank,
    destinationId: wallet,
    amount: "10000",
    date,
  });
  expect(await summary()).toMatchObject({
    income: "40000.00",
    expenses: "2000.00",
    netWorth: "88000.00",
    cashMovement: "38000.00",
  });
  await created("/transactions", {
    kind: "card_purchase",
    accountId: card,
    amount: "5000",
    date,
  });
  expect(await summary()).toMatchObject({
    expenses: "7000.00",
    liabilities: "5000.00",
    netWorth: "83000.00",
    cashMovement: "38000.00",
  });
  await created(`/liabilities/${card}/repayments`, {
    accountId: bank,
    amount: "5000",
    date,
  });
  await created("/transactions", {
    kind: "loan_disbursement",
    accountId: loan,
    destinationId: bank,
    amount: "100000",
    date,
  });
  await created(`/liabilities/${loan}/repayments`, {
    accountId: bank,
    amount: "5000",
    principal: "4000",
    interest: "1000",
    date,
  });
  expect(
    (
      await send(`/liabilities/${loan}/repayments`, {
        accountId: bank,
        amount: "97000",
        principal: "97000",
        interest: "0",
        date,
      })
    ).status(),
  ).toBe(409);
  await created(`/transactions/${expense}/refunds`, { amount: "1000", date });
  const lifecycle = await summary();
  expect(lifecycle).toMatchObject({
    income: "40000.00",
    expenses: "7000.00",
    assets: "179000.00",
    liabilities: "96000.00",
    netWorth: "83000.00",
    cashMovement: "129000.00",
    savings: "33000.00",
    savingsRate: "82.50",
  });
  expect(lifecycle.accounts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: bank, balance: "169000.00" }),
      expect.objectContaining({ id: wallet, balance: "10000.00" }),
      expect.objectContaining({ id: card, balance: "0.00" }),
      expect.objectContaining({ id: loan, balance: "96000.00" }),
    ]),
  );
  await page.goto("/dashboard/transactions");
  await page.getByLabel("Search transactions").fill("Test groceries");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/search=Test\+groceries/);
  await expect(
    page.getByText("Test groceries", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Test employer", { exact: true })).toHaveCount(0);
  expect((await send(`/transactions/${expense}/void`, {})).status()).toBe(409);
  const refunds = await Promise.all([
    send(`/transactions/${expense}/refunds`, { amount: "800", date }),
    send(`/transactions/${expense}/refunds`, { amount: "800", date }),
  ]);
  expect(refunds.map((response) => response.status()).sort()).toEqual([
    201, 409,
  ]);
  const key = randomUUID();
  const identical = await Promise.all([
    send(
      "/transfers",
      { accountId: bank, destinationId: wallet, amount: "0.1", date },
      key,
    ),
    send(
      "/transfers",
      { accountId: bank, destinationId: wallet, amount: "0.10", date },
      key,
    ),
  ]);
  expect(identical.map((response) => response.status())).toEqual([201, 201]);
  expect(await identical[0].json()).toEqual(await identical[1].json());
  expect(
    (
      await send(
        "/transfers",
        { accountId: bank, destinationId: wallet, amount: "1.00", date },
        key,
      )
    ).status(),
  ).toBe(409);
  expect(
    (
      await send("/transfers", {
        accountId: bank,
        destinationId: bank,
        amount: "1.00",
        date,
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await send("/transactions", {
        kind: "expense",
        accountId: bank,
        amount: "0.001",
        date,
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await send("/transactions", {
        kind: "expense",
        accountId: bank,
        amount: "1.00",
        date,
        userId: randomUUID(),
      })
    ).status(),
  ).toBe(400);
  const original = await created("/transactions", {
    kind: "income",
    accountId: bank,
    amount: "5.25",
    date,
  });
  const replacement = await send(
    `/transactions/${original}`,
    { kind: "income", accountId: bank, amount: "6.25", date },
    randomUUID(),
    "PATCH",
  );
  expect(replacement.status()).toBe(200);
  const corrected = (await replacement.json()).id as string;
  expect(await summary()).toMatchObject({ income: "40006.25" });
  await created(`/transactions/${corrected}/void`, {});
  expect(await summary()).toMatchObject({ income: "40000.00" });
  expect((await send(`/accounts/${bank}/archive`, {})).status()).toBe(201);
  expect(
    (
      await send("/transactions", {
        kind: "income",
        accountId: bank,
        amount: "1",
        date,
      })
    ).status(),
  ).toBe(409);
  expect(
    (await request.delete(`${base}/accounts/${bank}`, { headers })).status(),
  ).toBe(409);
  expect((await send(`/accounts/${bank}/restore`, {})).status()).toBe(201);
  expect(
    (
      await get(
        `/accounts/${bank}/balance-history?from=2025-06-15&to=2025-06-15`,
      )
    ).ok(),
  ).toBe(true);
  await page.goto("/dashboard?from=2025-06-01&to=2025-06-30");
  await expect(page.locator(".worth-value")).toHaveText("₹83,800.00");
  const privacy = page.getByRole("button", { name: "Privacy mode" });
  await privacy.click();
  await expect(privacy).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("₹83,800.00", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Chart values are hidden.").first(),
  ).toBeVisible();
  await expect(page.getByText("View chart data", { exact: true })).toHaveCount(
    0,
  );
  await privacy.click();
  await expect(page.locator(".worth-value")).toHaveText("₹83,800.00");
  const chartData = page.getByText("View chart data", { exact: true }).first();
  await chartData.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("table", {
      name: "Recorded net worth at the end of each day",
    }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  if (process.env.FINORA_VISUAL_CAPTURE === "1") {
    await page.screenshot({
      path: "/tmp/finora-phase3-mobile.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: "/tmp/finora-phase3-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  const category = await created("/categories", {
    name: "Synthetic transport",
    classification: "expense",
  });
  await created("/categorisation-rules", {
    merchantPattern: " Example Rail ",
    categoryId: category,
    priority: 10,
  });
  const suggestion = await send("/categories/suggest", {
    merchant: "EXAMPLE RAIL ticket",
    classification: "expense",
  });
  expect((await suggestion.json()).id).toBe(category);
  const cardExpense = await created("/transactions", {
    kind: "card_purchase",
    accountId: card,
    categoryId: category,
    amount: "100.25",
    date,
  });
  await created(`/liabilities/${card}/repayments`, {
    accountId: bank,
    amount: "110.25",
    date,
  });
  await created(`/transactions/${cardExpense}/refunds`, {
    amount: "5.25",
    date,
  });
  const liability = await get(`/liabilities/${card}`);
  expect(await liability.json()).toMatchObject({
    balance: "-15.25",
    cardActivity: { refundsToCard: "5.25" },
  });
  await page.goto(`/dashboard/accounts/${card}`);
  await expect(
    page.getByRole("heading", { name: "Recorded liability activity" }),
  ).toBeVisible();
  await page.goto("/dashboard/imports");
  await page.getByLabel("Import into").selectOption(bank);
  await page.getByLabel("Statement", { exact: true }).setInputFiles({
    name: "synthetic-ui.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Date,Description,Debit,Credit,Balance\nOpening balance,0.00\n2025-06-16,Import browser fixture,,12.34,12.34\nClosing balance,12.34\n",
    ),
  });
  await page.getByRole("button", { name: "Upload for review" }).click();
  await expect(
    page.getByRole("heading", { name: "Import details" }),
  ).toBeVisible();
  await expect(
    page.getByText("Ready for review", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Privacy mode" }).click();
  await expect(page.getByText("synthetic-ui.csv", { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Privacy mode" }).click();
  await page
    .getByRole("button", { name: "Approve straightforward rows on this page" })
    .click();
  await expect(
    page.getByText(/Import browser fixture.*approved/),
  ).toBeVisible();
  await page.getByLabel("I authorize posting the approved rows.").check();
  await page.getByRole("button", { name: "Post to ledger" }).click();
  await expect(page.getByText(/Import browser fixture.*Posted/)).toBeVisible();
  await page.getByText(/Import browser fixture.*Posted/).click();
  await expect(
    page.getByRole("link", { name: "View ledger transaction" }),
  ).toHaveCount(1);
  await page.goto("/dashboard/imports");
  await page.getByLabel("Import into").selectOption(bank);
  await page
    .getByLabel("Statement", { exact: true })
    .setInputFiles("../../services/ai/tests/fixtures/reference.pdf");
  await page.getByRole("button", { name: "Upload for review" }).click();
  await expect(
    page.getByRole("heading", { name: "Import details" }),
  ).toBeVisible();
  await expect(
    page.getByText(/pdf-generic-v1.*7 extracted rows/),
  ).toBeVisible();
  if (process.env.FINORA_IMPORT_VISUAL === "1") {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "/tmp/finora-import-mobile.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: "/tmp/finora-import-review.png",
      fullPage: true,
    });
    if (viewport) await page.setViewportSize(viewport);
  }
  return bank;
}
