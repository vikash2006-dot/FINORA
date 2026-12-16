import { verifyFinance } from "./financial-scenarios";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const password = "isolated-finora-test-password-01";
const mailBase = process.env.FINORA_TEST_MAIL_URL ?? "http://localhost:54324";
const authBase = process.env.FINORA_TEST_AUTH_URL ?? "http://localhost:54321";
const apiBase =
  process.env.FINORA_TEST_API_URL ?? "http://localhost:4000/api/v1";
const testKey = process.env.FINORA_TEST_AUTH_KEY;
test.skip(
  !process.env.FINORA_TEST_WEB_URL || !testKey,
  "Requires the isolated local Supabase, API, and app services.",
);
test.describe.configure({ mode: "serial" });

async function emailLink(
  request: APIRequestContext,
  email: string,
  subject: string,
) {
  let link = "";
  await expect
    .poll(
      async () => {
        const messages = await request.get(`${mailBase}/api/v1/messages`);
        if (!messages.ok()) return "";
        const { messages: items } = (await messages.json()) as {
          messages: {
            ID: string;
            Subject: string;
            To: { Address: string }[];
          }[];
        };
        const message = items.find(
          (item) =>
            item.Subject === subject &&
            item.To.some((recipient) => recipient.Address === email),
        );
        if (!message) return "";
        const content = await request.get(
          `${mailBase}/api/v1/message/${message.ID}`,
        );
        const { HTML } = (await content.json()) as { HTML: string };
        link =
          HTML.match(/href="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&") ?? "";
        return link;
      },
      { timeout: 15_000 },
    )
    .not.toBe("");
  return link;
}

async function token(
  request: APIRequestContext,
  email: string,
  secret = password,
) {
  const response = await request.post(
    `${authBase}/auth/v1/token?grant_type=password`,
    {
      headers: { apikey: testKey! },
      data: { email, password: secret },
    },
  );
  expect(response.ok()).toBeTruthy();
  return (await response.json()).access_token as string;
}

test("verified account can resume onboarding, manage preferences, export, and delete", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const email = `finora-${randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Full name").fill("Asha Rao");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  const blocked = await request.post(
    `${authBase}/auth/v1/token?grant_type=password`,
    {
      headers: { apikey: testKey! },
      data: { email, password },
    },
  );
  expect(blocked.ok()).toBe(false);
  await page.goto(await emailLink(request, email, "Verify your FINORA email"));
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Make it yours" }),
  ).toBeVisible();
  await page.getByLabel("Age range (18+)").selectOption("18–24");
  await page.getByLabel("Occupation").selectOption("Student");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Your financial overview" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your financial overview" }),
  ).toBeVisible();
  await page.getByLabel("Estimated monthly income (INR)").fill("10000.25");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Build an emergency fund").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Experience level").selectOption("Beginner");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("checkbox").first()).not.toBeChecked();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Open dashboard" }).click();
  await expect(
    page.getByRole("heading", { name: "Hello, Asha" }),
  ).toBeVisible();
  await expect(page.getByText("₹10,000.25")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Mobile dashboard navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  await page.getByLabel("Display name").fill("Asha Test");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status")).toContainText("Profile saved.");
  await page
    .getByRole("combobox", { name: "Colour theme", exact: true })
    .selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByLabel(/Product analytics/).check();
  await expect(page.getByRole("status")).toContainText(
    "Privacy preference saved.",
  );
  await page.getByLabel(/Product analytics/).uncheck();
  await expect(page.getByRole("status")).toContainText(
    "Privacy preference saved.",
  );

  const access = await token(request, email);
  const headers = { Authorization: `Bearer ${access}` };
  const financialAccountId = await verifyFinance(
    page,
    request,
    apiBase,
    access,
  );
  await page.goto("/dashboard/settings");
  const exported = await request.get(`${apiBase}/privacy/export`, { headers });
  expect(exported.ok()).toBe(true);
  const record = await exported.json();
  expect(record.finance.journals.length).toBeGreaterThan(10);
  expect(record.profile.fullName).toBe("Asha Test");
  expect(record.financial.estimatedMonthlyIncome).toBe("10000.25");
  expect(record.financial.estimatedMonthlyExpenses).toBeNull();
  expect(
    record.consentHistory.map((entry: { granted: boolean }) => entry.granted),
  ).toEqual([true, false]);
  const secondEmail = `finora-isolation-${randomUUID()}@example.com`;
  const registration = await request.post(`${authBase}/auth/v1/signup`, {
    headers: { apikey: testKey! },
    data: { email: secondEmail, password, data: { full_name: "Second Test" } },
  });
  expect(registration.ok()).toBe(true);
  const isolatedBrowser = await page.context().browser()!.newContext();
  const isolatedPage = await isolatedBrowser.newPage();
  try {
    await isolatedPage.goto(
      await emailLink(request, secondEmail, "Verify your FINORA email"),
    );
    await expect(isolatedPage).toHaveURL(/\/onboarding$/);
    const otherToken = await token(request, secondEmail);
    const otherHeaders = { Authorization: `Bearer ${otherToken}` };
    expect(
      (
        await request.get(`${apiBase}/accounts/${financialAccountId}`, {
          headers: otherHeaders,
        })
      ).status(),
    ).toBe(404);
    const crossUserWrite = await request.post(`${apiBase}/transactions`, {
      headers: { ...otherHeaders, "Idempotency-Key": randomUUID() },
      data: {
        kind: "expense",
        accountId: financialAccountId,
        amount: "1.00",
        date: "2025-06-15",
      },
    });
    expect(crossUserWrite.status()).toBe(404);
    const otherExport = await request.get(`${apiBase}/privacy/export`, {
      headers: otherHeaders,
    });
    expect(otherExport.ok()).toBe(true);
    const otherData = await otherExport.json();
    expect(otherData.profile.fullName).toBe("Second Test");
    expect(otherData.financial).toBeNull();
    expect(otherData.finance.journals).toEqual([]);
    expect(otherData.consentHistory).toEqual([]);
    const cleanup = await request.post(`${apiBase}/privacy/account-deletion`, {
      headers: otherHeaders,
      data: { confirmation: "DELETE" },
    });
    expect(cleanup.ok()).toBe(true);
  } finally {
    await isolatedBrowser.close();
  }

  const massAssignment = await request.patch(`${apiBase}/profile`, {
    headers,
    data: { userId: randomUUID(), fullName: "Unsafe" },
  });
  expect(massAssignment.status()).toBe(400);
  const unconfirmedDeletion = await request.post(
    `${apiBase}/privacy/account-deletion`,
    { headers, data: { confirmation: "no" } },
  );
  expect(unconfirmedDeletion.status()).toBe(400);

  await page.getByLabel("Profile menu").click();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in/);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page).toHaveURL(/\/verify-email\?flow=recovery$/);
  await page.goto(
    await emailLink(request, email, "Reset your FINORA password"),
  );
  await expect(page).toHaveURL(/\/reset-password$/);
  const newPassword = "isolated-finora-test-password-02";
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page).toHaveURL(/\/sign-in\?reason=reset$/);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/dashboard/settings");
  await page.getByText("Delete account", { exact: true }).click();
  await page.getByLabel("Current password").fill(newPassword);
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page
    .getByRole("button", { name: "Permanently delete account" })
    .click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect((await request.get(`${apiBase}/profile`, { headers })).status()).toBe(
    401,
  );
});
