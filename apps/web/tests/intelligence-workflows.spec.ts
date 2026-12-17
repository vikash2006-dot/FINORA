// Phase 7 Health Score, Insights, recurring payments, reports, Overview and
// Companion browser workflows A–Q. Each workflow uses its own disposable
// synthetic user seeded through the real ledger API (scripts/lib/phase7-demo.mjs)
// and removed afterwards. Run through `bash scripts/verify-intelligence-browser.sh`.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { companionConsents, syntheticUser, throttled } from "../../../scripts/lib/companion-fixtures.mjs";
import { phase7Demo } from "../../../scripts/lib/phase7-demo.mjs";

const enabled = process.env.FINORA_VERIFY_INTELLIGENCE_WORKFLOWS === "1";
const shots = resolve(__dirname, "../../../docs/screenshots/phase-7");
mkdirSync(shots, { recursive: true });
type User = Awaited<ReturnType<typeof syntheticUser>>;

test.describe.configure({ mode: "parallel" });
test.skip(!enabled, "Requires the synthetic stack.");
test.setTimeout(150_000);

async function snap(page: Page, name: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png` });
}
async function withUser(label: string, run: (user: User) => Promise<void>, seed = true) {
  const user = await syntheticUser(label);
  try {
    if (seed) await phase7Demo(user);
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
  await open(page, path);
}
async function send(user: User, method: string, path: string, body?: unknown) {
  const key = randomUUID();
  const response = await throttled(() =>
    fetch(user.api + path, {
      method,
      headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": key },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, json: await response.json().catch(() => undefined) };
}
/** Navigates and waits until the streamed page has rendered its heading, not the loading screen. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Loading FINORA…")).toHaveCount(0);
}
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
const sql = (query: string) =>
  execFileSync("docker", ["exec", "-i", "supabase_db_finora", "psql", "-U", "postgres", "-d", "postgres", "-Atq"], { input: query, encoding: "utf8" }).trim();
/** Asks the Companion and returns the new answer. */
async function companion(page: Page) {
  const log = page.getByRole("log", { name: "Conversation" });
  return async (question: string) => {
    const before = await log.locator("article").count();
    await page.getByLabel("Your question").fill(question);
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(log.locator("article")).toHaveCount(before + 1, { timeout: 45_000 });
    const answer = log.locator("article").last();
    await expect(answer.getByText(/Preparing|Resolving the question/)).toHaveCount(0, { timeout: 45_000 });
    return answer;
  };
}
async function axe(page: Page, label: string) {
  const require = createRequire(__filename);
  await page.evaluate(readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"));
  const violations = await page.evaluate(async () => {
    const runner = (window as unknown as { axe: { run(context: Element): Promise<{ violations: { id: string; impact: string; nodes: unknown[] }[] }> } }).axe;
    return (await runner.run(document.querySelector("main")!)).violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.length }));
  });
  console.log(`axe ${label}:`, JSON.stringify(violations));
  expect(violations.filter(({ impact }) => ["critical", "serious"].includes(impact))).toEqual([]);
}

test("C · insufficient Pulse: no composite, the missing information is explained", async ({ page }) => {
  await withUser(
    "p7-a",
    async (user) => {
      await signIn(page, user, "/dashboard/health-score");
      await expect(page.getByRole("heading", { name: "Health Score", level: 1 })).toBeVisible();
      await expect(page.getByText("Not enough information", { exact: true })).toBeVisible();
      await expect(page.getByText(/Not a credit score/).first()).toBeVisible();
      await expect(page.getByText("No score").first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Record income and expenses" })).toBeVisible();
      await snap(page, "01-health-score-insufficient");
    },
    false,
  );
});

test("B · provisional Pulse: exact score, 85% of the weight, missing goal component not counted as zero", async ({ page }) => {
  await withUser("p7-b", async (user) => {
    await signIn(page, user, "/dashboard/health-score");
    const hero = page.locator(".intel-hero");
    await expect(hero.getByRole("figure").getByText("92", { exact: true })).toBeVisible();
    await expect(hero.getByText("Strong across measured dimensions")).toBeVisible();
    await expect(hero.getByText("Provisional", { exact: true })).toBeVisible();
    await expect(hero.getByText(/85% of the score's weight measured/)).toBeVisible();
    const emergency = page.locator(".intel-component", { hasText: "Emergency preparedness" });
    await expect(emergency.getByText("67", { exact: true })).toBeVisible();
    await expect(emergency.getByRole("meter")).toHaveAttribute("aria-valuetext", "66.67%");
    await expect(emergency.getByText("₹1,20,000.00").first()).toBeVisible();
    await expect(emergency.getByText("4.00 months")).toBeVisible();
    const goals = page.locator(".intel-component", { hasText: "Goal progress" });
    await expect(goals.getByText("Not measured")).toBeVisible();
    await snap(page, "02-health-score");
    await page.locator(".intel-components").screenshot({ path: `${shots}/03-health-score-components.png` });
    await emergency.getByText("How this is calculated").click();
    await expect(emergency.getByText(/Fully backed emergency reservation ÷ emergency fund target/)).toBeVisible();
  });
});

test("D · wellness simulation is hypothetical and changes nothing", async ({ page }) => {
  await withUser("p7-c", async (user) => {
    const before = JSON.stringify((await user.get("/goals")).goals);
    const saved = (await user.get("/pulse/assessments")).length;
    await signIn(page, user, "/dashboard/health-score");
    const panel = page.locator("section", { has: page.getByRole("heading", { name: "What if?" }) });
    await panel.getByLabel("Add to emergency fund (₹)").fill("60000");
    await panel.getByRole("button", { name: "Calculate scenario" }).click();
    await expect(panel.getByText("92 → 100")).toBeVisible();
    await expect(panel.locator("li", { hasText: "Emergency preparedness" }).getByText("66.67 → 100.00")).toBeVisible();
    await expect(panel.getByText(/Hypothetical only/)).toBeVisible();
    await panel.screenshot({ path: `${shots}/04-pulse-simulation.png` });
    expect(JSON.stringify((await user.get("/goals")).goals)).toBe(before);
    expect((await user.get("/pulse/assessments")).length).toBe(saved);
  });
});

test("Extra · Pulse snapshots are idempotent, compared and deleted only after confirmation", async ({ page }) => {
  await withUser("p7-d", async (user) => {
    await signIn(page, user, "/dashboard/health-score");
    await expect(page.getByRole("button", { name: "Snapshot up to date" })).toBeDisabled();
    const bank = (await user.get("/accounts"))[0].id;
    const categories = await user.get("/categories");
    const groceries = categories.find((item: { name: string }) => item.name === "Groceries").id;
    const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).split("-").map(Number);
    const previous = new Date(Date.UTC(y, m - 2, 20)).toISOString().slice(0, 10);
    await user.post("/transactions", { kind: "expense", accountId: bank, categoryId: groceries, amount: "50000", date: previous });
    await page.reload();
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.getByRole("button", { name: "Save snapshot" }).click();
    await expect(page.getByText("Snapshot saved.")).toBeVisible();
    const history = page.locator("section", { has: page.getByRole("heading", { name: "Snapshot history" }) });
    await expect(history.locator(".plan-alerts li")).toHaveCount(2);
    await expect(history.getByText("Records changed since")).toBeVisible();
    await history.getByRole("button", { name: "Compare snapshots" }).click();
    await expect(history.getByRole("table", { name: "Component scores" })).toBeVisible();
    await history.screenshot({ path: `${shots}/05-pulse-history.png` });
    await history.locator(".plan-alerts li").last().getByRole("button", { name: /Delete snapshot/ }).click();
    await expect(history.getByRole("group", { name: "Confirm deletion" })).toBeVisible();
    expect((await user.get("/pulse/assessments")).length).toBe(2);
    await history.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText("Snapshot deleted.")).toBeVisible();
    expect((await user.get("/pulse/assessments")).length).toBe(1);
  });
});

test("Extra · Pulse settings save with the reviewed revision; a stale form is rejected", async ({ page }) => {
  await withUser("p7-e", async (user) => {
    await signIn(page, user, "/dashboard/health-score#settings");
    const settings = page.locator("#settings");
    await settings.getByLabel("Let the AI Companion read my Pulse").uncheck();
    const current = await user.get("/intelligence/preferences");
    await send(user, "PATCH", "/intelligence/preferences", { expectedRevision: current.revision, insightMinPercent: 30 });
    await settings.getByRole("button", { name: "Save settings" }).click();
    await expect(settings.getByText(/changed since you loaded it/)).toBeVisible();
    expect((await user.get("/intelligence/preferences")).pulseInCompanion).toBe(true);
    await page.reload();
    await expect(page.locator("main h1").first()).toBeVisible();
    await settings.getByLabel("Let the AI Companion read my Pulse").uncheck();
    await settings.getByRole("button", { name: "Save settings" }).click();
    await expect(settings.getByText("Settings saved.")).toBeVisible();
    expect((await user.get("/intelligence/preferences")).pulseInCompanion).toBe(false);
    await expect(page.locator("#settings").getByText("Settings saved.")).toBeVisible();
    await page.locator("#settings").screenshot({ path: `${shots}/06-pulse-settings.png` });
  });
});

test("I · insights show evidence; read and dismiss persist; regeneration does not duplicate", async ({ page }) => {
  await withUser("p7-f", async (user) => {
    await signIn(page, user, "/dashboard/insights");
    const netflix = page.locator(".intel-insight", { hasText: "Netflix costs more" });
    await expect(netflix.getByText(/₹499 to ₹649: ₹150 \(30.06%\) more, about ₹1,800 a year/)).toBeVisible();
    await expect(netflix.getByText("Attention", { exact: true })).toBeVisible();
    await netflix.getByText("Why am I seeing this?").click();
    await expect(netflix.getByText("₹1,800.00")).toBeVisible();
    await snap(page, "07-insight-feed");
    await netflix.getByRole("button", { name: "Mark read" }).click();
    await expect(netflix.getByRole("button", { name: "Mark unread" })).toBeVisible();
    const savings = page.locator(".intel-insight", { hasText: "Savings rate decreased" });
    await savings.getByRole("button", { name: /^Dismiss/ }).click();
    await expect(page.locator(".intel-insight", { hasText: "Savings rate decreased" })).toHaveCount(0);
    await page.getByLabel("Show").selectOption("dismissed");
    await expect(page.locator(".intel-insight", { hasText: "Savings rate decreased" })).toBeVisible();
    const states = (await user.get("/insights?state=all")).items.map((item: { title: string; state: string }) => [item.title, item.state]);
    expect(states).toContainEqual(["Netflix costs more", "read"]);
    expect(states).toContainEqual(["Savings rate decreased", "dismissed"]);
    // Regenerating keeps one insight per observation and keeps the decisions.
    await send(user, "POST", "/insights/generate", { force: true });
    const again = (await user.get("/insights?state=all")).items.map((item: { title: string; state: string }) => [item.title, item.state]);
    expect(again.filter(([title]: string[]) => title === "Netflix costs more")).toEqual([["Netflix costs more", "read"]]);
    expect(again.filter(([title]: string[]) => title === "Savings rate decreased")).toEqual([["Savings rate decreased", "dismissed"]]);
    await page.reload();
    await page.getByLabel("Show").selectOption("all");
    await expect(page.locator(".intel-insight", { hasText: "Netflix costs more" })).toHaveCount(1);
  });
});

test("G · renewal estimates carry uncertainty labels; totals and price change match the ledger", async ({ page }) => {
  await withUser("p7-g", async (user) => {
    await signIn(page, user, "/dashboard/insights?tab=recurring");
    await expect(page.getByRole("link", { name: /Recurring payments/ })).toHaveAttribute("aria-current", "page");
    const summary = page.locator("section", { has: page.getByRole("heading", { name: "Recurring payments", level: 2 }) });
    await expect(summary.getByText("₹1,067.00")).toBeVisible();
    await expect(summary.getByText("₹12,804.00")).toBeVisible();
    const renewals = page.locator("section", { has: page.getByRole("heading", { name: "Coming up in the next 30 days" }) });
    await expect(renewals.locator("li")).toHaveCount(3);
    await expect(renewals.getByText("₹649.00")).toBeVisible();
    await snap(page, "08-recurring-overview");
    await page.getByRole("button", { name: /^Netflix/ }).click();
    const detail = page.locator(".intel-detail");
    await expect(detail.getByText(/Price rose from ₹499.00 to ₹649.00 \(30.06%\), about ₹1,800.00 a year/)).toBeVisible();
    await expect(detail.getByRole("table")).toBeVisible();
    await expect(detail.getByText(/Estimated from past payments — not a confirmed billing date/)).toBeVisible();
    await snap(page, "09-recurring-detail");
  });
});

test("F · candidate confirmation needs review; a stale revision is rejected", async ({ page }) => {
  await withUser("p7-h", async (user) => {
    await signIn(page, user, "/dashboard/insights?tab=recurring");
    await page.getByRole("button", { name: /^Metro Card/ }).click();
    const detail = page.locator(".intel-detail");
    await expect(detail.getByText(/Why FINORA thinks this repeats/)).toBeVisible();
    await detail.getByRole("button", { name: "Confirm recurring" }).click();
    await expect(detail.getByRole("group", { name: "Confirm change" })).toBeVisible();
    await detail.screenshot({ path: `${shots}/10-recurring-confirm.png` });
    const metro = (await user.get("/recurring")).items.find((item: { displayName: string }) => item.displayName === "Metro Card");
    await send(user, "PATCH", `/recurring/${metro.id}`, { expectedRevision: metro.revision, action: "edit", displayName: "Metro Card" });
    await detail.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(detail.getByText(/changed since you loaded it/)).toBeVisible();
    await detail.getByRole("button", { name: "Confirm recurring" }).click();
    await detail.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(detail.getByText("Confirm recurring: saved.")).toBeVisible();
    expect((await user.get(`/recurring/${metro.id}`)).status).toBe("confirmed");
  });
});

test("H · subscription simulation estimates savings and cancels nothing", async ({ page }) => {
  await withUser("p7-i", async (user) => {
    const before = JSON.stringify((await user.get("/recurring")).items.map((item: { status: string }) => item.status));
    await signIn(page, user, "/dashboard/insights?tab=recurring");
    await page.getByLabel("Include Netflix in savings estimate").check();
    await page.getByLabel("Include Spotify in savings estimate").check();
    await page.getByRole("button", { name: /Estimate savings from stopping 2 selected/ }).click();
    const result = page.locator(".intel-simulate [role=status]");
    await expect(result.getByText("₹768.00")).toBeVisible();
    await expect(result.getByText("₹9,216.00")).toBeVisible();
    await expect(result.getByText(/FINORA does not cancel anything/)).toBeVisible();
    await page.locator(".intel-simulate").screenshot({ path: `${shots}/11-recurring-simulation.png` });
    expect(JSON.stringify((await user.get("/recurring")).items.map((item: { status: string }) => item.status))).toBe(before);
  });
});

test("Extra · 'I cancelled it' records the person's own action only", async ({ page }) => {
  await withUser("p7-j", async (user) => {
    const hotstar = (await user.get("/recurring")).items.find((item: { displayName: string }) => item.displayName === "Hotstar");
    await signIn(page, user, `/dashboard/insights?tab=recurring&id=${hotstar.id}`);
    const detail = page.locator(".intel-detail");
    await detail.getByRole("button", { name: "I cancelled it" }).click();
    await expect(detail.getByText(/FINORA does not contact providers or cancel anything/)).toBeVisible();
    await detail.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(detail.getByText("Marked cancelled")).toBeVisible();
    const list = await user.get("/recurring");
    expect(list.summary.subscriptions.monthly).toBe("768.00");
    await expect(page.locator("section", { hasText: "Inactive" }).getByRole("button", { name: /^Hotstar/ })).toBeVisible();
  });
});

test("P · print-friendly report; export respects privacy mode", async ({ page }) => {
  await withUser("p7-k", async (user) => {
    const reports = (await user.get("/reports")).items;
    const latest = reports.find((item: { period: { to: string } }) => item.period.to === reports.map((r: { period: { to: string } }) => r.period.to).sort().at(-1));
    const expected = await user.get(`/reports/${latest.id}`);
    await signIn(page, user, `/dashboard/insights?tab=reports&id=${latest.id}`);
    const report = page.locator(".intel-report");
    const money = (value: string) => {
      const [whole, fraction] = value.split(".");
      const end = whole.slice(-3);
      const prefix = whole.slice(0, -3).replace(/\B(?=(?:\d{2})+(?!\d))/g, ",");
      return `₹${prefix ? prefix + "," : ""}${end}.${fraction}`;
    };
    await expect(report.locator("dd").filter({ hasText: money(expected.sections.summary.income) }).first()).toBeVisible();
    await expect(report.locator("dd").filter({ hasText: money(expected.sections.summary.savings) }).first()).toBeVisible();
    await expect(report.getByRole("table", { name: "Spending by category" })).toBeVisible();
    await snap(page, "12-report");
    const download = page.waitForEvent("download");
    await report.getByRole("button", { name: "Export JSON" }).click();
    const plain = JSON.parse(readFileSync(await (await download).path(), "utf8"));
    expect(plain.privacyMode).toBe(false);
    expect(plain.report.sections.summary.income).toBe(expected.sections.summary.income);
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(report.getByText(/Financial details are hidden/)).toBeVisible();
    const maskedDownload = page.waitForEvent("download");
    await report.getByRole("button", { name: "Export masked JSON" }).click();
    const masked = JSON.parse(readFileSync(await (await maskedDownload).path(), "utf8"));
    expect(masked.privacyMode).toBe(true);
    expect(masked.report.sections.summary.income).toBe("••••");
    await snap(page, "13-report-privacy");
    // Printing respects privacy mode: masked figures stay masked on paper.
    await page.emulateMedia({ media: "print" });
    await expect(report.getByText(/Financial details are hidden/)).toBeVisible();
    await expect(page.locator(".sidebar")).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(report.getByRole("button", { name: "Print" })).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".sidebar")).toBeHidden();
    await expect(page.locator(".dash-header")).toBeHidden();
    await expect(report.getByRole("button", { name: "Print" })).toBeHidden();
    await expect(page.locator("#report-create")).toBeHidden();
    await expect(report.locator("dd").filter({ hasText: money(expected.sections.summary.income) }).first()).toBeVisible();
    await snap(page, "24-report-print");
    await page.emulateMedia({ media: "screen" });
  });
});

test("L · schedule enable and disable; reports created and deleted with confirmation", async ({ page }) => {
  await withUser("p7-l", async (user) => {
    await signIn(page, user, "/dashboard/insights?tab=reports");
    await page.getByLabel("Report type").selectOption("month_to_date");
    await page.getByRole("button", { name: "Create report" }).click();
    await expect(page.getByText("Report ready.")).toBeVisible();
    await expect(page.locator(".intel-report").getByText(/not finished yet/)).toBeVisible();
    await page.getByLabel(/On the 1st for the previous month/).check();
    await expect(page.getByText("Schedule saved.")).toBeVisible();
    expect((await user.get("/reports")).schedule.monthly).toBe(true);
    await snap(page, "14-report-create");
    await page.getByLabel(/On the 1st for the previous month/).uncheck();
    await expect(page.getByText("Schedule saved.")).toBeVisible();
    await expect.poll(async () => (await user.get("/reports")).schedule.monthly).toBe(false);
    const count = (await user.get("/reports")).items.length;
    await page.locator(".intel-report").getByRole("button", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete report" }).click();
    await expect(page.locator(".intel-report")).toHaveCount(0);
    expect((await user.get("/reports")).items.length).toBe(count - 1);
  });
});

test("Extra · Overview summarises Pulse, insights and upcoming payments", async ({ page }) => {
  await withUser("p7-m", async (user) => {
    await signIn(page, user, "/dashboard");
    const pulse = page.locator(".panel", { has: page.getByRole("heading", { name: "Health Score" }) });
    await expect(pulse.getByText("92", { exact: true })).toBeVisible();
    await expect(pulse.getByText(/not a credit score/)).toBeVisible();
    const insights = page.locator(".panel", { has: page.getByRole("heading", { name: "Insights", exact: true }) });
    await expect(insights.getByText("Netflix costs more")).toBeVisible();
    const upcoming = page.locator(".panel", { has: page.getByRole("heading", { name: "Upcoming payments" }) });
    await expect(upcoming.getByText("₹649.00")).toBeVisible();
    await pulse.locator("xpath=..").screenshot({ path: `${shots}/15-overview-intelligence.png` });
  });
});

test("O · privacy mode masks Health Score figures, insight details and recurring amounts", async ({ page }) => {
  await withUser("p7-n", async (user) => {
    await signIn(page, user, "/dashboard/health-score");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.getByText("₹1,20,000.00")).toHaveCount(0);
    await expect(page.getByText(/Figures are hidden in privacy mode/).first()).toBeVisible();
    await snap(page, "16-health-score-privacy");
    await page.getByRole("link", { name: "Insights", exact: true }).first().click();
    await expect(page.getByText(/₹499 to ₹649/)).toHaveCount(0);
    await expect(page.getByText(/Details are hidden in privacy mode/).first()).toBeVisible();
    await open(page, "/dashboard/insights?tab=recurring");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.getByText("₹649.00")).toHaveCount(0);
    await expect(page.getByRole("img", { name: "Financial value hidden" }).first()).toBeVisible();
    await snap(page, "17-recurring-privacy");
  });
});

test("Extra · Companion Pulse and recurring cards are not money", async ({ page }) => {
  test.skip(process.env.FINORA_STACK_PERSONAL !== "1", "Needs the personalized Companion stack.");
  await withUser("p7-o", async (user) => {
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
    const pulse = await ask("What is my financial health score?");
    const card = pulse.locator(".companion-card");
    await expect(card).toHaveAttribute("data-card", "pulse");
    await expect(card.getByText("92.16 / 100")).toBeVisible();
    await expect(card.getByText(/not a credit score/).first()).toBeVisible();
    await card.screenshot({ path: `${shots}/18-companion-pulse-card.png` });
    const recurring = await ask("How much do my subscriptions cost each month?");
    const subscriptions = recurring.locator(".companion-card");
    await expect(subscriptions).toHaveAttribute("data-card", "recurring");
    await expect(subscriptions.getByText("₹1,067.00")).toBeVisible();
    await expect(subscriptions.getByText(/never cancels a subscription/)).toBeVisible();
    await subscriptions.screenshot({ path: `${shots}/19-companion-recurring-card.png` });
    const declined = await ask("Cancel my Netflix subscription for me");
    await expect(declined.getByText(/never cancels, pays or moves money/)).toBeVisible();
    expect((await user.get("/recurring")).items.find((item: { displayName: string }) => item.displayName === "Netflix").status).toBe("confirmed");
  });
});

test("O · responsive layouts and mobile navigation at 320–1920 px", async ({ page }) => {
  await withUser("p7-p", async (user) => {
    await signIn(page, user, "/dashboard/health-score");
    for (const path of ["/dashboard/health-score", "/dashboard/insights", "/dashboard/insights?tab=recurring", "/dashboard/insights?tab=reports"]) {
      await open(page, path);
      for (const width of [320, 390, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await noOverflow(page);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/dashboard/health-score");
    await snap(page, "20-health-score-390");
    // On a phone the new screens are reachable from the mobile navigation.
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("navigation", { name: "Mobile dashboard navigation" }).getByRole("link", { name: "Insights", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/insights/);
    await page.setViewportSize({ width: 320, height: 720 });
    await open(page, "/dashboard/insights?tab=recurring");
    await snap(page, "21-recurring-320");
  });
});

test("O · dark theme, keyboard focus and accessibility (axe-core) on every new screen", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error")
      void Promise.all(message.args().slice(1, 2).map((arg) => arg.jsonValue().catch(() => "?"))).then((args) =>
        errors.push(`${page.url().replace(/^.*\/dashboard/, "")} ${message.text().slice(0, 60)} ${JSON.stringify(args)}`),
      );
  });
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 400)));
  await withUser("p7-q", async (user) => {
    await signIn(page, user, "/dashboard/health-score");
    await page.setViewportSize({ width: 1440, height: 960 });
    for (const path of ["/dashboard/health-score", "/dashboard/insights", "/dashboard/insights?tab=recurring", "/dashboard/insights?tab=reports"]) {
      await open(page, path);
      await axe(page, `light ${path}`);
    }
    // Keyboard: the report tabs are reachable and show a visible focus ring.
    await open(page, "/dashboard/insights");
    const tab = page.getByRole("link", { name: /Recurring payments/ });
    await tab.focus();
    await expect(tab).toBeFocused();
    expect(await tab.evaluate((element) => getComputedStyle(element).outlineStyle !== "none" || getComputedStyle(element).boxShadow !== "none")).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=recurring/);
    await page.getByRole("button", { name: "Switch colour theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    for (const path of ["/dashboard/health-score", "/dashboard/insights", "/dashboard/insights?tab=recurring", "/dashboard/insights?tab=reports"]) {
      await open(page, path);
      await axe(page, `dark ${path}`);
    }
    await open(page, "/dashboard/health-score");
    await snap(page, "22-health-score-dark");
    await open(page, "/dashboard/insights");
    await snap(page, "23-insights-dark");
    await page.getByRole("button", { name: "Switch colour theme" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    console.log("console errors:", JSON.stringify(errors));
    expect(errors).toEqual([]);
  });
});

// ---------- Workflows added to match the Phase 7 prompt's A–Q ----------

test("A · complete Pulse: every component measured, exact composite, 100% of the weight", async ({ page }) => {
  await withUser("p7-a2", async (user) => {
    // A non-emergency goal with progress completes the fifth component.
    const bank = (await user.get("/accounts"))[0].id;
    const holiday = await user.post("/goals", { name: "Holiday", category: "travel", target: "40000", monthlyContribution: "4000" });
    await user.post(`/goals/${holiday.id}/allocations`, { accountId: bank, amount: "10000" });
    // Fixture only: the API cannot backdate a goal, and a goal created today has
    // no expected progress yet. Moving this disposable goal's creation 60 days
    // back gives the fifth component something to measure; the score is still
    // computed by the real Pulse service.
    sql(`update finora.goals set created_at = created_at - interval '60 days' where id='${holiday.id}'`);
    const pulse = await user.get("/pulse");
    expect(pulse.status).toBe("complete");
    expect(pulse.coverage).toBe(100);
    await signIn(page, user, "/dashboard/health-score");
    const hero = page.locator(".intel-hero");
    await expect(hero.getByRole("figure").getByText(pulse.displayScore, { exact: true })).toBeVisible();
    await expect(hero.getByText("Complete", { exact: true })).toBeVisible();
    await expect(hero.getByText(/100% of the score's weight measured/)).toBeVisible();
    await expect(page.locator(".intel-component", { hasText: "Goal progress" }).getByText("Not measured")).toHaveCount(0);
    await snap(page, "25-health-score-complete");
  });
});

test("E · recurring detection shows the supporting transactions", async ({ page }) => {
  await withUser("p7-e2", async (user) => {
    const netflix = (await user.get("/recurring")).items.find((item: { displayName: string }) => item.displayName === "Netflix");
    const detail = await user.get(`/recurring/${netflix.id}`);
    await signIn(page, user, `/dashboard/insights?tab=recurring&id=${netflix.id}`);
    const panel = page.locator(".intel-detail");
    await expect(panel.getByRole("heading", { name: `Payments (${detail.occurrences.length})` })).toBeVisible();
    await expect(panel.getByRole("table").locator("tbody tr")).toHaveCount(detail.occurrences.length);
    expect(detail.occurrences.length).toBeGreaterThanOrEqual(6);
    await expect(panel.getByRole("table").getByText("₹499.00").first()).toBeVisible();
    await expect(panel.getByRole("table").getByText("₹649.00").first()).toBeVisible();
  });
});

test("F · candidate management: correct the type, dismiss, decisions persist after reload", async ({ page }) => {
  await withUser("p7-f2", async (user) => {
    const items = (await user.get("/recurring")).items;
    const metro = items.find((item: { displayName: string }) => item.displayName === "Metro Card");
    const before = (await user.get("/recurring")).summary.subscriptions.monthly;
    await signIn(page, user, `/dashboard/insights?tab=recurring&id=${metro.id}`);
    const panel = page.locator(".intel-detail");
    await panel.getByLabel("Payment type").selectOption("utility");
    await panel.getByRole("button", { name: "Save type" }).click();
    await expect(panel.getByText("Payment type: Utility bill.")).toBeVisible();
    expect((await user.get(`/recurring/${metro.id}`)).classification).toBe("utility");
    await panel.getByRole("button", { name: "Not recurring" }).click();
    await panel.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(panel.getByText("Not recurring: saved.")).toBeVisible();
    await page.reload();
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.locator(".intel-detail").getByText("Dismissed", { exact: true })).toBeVisible();
    await expect(page.locator(".intel-detail").getByLabel("Payment type")).toHaveValue("utility");
    const after = await user.get(`/recurring/${metro.id}`);
    expect([after.status, after.classification]).toEqual(["dismissed", "utility"]);
    // Re-running detection keeps the person's decision.
    await send(user, "POST", "/recurring/detect", {});
    expect((await user.get(`/recurring/${metro.id}`)).status).toBe("dismissed");
    expect((await user.get("/recurring")).summary.subscriptions.monthly).toBe(before);
  });
});

test("J · weekly and monthly reports with history", async ({ page }) => {
  await withUser("p7-j2", async (user) => {
    await signIn(page, user, "/dashboard/insights?tab=reports");
    await page.getByLabel("Report type").selectOption("weekly");
    await page.getByRole("button", { name: "Create report" }).click();
    await expect(page.getByText("Report ready.")).toBeVisible();
    await expect(page.locator(".intel-report").getByRole("heading", { name: /^Weekly report/ })).toBeVisible();
    const list = await user.get("/reports");
    const kinds = list.items.map((item: { kind: string }) => item.kind);
    expect(kinds.filter((kind: string) => kind === "weekly").length).toBe(1);
    expect(kinds.filter((kind: string) => kind === "monthly").length).toBeGreaterThanOrEqual(2);
    const history = page.locator("section", { has: page.getByRole("heading", { name: /Report history|Your reports/ }) });
    await expect(history.getByText(/Weekly/).first()).toBeVisible();
    await expect(history.getByText(/Monthly/).first()).toBeVisible();
    await snap(page, "26-report-history");
  });
});

test("K · report comparison shows rupee, percent and percentage-point changes; partial periods are flagged", async ({ page }) => {
  await withUser("p7-k2", async (user) => {
    const reports = (await user.get("/reports")).items;
    const latest = reports.find((item: { period: { to: string } }) => item.period.to === reports.map((r: { period: { to: string } }) => r.period.to).sort().at(-1));
    const detail = await user.get(`/reports/${latest.id}`);
    const comparison = detail.sections.summary.comparison;
    expect(comparison.income.available).toBe(true);
    await signIn(page, user, `/dashboard/insights?tab=reports&id=${latest.id}`);
    const report = page.locator(".intel-report");
    const line = report.getByText(/^Versus /);
    await expect(line).toBeVisible();
    if (comparison.expenses.percent) await expect(line).toContainText(`${comparison.expenses.percent}%`);
    if (comparison.savingsRatePoints !== null) await expect(line).toContainText("percentage points");
    await expect(report.getByText(/not finished yet/)).toHaveCount(0);
    await report.screenshot({ path: `${shots}/27-report-comparison.png` });
    await page.getByLabel("Report type").selectOption("month_to_date");
    await page.getByRole("button", { name: "Create report" }).click();
    await expect(page.locator(".intel-report").getByText(/This period is not finished yet, so figures will change/)).toBeVisible();
  });
});

test("M · Companion multi-domain what-if asks before double counting; Spend less shows both totals", async ({ page }) => {
  test.skip(process.env.FINORA_STACK_PERSONAL !== "1", "Needs the personalized Companion stack.");
  await withUser("p7-m2", async (user) => {
    await user.consent(companionConsents);
    const categories = await user.get("/categories");
    const entertainment = categories.find((item: { name: string; classification: string }) => item.name === "Entertainment" && item.classification === "expense").id;
    const netflix = (await user.get("/recurring")).items.find((item: { displayName: string }) => item.displayName === "Netflix");
    const ledgerBefore = JSON.stringify(await user.get("/dashboard/overview"));
    await signIn(page, user, "/dashboard/companion");
    const ask = await companion(page);
    const answer = await ask("What if I reduce entertainment spending by 20% and also stop the Netflix subscription?");
    await expect(answer.getByText(/counted twice/)).toBeVisible();
    await expect(answer.getByText(/Spend less/)).toBeVisible();
    await answer.screenshot({ path: `${shots}/28-companion-overlap.png` });
    const expected = (await send(user, "POST", "/goals/simulations/expense-reduction", { categoryIds: [entertainment], percent: "20", stopRecurringIds: [netflix.id] })).json;
    expect(expected.status).toBe("needs_clarification");
    await open(page, "/dashboard/goals");
    const form = page.locator(".plan-sim", { has: page.getByRole("heading", { name: "Spend less" }) });
    await form.getByLabel("Categories").selectOption([entertainment]);
    await form.getByLabel("Also stop these payments (optional)").selectOption([netflix.id]);
    await form.getByRole("button", { name: "Simulate" }).click();
    const options = form.getByRole("group", { name: "Choose how to count the stopped payment" });
    await expect(options).toBeVisible();
    const within = expected.options.find((option: { overlap: string }) => option.overlap === "within_cut");
    const outside = expected.options.find((option: { overlap: string }) => option.overlap === "excluding_cut");
    expect(within.monthlySaving).not.toBe(outside.monthlySaving);
    await options.getByRole("button", { name: "Save it on top" }).click();
    await expect(form.getByText(/stopped payment saved on top of the cut/)).toBeVisible();
    await form.screenshot({ path: `${shots}/29-spend-less-overlap.png` });
    expect(JSON.stringify(await user.get("/dashboard/overview"))).toBe(ledgerBefore);
    expect((await user.get("/recurring")).items.find((item: { id: string }) => item.id === netflix.id).status).toBe("confirmed");
  });
});

test("N · contextual follow-ups: spending → recurring → goal", async ({ page }) => {
  test.skip(process.env.FINORA_STACK_PERSONAL !== "1", "Needs the personalized Companion stack.");
  await withUser("p7-n2", async (user) => {
    await user.consent(companionConsents);
    await signIn(page, user, "/dashboard/companion");
    const ask = await companion(page);
    const spending = await ask("Where did my money go last month?");
    await expect(spending.locator(".companion-card")).toHaveAttribute("data-card", /breakdown|merchants|change|metrics/);
    const recurring = await ask("Which of those are recurring payments?");
    await expect(recurring.locator(".companion-card")).toHaveAttribute("data-card", "recurring");
    await expect(recurring.getByText(/Netflix/).first()).toBeVisible();
    const goal = await ask("What about my emergency fund?");
    await expect(goal.locator(".companion-card")).toHaveAttribute("data-card", "goals");
    await expect(goal.getByText("₹1,20,000.00").first()).toBeVisible();
    await page.getByRole("log", { name: "Conversation" }).screenshot({ path: `${shots}/30-companion-follow-ups.png` });
  });
});

test("Extra · Gate A: a Companion proposal is reviewed, edited and confirmed; nothing changes before that", async ({ page }) => {
  test.skip(process.env.FINORA_STACK_PERSONAL !== "1", "Needs the personalized Companion stack.");
  await withUser("p7-gate-a", async (user) => {
    await user.consent(companionConsents);
    const emergency = (await user.get("/goals")).goals.find((goal: { name: string }) => /Emergency/.test(goal.name));
    const ledgerBefore = JSON.stringify(await user.get("/dashboard/overview"));
    await signIn(page, user, "/dashboard/companion");
    const ask = await companion(page);
    const answer = await ask("Put ₹5,000 into my emergency fund");
    const card = answer.getByRole("group", { name: /Reserve money for Emergency/ });
    await expect(card).toBeVisible();
    await expect(card.getByText(/No money moves between accounts/)).toBeVisible();
    expect((await user.get("/goals")).goals.find((goal: { id: string }) => goal.id === emergency.id).allocated).toBe(emergency.allocated);
    await card.getByLabel("Amount to reserve (₹)").fill("4000");
    await card.screenshot({ path: `${shots}/31-companion-proposal.png` });
    await card.getByRole("button", { name: "Confirm change" }).click();
    await expect(card.getByText(/Done\. ₹4,000(\.00)? reserved for Emergency/)).toBeVisible();
    const after = (await user.get("/goals")).goals.find((goal: { id: string }) => goal.id === emergency.id);
    expect(Number(after.allocated) - Number(emergency.allocated)).toBe(4000);
    expect(JSON.stringify(await user.get("/dashboard/overview"))).toBe(ledgerBefore);
  });
});

test("Q · export, then account deletion removes every record from the database", async ({ page }) => {
  const user = await syntheticUser("p7-q2");
  let deleted = false;
  try {
    await phase7Demo(user);
    await user.consent(companionConsents);
    const owner = sql(`select id from finora.users where email='${user.email.replace(/'/g, "")}'`);
    expect(owner).toMatch(/^[0-9a-f-]{36}$/);
    await signIn(page, user, "/dashboard/settings");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export my data" }).click();
    const exported = JSON.parse(readFileSync(await (await download).path(), "utf8"));
    expect(exported.intelligence.reports.length).toBeGreaterThanOrEqual(2);
    expect(exported.intelligence.recurringPayments.length).toBeGreaterThanOrEqual(3);
    expect(exported.intelligence.pulseAssessments.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(exported)).not.toMatch(/capabilityId|access_token|scanState|subjectHash/);
    await page.getByText("Delete account", { exact: true }).click();
    await page.getByLabel("Current password").fill(user.password);
    await page.getByLabel("Type DELETE to confirm").fill("DELETE");
    await page.getByRole("button", { name: "Permanently delete account" }).click();
    await expect.poll(() => sql(`select count(*) from finora.users where id='${owner}'`), { timeout: 30_000 }).toBe("0");
    deleted = true;
    const tables = ["ledger_accounts", "journal_transactions", "ledger_entries", "budget_plans", "goals", "goal_allocation_events", "wellness_assessments", "wellness_components", "recurring_payments", "recurring_payment_occurrences", "recurring_payment_events", "financial_insights", "financial_reports", "intelligence_preferences", "companion_conversations", "companion_runs", "consent_history"];
    const left = tables.map((table) => [table, sql(`select count(*) from finora.${table} where user_id='${owner}'`)]).filter(([, count]) => count !== "0");
    expect(left).toEqual([]);
  } finally {
    if (!deleted) await user.remove().catch(() => undefined);
  }
});
