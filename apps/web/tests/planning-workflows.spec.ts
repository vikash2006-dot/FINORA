// Phase 6 budget, goal and planning browser workflows A–O. Each workflow uses
// its own disposable synthetic user (removed afterwards) on the synthetic stack
// (web 3010, API 4503). Run through `bash scripts/verify-planning-browser.sh`.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { companionConsents, syntheticUser } from "../../../scripts/lib/companion-fixtures.mjs";

const enabled = process.env.FINORA_VERIFY_PLANNING_WORKFLOWS === "1";
const shots = resolve(__dirname, "../../../docs/screenshots/phase-6");
mkdirSync(shots, { recursive: true });
type User = Awaited<ReturnType<typeof syntheticUser>>;

test.describe.configure({ mode: "parallel" });
test.skip(!enabled, "Requires the synthetic planning stack.");
test.setTimeout(150_000);

async function snap(page: Page, name: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png` });
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const month = today.slice(0, 7);
const previous = (() => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
})();

async function withUser(label: string, run: (user: User) => Promise<void>) {
  const user = await syntheticUser(label);
  try {
    await run(user);
  } finally {
    await user.remove();
  }
}
async function signIn(page: Page, user: User, path: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(dashboard|onboarding)/);
  await page.goto(path);
}
async function send(user: User, method: string, path: string, body?: unknown) {
  const response = await fetch(user.api + path, {
    method,
    headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json().catch(() => undefined) };
}
/** Reference A spending in the current month plus a bank account. */
async function referenceA(user: User) {
  const categories = await user.get("/categories");
  const id = (name: string) => categories.find((item: { name: string; classification: string }) => item.name === name && item.classification === "expense").id;
  const bank = (await user.post("/accounts", { name: "Planner Bank", kind: "savings", opening: "50000", openingDate: previous + "-01" })).id;
  const names = ["Groceries", "Transport", "Shopping", "Entertainment", "Other expenses"];
  const spent = ["4200", "1800", "4500", "1200", "2800"];
  for (const [index, name] of names.entries())
    await user.post("/transactions", { kind: "expense", accountId: bank, categoryId: id(name), amount: spent[index], date: today });
  const limits = ["5000", "3000", "4000", "2000", "6000"];
  const plan = (
    await send(user, "POST", "/budgets", {
      name: "Monthly plan",
      month,
      overall: "20000",
      categories: names.map((name, index) => ({ categoryId: id(name), limit: limits[index] })),
    })
  ).json;
  return { bank, plan, id };
}
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

test("A · create a budget from a template with explicit review and confirmation", async ({ page }) => {
  await withUser("p6-a", async (user) => {
    await signIn(page, user, "/dashboard/budgets");
    await expect(page.getByRole("heading", { name: "Create your first budget" })).toBeVisible();
    await snap(page, "01-budgets-empty");
    await page.getByRole("button", { name: "Create budget" }).first().click();
    await page.getByLabel("Overall monthly limit (₹)").fill("25000");
    await page.getByLabel("Young professional").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText(/Category limits ₹25,000.00 of ₹25,000.00 · ₹0.00 unallocated/)).toBeVisible();
    await snap(page, "02-budget-wizard-limits");
    await page.getByRole("button", { name: "Review" }).click();
    const create = page.getByRole("button", { name: "Create budget" });
    await expect(create).toBeDisabled();
    await page.getByLabel(/I confirm these limits/).check();
    await snap(page, "03-budget-wizard-review");
    await create.click();
    await expect(page.getByText("Budget created.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Monthly budget" })).toBeVisible();
    expect((await user.get("/budgets")).length).toBe(1);
  });
});

test("B · budget overview shows Reference A figures and category status", async ({ page }) => {
  await withUser("p6-b", async (user) => {
    await referenceA(user);
    await signIn(page, user, "/dashboard/budgets");
    const hero = page.locator(".plan-hero");
    await expect(hero.getByText("₹14,500.00", { exact: true })).toBeVisible();
    await expect(hero.locator("dd").filter({ hasText: /^₹20,000.00$/ }).first()).toBeVisible();
    await expect(hero.getByText("₹5,500.00", { exact: true })).toBeVisible();
    await expect(hero.getByText("72.50%", { exact: true })).toBeVisible();
    const shopping = page.locator(".plan-category", { hasText: "Shopping" });
    await expect(shopping.getByText("Over limit", { exact: true })).toBeVisible();
    await expect(shopping.getByText(/Over by ₹500.00/)).toBeVisible();
    await expect(page.locator(".plan-category", { hasText: "Groceries" }).getByText(/₹800.00 left · 84.00% used/)).toBeVisible();
    await expect(page.getByText(/Daily planning allowance:/)).toBeVisible();
    await expect(page.getByText(/not available cash/)).toBeVisible();
    await snap(page, "04-budget-overview");
    await page.locator(".plan-categories").screenshot({ path: `${shots}/05-budget-categories.png` });
  });
});

test("C · editing limits keeps the previous month's configuration", async ({ page }) => {
  await withUser("p6-c", async (user) => {
    const categories = await user.get("/categories");
    const food = categories.find((item: { name: string }) => item.name === "Groceries").id;
    const plan = (await send(user, "POST", "/budgets", { name: "History", month: previous, overall: "10000", categories: [{ categoryId: food, limit: "4000" }] })).json;
    await signIn(page, user, "/dashboard/budgets");
    await page.getByRole("button", { name: "Edit limits" }).first().click();
    await page.getByLabel("Overall monthly limit (₹)").fill("12000");
    await page.getByRole("button", { name: "Review" }).click();
    await page.getByLabel(/I confirm these limits/).check();
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText(/earlier months keep their limits/)).toBeVisible();
    const old = await user.get(`/budgets/${plan.id}/period?month=${previous}`);
    expect(old.overall.limit).toBe("10000.00");
    const current = await user.get(`/budgets/${plan.id}/period?month=${month}`);
    expect(current.overall.limit).toBe("12000.00");
    const table = page.locator(".plan-table").first();
    await expect(table.getByText("₹10,000.00").first()).toBeVisible();
    await expect(table.getByText("₹12,000.00").first()).toBeVisible();
  });
});

test("D · adjustment simulation, explicit apply, and stale proposal rejection", async ({ page }) => {
  await withUser("p6-d", async (user) => {
    const { plan, id } = await referenceA(user);
    await signIn(page, user, "/dashboard/budgets");
    const sim = page.locator("section", { has: page.getByRole("heading", { name: "Try an adjustment" }) });
    await sim.getByLabel(/^Shopping/).fill("5000");
    await sim.getByRole("button", { name: "Simulate" }).click();
    await expect(sim.getByText("Simulated limits", { exact: false })).toBeVisible();
    await expect(sim.getByText(/over the overall limit|exceed the overall limit/)).toBeVisible();
    expect((await user.get(`/budgets/${plan.id}`)).revision).toBe(plan.revision);
    await snap(page, "06-budget-simulation");
    // Another change lands first: the reviewed proposal is now stale.
    await send(user, "PATCH", `/budgets/${plan.id}`, { expectedRevision: plan.revision, name: "Changed elsewhere" });
    await sim.getByLabel(/I reviewed these limits/).check();
    await sim.getByRole("button", { name: "Apply limits" }).click();
    await expect(sim.getByText(/changed after the simulation/)).toBeVisible();
    const after = await user.get(`/budgets/${plan.id}`);
    expect(after.revisions.at(-1).categories.find((item: { categoryId: string }) => item.categoryId === id("Shopping")).limit).toBe("4000.00");
    await page.reload();
    await sim.getByLabel(/^Shopping/).fill("4500");
    await sim.getByRole("button", { name: "Simulate" }).click();
    await sim.getByLabel(/I reviewed these limits/).check();
    await sim.getByRole("button", { name: "Apply limits" }).click();
    await expect(page.getByText(/New limits apply from/)).toBeVisible();
    const applied = await user.get(`/budgets/${plan.id}`);
    expect(applied.revisions.at(-1).categories.find((item: { categoryId: string }) => item.categoryId === id("Shopping")).limit).toBe("4500.00");
  });
});

test("E · alerts appear once, can be marked read and dismissed", async ({ page }) => {
  await withUser("p6-e", async (user) => {
    await referenceA(user);
    await signIn(page, user, "/dashboard/budgets");
    await page.reload();
    const alerts = page.locator(".plan-alerts li");
    await expect(alerts.filter({ hasText: "Shopping spending is above its limit." })).toHaveCount(1);
    await expect(alerts.filter({ hasText: "Overall budget reached 50% of its limit." })).toHaveCount(1);
    const count = await alerts.count();
    await page.reload();
    await expect(alerts).toHaveCount(count);
    await page.locator(".plan-alerts").screenshot({ path: `${shots}/07-budget-alerts.png` });
    const shopping = alerts.filter({ hasText: "Shopping spending is above its limit." });
    await shopping.getByRole("button", { name: "Mark read" }).click();
    await expect(shopping).toHaveAttribute("data-read", "true");
    await shopping.getByRole("button", { name: "Dismiss" }).click();
    await expect(alerts).toHaveCount(count - 1);
    await expect(shopping).toHaveCount(0);
  });
});

test("F · pause, resume and archive a budget", async ({ page }) => {
  await withUser("p6-f", async (user) => {
    await referenceA(user);
    await signIn(page, user, "/dashboard/budgets");
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(page.getByText("Budget paused.")).toBeVisible();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(page.getByText("Budget resumed.")).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(page.getByText("Budget archived.")).toBeVisible();
    expect((await user.get("/budgets"))[0].status).toBe("archived");
  });
});

test("G · create a goal, reserve funds after review, see milestone", async ({ page }) => {
  await withUser("p6-g", async (user) => {
    await user.post("/accounts", { name: "Goal Bank", kind: "savings", opening: "50000", openingDate: previous + "-01" });
    await signIn(page, user, "/dashboard/goals");
    await page.getByLabel("Goal type").selectOption("electronics");
    await page.getByLabel("Name", { exact: true }).fill("Laptop");
    await page.getByLabel("Target amount (₹)").fill("80000");
    await page.getByLabel("Planned monthly contribution (₹, optional)").fill("5000");
    await page.getByRole("button", { name: "Create goal" }).last().click();
    await expect(page.getByText("Goal created.")).toBeVisible();
    await page.getByLabel("Amount (₹)", { exact: true }).fill("20000");
    await page.getByRole("button", { name: "Review" }).click();
    await expect(page.getByText(/Reserve ₹20,000.00 from Goal Bank for Laptop\?/)).toBeVisible();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText(/Milestone reached: 25%/)).toBeVisible();
    const detail = page.locator(".plan-detail");
    await expect(detail.getByText("25.00%", { exact: true })).toBeVisible();
    await expect(detail.getByText("₹60,000.00", { exact: true })).toBeVisible();
    await expect(page.locator(".plan-milestones li[data-reached='true']")).toHaveCount(1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await snap(page, "08-goals-workspace");
    await detail.screenshot({ path: `${shots}/09-goal-detail.png` });
    const accounts = await user.get("/accounts");
    expect(accounts[0].balance).toBe("50000.00");
  });
});

test("H · over-allocation is blocked and a release returns funds", async ({ page }) => {
  await withUser("p6-h", async (user) => {
    const bank = (await user.post("/accounts", { name: "Small Bank", kind: "savings", opening: "10000", openingDate: previous + "-01" })).id;
    const goal = (await send(user, "POST", "/goals", { name: "Trip", category: "travel", target: "50000" })).json;
    await send(user, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "7000" });
    await signIn(page, user, "/dashboard/goals");
    await page.getByLabel("Amount (₹)", { exact: true }).fill("7000");
    await expect(page.getByRole("button", { name: "Review" })).toBeDisabled();
    await expect(page.getByText(/Up to ₹3,000.00 is unallocated/)).toBeVisible();
    await page.getByRole("tab", { name: "Release" }).click();
    await page.getByLabel("Amount (₹)", { exact: true }).fill("2000");
    await page.getByRole("button", { name: "Review" }).click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Released ₹2,000.00 from Trip.")).toBeVisible();
    const list = await user.get("/goals");
    expect(list.funding.totals.unallocated).toBe("5000.00");
  });
});

test("I · a shortfall after spending is shown without automatic release", async ({ page }) => {
  await withUser("p6-i", async (user) => {
    const bank = (await user.post("/accounts", { name: "Shortfall Bank", kind: "savings", opening: "50000", openingDate: previous + "-01" })).id;
    const a = (await send(user, "POST", "/goals", { name: "Laptop", category: "electronics", target: "80000" })).json;
    const b = (await send(user, "POST", "/goals", { name: "Bike", category: "vehicle", target: "90000" })).json;
    await send(user, "POST", `/goals/${a.id}/allocations`, { accountId: bank, amount: "20000" });
    await send(user, "POST", `/goals/${b.id}/allocations`, { accountId: bank, amount: "15000" });
    const groceries = (await user.get("/categories")).find((item: { name: string }) => item.name === "Groceries").id;
    await user.post("/transactions", { kind: "expense", accountId: bank, categoryId: groceries, amount: "20000", date: today });
    await signIn(page, user, "/dashboard/goals");
    await expect(page.getByText(/FINORA does not release reservations automatically/)).toBeVisible();
    const funding = page.locator("section", { has: page.getByRole("heading", { name: "Goal funding" }) });
    await expect(funding.getByText("₹5,000.00", { exact: true })).toBeVisible();
    await expect(page.locator(".plan-goal").getByText("Funding shortfall").first()).toBeVisible();
    await funding.screenshot({ path: `${shots}/10-goal-shortfall.png` });
    expect((await user.get("/goals")).goals.find((goal: { id: string }) => goal.id === a.id).allocated).toBe("20000.00");
  });
});

test("J · emergency fund coverage and planner with insufficient history", async ({ page }) => {
  await withUser("p6-j", async (user) => {
    const bank = (await user.post("/accounts", { name: "Reserve Bank", kind: "savings", opening: "40000", openingDate: previous + "-01" })).id;
    const fund = (await send(user, "POST", "/goals", { name: "Emergency fund", category: "emergency", monthlyContribution: "5000", emergency: { essentialMonthly: "15000", coverageMonths: 6, source: "entered" } })).json;
    await send(user, "POST", `/goals/${fund.id}/allocations`, { accountId: bank, amount: "30000" });
    await signIn(page, user, "/dashboard/goals");
    const detail = page.locator(".plan-detail");
    await expect(detail.getByText(/Covers 2.00 of 6 months of essential expenses/)).toBeVisible();
    await expect(detail.getByText("33.33%", { exact: true })).toBeVisible();
    await expect(detail.getByText(/12 contributions/)).toBeVisible();
    const planner = page.locator("section", { has: page.getByRole("heading", { name: "Emergency fund planner" }) });
    await planner.getByLabel("Rent").check();
    await planner.getByRole("button", { name: "Estimate" }).click();
    await expect(planner.getByText(/At least three complete months/)).toBeVisible();
    await snap(page, "11-emergency-fund");
  });
});

test("K · what-if simulators change nothing", async ({ page }) => {
  await withUser("p6-k", async (user) => {
    await user.post("/accounts", { name: "Sim Bank", kind: "savings", opening: "10000", openingDate: previous + "-01" });
    for (const [name, monthly] of [["Emergency", "4000"], ["Laptop", "3000"], ["Education", "5000"]])
      await send(user, "POST", "/goals", { name, category: name === "Emergency" ? "savings" : "custom", target: "50000", monthlyContribution: monthly });
    const before = JSON.stringify(await user.get("/goals"));
    await signIn(page, user, "/dashboard/goals");
    const sims = page.locator(".plan-sims");
    const projection = sims.locator("form", { hasText: "Savings projection" });
    await projection.getByLabel("Starting amount (₹)").fill("10000");
    await projection.getByLabel("Monthly saving (₹)").fill("5000");
    await projection.getByLabel("Target (₹, optional)").fill("80000");
    await projection.getByRole("button", { name: "Project" }).click();
    await expect(projection.getByText(/₹70,000.00/)).toBeVisible();
    await expect(projection.getByText(/Target reached after 14 months/)).toBeVisible();
    const split = sims.locator("form", { hasText: "Split monthly savings" });
    await split.getByLabel("Monthly amount you can save (₹)").fill("10000");
    await split.getByRole("button", { name: "Check" }).click();
    await expect(split.getByText(/exceed your stated capacity by ₹2000.00/)).toBeVisible();
    await snap(page, "12-simulators");
    expect(JSON.stringify(await user.get("/goals"))).toBe(before);
  });
});

test("L · Companion budget and goal cards; change requests are never executed", async ({ page }) => {
  test.skip(process.env.FINORA_STACK_PERSONAL !== "1", "Needs the personalized Companion stack.");
  await withUser("p6-l", async (user) => {
    const { plan } = await referenceA(user);
    await user.consent(companionConsents);
    await signIn(page, user, "/dashboard/companion");
    const log = page.getByRole("log", { name: "Conversation" });
    const ask = async (question: string) => {
      const before = await log.locator("article").count();
      await page.getByLabel("Your question").fill(question);
      await page.getByRole("button", { name: "Send question" }).click();
      await expect(log.locator("article")).toHaveCount(before + 1, { timeout: 45_000 });
      return log.locator("article").last();
    };
    const status = await ask("How much budget is left this month?");
    const budgetCard = status.locator(".companion-card");
    await expect(budgetCard).toHaveAttribute("data-card", "budget");
    await expect(budgetCard.getByText("₹5,500.00", { exact: true })).toBeVisible();
    await expect(budgetCard.getByRole("link", { name: "Open Budgets" })).toBeVisible();
    const categories = await ask("Increase my shopping budget by 1000");
    await expect(categories.locator(".companion-card")).toHaveAttribute("data-card", "budgetCategories");
    await expect(categories.getByText(/₹500.00 over/)).toBeVisible();
    await expect(categories.getByText(/Companion never changes a budget/)).toBeVisible();
    await categories.locator(".companion-card").screenshot({ path: `${shots}/13-companion-budget-card.png` });
    expect((await user.get(`/budgets/${plan.id}`)).revision).toBe(plan.revision);
  });
});

test("M · privacy mode hides budget and goal amounts", async ({ page }) => {
  await withUser("p6-m", async (user) => {
    await referenceA(user);
    await signIn(page, user, "/dashboard/budgets");
    await expect(page.getByText("₹14,500.00").first()).toBeVisible();
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.getByText("₹14,500.00")).toHaveCount(0);
    await expect(page.getByText(/Financial details are hidden/).first()).toBeVisible();
    await snap(page, "14-budgets-privacy");
    await page.goto("/dashboard/goals");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.locator("body")).not.toContainText("₹50,000.00");
  });
});

test("N · responsive layouts at 320–1920 px and dark theme", async ({ page }) => {
  await withUser("p6-n", async (user) => {
    const { bank } = await referenceA(user);
    const goal = (await send(user, "POST", "/goals", { name: "Laptop", category: "electronics", target: "80000", monthlyContribution: "5000" })).json;
    await send(user, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "20000" });
    await signIn(page, user, "/dashboard/budgets");
    for (const width of [320, 375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow(page);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await snap(page, "15-budgets-mobile");
    await page.goto("/dashboard/goals");
    await expect(page.locator(".plan-detail")).toBeVisible();
    for (const width of [320, 768, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow(page);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await snap(page, "16-goals-mobile");
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.getByRole("button", { name: "Switch colour theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await snap(page, "17-goals-dark");
    await page.goto("/dashboard/budgets");
    await expect(page.getByRole("heading", { level: 1, name: "Budgets" })).toBeVisible();
    await expect(page.locator(".plan-hero")).toBeVisible();
    await snap(page, "18-budgets-dark");
    await page.getByRole("button", { name: "Switch colour theme" }).click();
  });
});

test("O · overview summary, keyboard access and accessible meters", async ({ page }) => {
  await withUser("p6-o", async (user) => {
    await referenceA(user);
    await signIn(page, user, "/dashboard");
    const summary = page.locator(".plan-overview");
    await expect(summary.getByText(/₹14,500.00/)).toBeVisible();
    await expect(summary.getByText(/1 categories over their limit/)).toBeVisible();
    await summary.screenshot({ path: `${shots}/19-overview-summary.png` });
    await summary.getByRole("link", { name: "Open budgets" }).click();
    await page.waitForURL(/\/dashboard\/budgets/);
    const meter = page.getByRole("meter", { name: "Overall budget used" });
    await expect(meter).toHaveAttribute("aria-valuetext", "72.50%");
    await expect(page.getByRole("meter", { name: "Shopping budget used" })).toHaveAttribute("aria-valuetext", "112.50%");
    await page.getByRole("button", { name: "Create budget" }).first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Create a budget" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toBeVisible();
    for (const heading of ["Create a budget"]) await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  });
});
