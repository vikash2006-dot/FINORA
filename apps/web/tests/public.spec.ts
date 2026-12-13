import { expect, test } from "@playwright/test";

test("registration validates accountable inputs without submitting", async ({
  page,
}) => {
  await page.goto("/sign-up");
  await page.getByLabel("Full name").fill("Asha Rao");
  await page.getByLabel("Email address").fill("asha@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("example-password-01");
  await page.getByLabel("Confirm password").fill("example-password-02");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Passwords must match.")).toBeVisible();
});

test("login requires a valid email and a password", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill("bad");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("dashboard redirects unauthenticated visitors", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in\?reason=session$/);
});

test("mobile landing navigation and demo labelling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.getByText("DEMO DATA", { exact: true })).toBeVisible();
  await page.getByLabel("Open menu").click();
  await expect(
    page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("link", { name: "Features" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
