// Dedicated Companion acceptance workflows A–M (Phase 5.3, Task 7).
// Each workflow uses its own disposable synthetic user and removes it.
// Run through `bash scripts/verify-companion-browser.sh`.
import { expect, test, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ambiguityFixture,
  companionConsents,
  referenceA,
  referenceB,
  referenceC,
  syntheticUser,
} from "../../../scripts/lib/companion-fixtures.mjs";

const enabled = process.env.FINORA_VERIFY_COMPANION_WORKFLOWS === "1";
const shots = resolve(__dirname, "../../../docs/screenshots/phase-5.3");
/**
 * Viewport capture with focus cleared: full-page stitching repeats the sticky
 * header, the fixed sidebar and a focused skip link across the image.
 */
async function snap(page: Page, path: string) {
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path });
}
mkdirSync(shots, { recursive: true });
type User = Awaited<ReturnType<typeof syntheticUser>>;

test.describe.configure({ mode: "parallel" });
test.skip(!enabled, "Requires the synthetic Companion stack.");
test.setTimeout(120_000);

function sql(query: string) {
  return execFileSync(
    "docker",
    [
      "exec",
      "supabase_db_finora",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-Atc",
      query,
    ],
    { encoding: "utf8" },
  ).trim();
}
const ownerId = (user: User) =>
  sql(
    `select id from finora.users where email = '${user.email.replace(/'/g, "")}'`,
  );

async function signIn(page: Page, user: User) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(dashboard|onboarding)/);
  await page.goto("/dashboard/companion");
  await expect(
    page.getByRole("heading", { name: "FINORA Companion" }),
  ).toBeVisible();
}

const log = (page: Page) => page.getByRole("log", { name: "Conversation" });
const last = (page: Page) => log(page).locator("article").last();

async function ask(page: Page, question: string) {
  const before = await log(page).locator("article").count();
  await page.getByLabel("Your question").fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(log(page).locator("article")).toHaveCount(before + 1, {
    timeout: 45_000,
  });
  return last(page);
}
const card = (article: Locator) => article.locator(".companion-card");

async function newSaved(page: Page) {
  await page.getByRole("button", { name: "New saved conversation" }).click();
  await expect(
    page.getByRole("button", { name: "Rename conversation" }),
  ).toHaveCount(1);
}

async function withUser(
  label: string,
  run: (user: User) => Promise<void>,
): Promise<void> {
  const user = await syntheticUser(label);
  try {
    await run(user);
  } finally {
    await user.remove();
  }
}

test("A · financial conversation with exact net worth and savings cards", async ({
  page,
}) => {
  await withUser("wf-a", async (user) => {
    await referenceA(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    await snap(page, shots + "/01-welcome.png");
    const worth = await ask(page, "What is my net worth in June 2025?");
    const worthCard = card(worth);
    await expect(worthCard).toHaveAttribute("data-card", "netWorth");
    await expect(
      worthCard.getByText("₹82,000.00", { exact: true }),
    ).toBeVisible();
    await expect(
      worthCard.getByText("₹1,78,000.00", { exact: true }),
    ).toBeVisible();
    await expect(
      worthCard.getByText("₹96,000.00", { exact: true }),
    ).toBeVisible();
    await expect(worthCard.getByText(/Effective 2025-06-30/)).toBeVisible();
    await worthCard.screenshot({ path: shots + "/02-net-worth-card.png" });
    const savings = await ask(page, "What is my savings rate in June 2025?");
    await expect(card(savings)).toHaveAttribute("data-card", "savings");
    await expect(
      card(savings).getByText("₹32,000.00", { exact: true }),
    ).toBeVisible();
    await expect(
      card(savings).getByText("80.00%", { exact: true }),
    ).toBeVisible();
    await card(savings).screenshot({ path: shots + "/03-savings-card.png" });
    await savings.getByText("Evidence details", { exact: true }).click();
    await expect(
      savings.getByText("Source · FINORA posted ledger").first(),
    ).toBeVisible();
    await expect(savings.getByText(/^Calculation · /).first()).toBeVisible();
    await expect(savings.getByText(/^Scope · /).first()).toBeVisible();
    await expect(savings.getByText(/^Limitations · /)).toBeVisible();
    await expect(
      savings.getByText("2025-06-01 to 2025-06-30").first(),
    ).toBeVisible();
    await savings.screenshot({ path: shots + "/04-evidence-details.png" });
    const html = await page.content();
    expect(html).not.toContain("capabilityId");
    expect(html).not.toContain("requestId");
    await snap(page, shots + "/05-financial-conversation.png");
  });
});

test("B · contextual conversation compares periods and finds the contributor", async ({
  page,
}) => {
  await withUser("wf-b", async (user) => {
    await referenceC(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    const may = await ask(page, "Show expenses in May 2025");
    await expect(
      card(may).getByText("₹12,000.00", { exact: true }),
    ).toBeVisible();
    const june = await ask(page, "What about June 2025?");
    await expect(
      card(june).getByText("₹15,000.00", { exact: true }),
    ).toBeVisible();
    const compared = await ask(page, "Compare both");
    const table = card(compared).locator("table");
    await expect(card(compared)).toHaveAttribute("data-card", "comparison");
    for (const [measure, amount, rate] of [
      ["Income", "₹10,000.00", "33.33%"],
      ["Expenses", "₹3,000.00", "25.00%"],
      ["Savings", "₹7,000.00", "38.89%"],
    ])
      await expect(
        table.getByRole("row", { name: new RegExp("^" + measure + " ₹") }),
      ).toContainText(amount + rate);
    await expect(
      table.getByRole("row", { name: /Savings rate/ }),
    ).toContainText("2.50 percentage points");
    await compared.screenshot({ path: shots + "/06-comparison-chart.png" });
    const contributor = await ask(
      page,
      "Which category contributed most to the increase?",
    );
    await expect(card(contributor).locator("dt").first()).toContainText(
      "Dining",
    );
    await expect(
      card(contributor).getByText("₹3,000.00", { exact: true }),
    ).toBeVisible();
  });
});

test("C · merchant and account resolution with ambiguity clarification", async ({
  page,
}) => {
  await withUser("wf-c", async (user) => {
    await ambiguityFixture(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    const merchant = await ask(
      page,
      "How much did I spend on Ola in June 2025?",
    );
    await expect(merchant.getByText("₹75.00", { exact: true })).toBeVisible();
    const account = await ask(
      page,
      "What is the balance of HDFC Travel in June 2025?",
    );
    await expect(account.getByText("₹425.00", { exact: true })).toBeVisible();
    const ambiguous = await ask(
      page,
      "What is the balance of HDFC in June 2025?",
    );
    const choices = ambiguous.getByRole("button", { name: /HDFC/ });
    await expect(choices).toHaveCount(2);
    await expect(ambiguous.locator(".companion-card")).toHaveCount(0);
    await choices.filter({ hasText: "HDFC Salary" }).click();
    await expect(last(page).getByText("₹600.00", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  });
});

test("D · saved conversation create, reload, reopen, rename, branch, regenerate, delete", async ({
  page,
}) => {
  await withUser("wf-d", async (user) => {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_history"]);
    await signIn(page, user);
    await newSaved(page);
    await ask(page, "What is my net worth in June 2025?");
    await page.reload();
    await page.getByRole("button", { name: "Load history" }).click();
    const open = page.getByRole("button", { name: /^Open .*·/ });
    await expect(open).toHaveCount(1);
    await open.click();
    await expect(
      log(page).getByText("₹82,000.00", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Rename conversation" }).click();
    await page.getByLabel("Conversation title").fill("June review");
    await page.getByRole("button", { name: "Save title" }).click();
    await expect(
      page.getByRole("button", { name: /Open June review/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Edit request" }).first().click();
    await ask(page, "How much did I spend in June 2025?");
    await expect(page.getByText(/New attempt with fresh evidence/)).toHaveCount(
      1,
    );
    await page
      .getByRole("button", { name: "Regenerate response" })
      .first()
      .click();
    await expect(
      page.getByRole("button", { name: "Regenerate response" }),
    ).toHaveCount(3, {
      timeout: 30_000,
    });
    await snap(page, shots + "/07-saved-history-regeneration.png");
    const owner = ownerId(user);
    expect(
      Number(
        sql(
          `select count(*) from finora.companion_turns where user_id='${owner}'`,
        ),
      ),
    ).toBe(3);
    await page
      .getByRole("button", { name: "Delete saved conversation" })
      .click();
    await expect(log(page)).toBeEmpty();
    expect(await user.get("/companion/conversations")).toEqual([]);
    expect(
      sql(
        `select count(*) from finora.companion_turns where user_id='${owner}'`,
      ),
    ).toBe("0");
  });
});

test("E · temporary mode keeps context without saving a conversation", async ({
  page,
}) => {
  await withUser("wf-e", async (user) => {
    await referenceC(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    await expect(page.getByText(/Temporary mode keeps context/)).toBeVisible();
    await ask(page, "Show expenses in May 2025");
    const followUp = await ask(page, "What about June 2025?");
    await expect(
      card(followUp).getByText("₹15,000.00", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(log(page)).toBeEmpty();
    const owner = ownerId(user);
    expect(
      sql(
        `select count(*) from finora.companion_conversations where user_id='${owner}'`,
      ),
    ).toBe("0");
    expect(
      sql(
        `select count(*) from finora.companion_turns where user_id='${owner}'`,
      ),
    ).toBe("0");
  });
});

test("F · an expired saved conversation cannot be reopened", async ({
  page,
}) => {
  await withUser("wf-f", async (user) => {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_history"]);
    await signIn(page, user);
    await newSaved(page);
    await ask(page, "What is my net worth in June 2025?");
    const [record] = (await user.get("/companion/conversations")) as {
      id: string;
    }[];
    // Controlled expiry fixture: move this synthetic conversation past its limit.
    sql(
      `update finora.companion_conversations set expires_at = now() - interval '1 minute' where id='${record.id}'`,
    );
    await expect(
      user.get("/companion/conversations/" + record.id),
    ).rejects.toThrow(/404|403/);
    expect(await user.get("/companion/conversations")).toEqual([]);
    await page.getByRole("button", { name: "Load history" }).click();
    await expect(page.getByRole("button", { name: /^Open .*·/ })).toHaveCount(
      0,
    );
  });
});

test("G · streaming reports validated progress and completes", async ({
  page,
}) => {
  await withUser("wf-g", async (user) => {
    await referenceA(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    let body = "";
    await page.route("**/api/companion", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      body = await response.text();
      await route.fulfill({ response, body });
    });
    const answer = await ask(page, "What is my net worth in June 2025?");
    const events = body
      .split("\n\n")
      .filter(Boolean)
      .map((part) => JSON.parse(part.slice(6)));
    expect(events.map((event) => event.stage ?? event.type)).toEqual([
      "accepted",
      "reading",
      "result",
    ]);
    const result = events.at(-1).reply;
    expect(JSON.stringify(result)).not.toContain("capabilityId");
    expect(result.evidence[0]).toMatchObject({
      metric: "Net worth",
      value: "82000.00",
      unit: "INR",
    });
    await expect(
      card(answer).getByText("₹82,000.00", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Financial response ready. Completed." }),
    ).toBeVisible();
    await snap(page, shots + "/08-streaming-complete.png");
  });
});

test("H · Stop cancels without late content or late saved response, then retry succeeds", async ({
  page,
}) => {
  await withUser("wf-h", async (user) => {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_history"]);
    await signIn(page, user);
    await newSaved(page);
    const hold = Promise.withResolvers<void>();
    await page.route("**/api/companion", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await hold.promise;
      await route.abort().catch(() => undefined);
    });
    await page
      .getByLabel("Your question")
      .fill("What is my net worth in June 2025?");
    const submitted = page.waitForRequest(
      (req) => req.method() === "POST" && req.url().endsWith("/api/companion"),
    );
    await page.getByRole("button", { name: "Send question" }).click();
    const { runId } = (await submitted).postDataJSON() as { runId: string };
    await expect(
      page.getByRole("status").filter({ hasText: /Request/ }),
    ).toBeVisible();
    await snap(page, shots + "/09-streaming-pending.png");
    const stopped = page.waitForResponse(
      (item) =>
        item.request().method() === "DELETE" &&
        new URL(item.url()).searchParams.get("id") === runId,
    );
    await page.getByRole("button", { name: "Stop response" }).click();
    expect((await stopped).ok()).toBeTruthy();
    await expect(
      page.getByRole("status").filter({ hasText: /stopped|Cancelled/ }),
    ).toBeVisible();
    await snap(page, shots + "/10-cancellation.png");
    hold.resolve();
    await page.unroute("**/api/companion");
    await page.waitForTimeout(1500);
    await expect(log(page)).toBeEmpty();
    const owner = ownerId(user);
    expect(
      sql(
        `select count(*) from finora.companion_turns where user_id='${owner}'`,
      ),
    ).toBe("0");
    const retry = await ask(page, "What is my net worth in June 2025?");
    await expect(
      card(retry).getByText("₹82,000.00", { exact: true }),
    ).toBeVisible();
  });
});

test("I · provider failure falls back to the deterministic ledger response", async ({
  page,
}) => {
  test.skip(
    process.env.FINORA_VERIFY_PROVIDER_FAILURE !== "1",
    "Runs against the stack started with an unreachable local provider.",
  );
  await withUser("wf-i", async (user) => {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_local_reasoning"]);
    await signIn(page, user);
    const hosts = new Set<string>();
    page.on("request", (item) => hosts.add(new URL(item.url()).hostname));
    const answer = await ask(page, "What is my net worth in June 2025?");
    await expect(
      card(answer).getByText("₹82,000.00", { exact: true }),
    ).toBeVisible();
    await expect(
      answer.getByText("Response mode · Deterministic ledger response"),
    ).toBeVisible();
    const open = await ask(
      page,
      "What portion of my earnings did I keep after costs?",
    );
    await expect(open).toContainText(
      /Try asking about your income, spending, savings or account balances|₹32,000.00/,
    );
    expect(
      [...hosts].every((host) => ["localhost", "127.0.0.1"].includes(host)),
    ).toBe(true);
    await snap(page, shots + "/11-provider-fallback.png");
  });
});

test("J · financial cards, spending breakdown, accessible chart data and evidence", async ({
  page,
}) => {
  await withUser("wf-j", async (user) => {
    await referenceB(user);
    await user.consent(companionConsents);
    await signIn(page, user);
    const summary = await ask(page, "Show my financial summary for July 2025");
    for (const value of ["₹40,000.00", "₹4,500.00", "₹35,500.00", "₹45,500.00"])
      await expect(
        card(summary).getByText(value, { exact: true }),
      ).toBeVisible();
    const categories = await ask(
      page,
      "Show spending by category in July 2025",
    );
    const breakdown = card(categories);
    await expect(breakdown).toHaveAttribute("data-card", "breakdown");
    const rows = breakdown.locator("dl > div");
    await expect(rows).toHaveCount(4);
    for (const [index, name, amount] of [
      [0, "Groceries", "₹1,500.00"],
      [1, "Shopping", "₹1,500.00"],
      [2, "Electricity", "₹1,000.00"],
      [3, "Transport", "₹500.00"],
    ] as const) {
      await expect(rows.nth(index)).toContainText(name);
      await expect(rows.nth(index)).toContainText(amount);
    }
    await expect(rows.nth(0)).toContainText("#1");
    await expect(rows.nth(1)).toContainText("#1");
    await expect(breakdown.getByText("Tied")).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("33.3%");
    const table = categories.locator("table");
    await expect(table.first()).toContainText("₹1,500.00");
    await categories.screenshot({ path: shots + "/12-spending-breakdown.png" });
    await categories.getByText("Evidence details", { exact: true }).click();
    await expect(
      categories.getByText("Groceries", { exact: true }).last(),
    ).toBeVisible();
    const cash = await ask(page, "What is my net cash movement in July 2025?");
    await expect(
      card(cash).getByText("₹35,500.00", { exact: true }).first(),
    ).toBeVisible();
    const quality = await ask(page, "Show my statement import status");
    await expect(card(quality)).toHaveAttribute("data-card", "quality");
    await expect(card(quality)).toContainText("No approved statement rows");
    await card(quality).screenshot({ path: shots + "/13-data-quality.png" });
  });
});

test("K · privacy mode hides transcript, amounts, chart data and accessible labels", async ({
  page,
}) => {
  await withUser("wf-k", async (user) => {
    await referenceB(user);
    await user.consent([...companionConsents, "companion_history"]);
    await signIn(page, user);
    await newSaved(page);
    await ask(page, "Show spending by category in July 2025");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(page.getByRole("log")).toHaveCount(0);
    const main = page.locator("main");
    const text = await main.innerText();
    expect(text).not.toMatch(/₹\s?[\d,]+/);
    expect(text).not.toContain("Groceries");
    expect(await page.locator("table").count()).toBe(0);
    const labels = await page
      .locator("[aria-label], [title], [alt]")
      .evaluateAll((nodes) =>
        nodes.map((node) =>
          ["aria-label", "title", "alt"]
            .map((name) => node.getAttribute(name) ?? "")
            .join(" "),
        ),
      );
    expect(labels.join(" ")).not.toMatch(
      /₹|1,500|Groceries|Financial conversation/,
    );
    await expect(page.getByRole("button", { name: /^Open .*·/ })).toHaveCount(
      0,
    );
    await snap(page, shots + "/14-privacy-mode.png");
    await page.getByRole("button", { name: "Privacy mode" }).click();
    await expect(log(page)).toBeVisible();
  });
});

test("L · mobile drawer, composer, keyboard, focus and themes", async ({
  page,
}) => {
  await withUser("wf-l", async (user) => {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_history"]);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, user);
    const toggle = page.getByRole("button", {
      name: "Show saved conversations",
    });
    await expect(toggle).toBeVisible();
    await expect(page.locator("#companion-history")).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#companion-history")).toBeVisible();
    const hide = page.getByRole("button", { name: "Hide saved conversations" });
    await expect(hide).toBeFocused();
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Show saved conversations" }),
    ).toBeFocused();
    await page.getByLabel("Your question").focus();
    await page.keyboard.type("What is my net worth in June 2025?");
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Send question" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      card(last(page)).getByText("₹82,000.00", { exact: true }),
    ).toBeVisible({
      timeout: 45_000,
    });
    const summary = last(page).getByText("Evidence details", { exact: true });
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(
      last(page)
        .getByText(/^Calculation · /)
        .first(),
    ).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(summary).toBeFocused();
    for (const width of [320, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (width === 320 || width === 1024)
        await page.screenshot({ path: `${shots}/15-layout-${width}.png` });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await snap(page, shots + "/16-mobile.png");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.getByRole("button", { name: "Switch colour theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const require = createRequire(__filename);
    const fromConfig = createRequire(require.resolve("eslint-config-next"));
    const fromPlugin = createRequire(
      fromConfig.resolve("eslint-plugin-jsx-a11y"),
    );
    await page.evaluate(
      readFileSync(fromPlugin.resolve("axe-core/axe.min.js"), "utf8"),
    );
    const violations = await page.evaluate(async () => {
      const axe = (
        window as unknown as {
          axe: {
            run(
              context: Element,
            ): Promise<{ violations: { id: string; impact: string }[] }>;
          };
        }
      ).axe;
      return (await axe.run(document.querySelector("main")!)).violations.map(
        ({ id, impact }) => ({ id, impact }),
      );
    });
    console.log(
      "Companion axe findings (dark, 1440):",
      JSON.stringify(violations),
    );
    expect(
      violations.filter(({ impact }) =>
        ["critical", "serious"].includes(impact),
      ),
    ).toEqual([]);
    await snap(page, shots + "/17-dark-mode.png");
    await page.getByRole("button", { name: "Switch colour theme" }).click();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-theme",
      "dark",
    );
  });
});

test("M · export saved history, delete conversation and account, verify cleanup", async ({
  page,
}) => {
  const user = await syntheticUser("wf-m");
  let removed = false;
  try {
    await referenceA(user);
    await user.consent([...companionConsents, "companion_history"]);
    await signIn(page, user);
    await newSaved(page);
    await ask(page, "What is my net worth in June 2025?");
    const exported = JSON.stringify(await user.get("/privacy/export"));
    expect(exported).toContain("82000.00");
    expect(exported).not.toContain("capabilityId");
    const owner = ownerId(user);
    expect(owner).toMatch(/^[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Load history" }).click();
    await page
      .getByRole("button", { name: "Delete saved conversation" })
      .click();
    await expect(page.getByRole("button", { name: /^Open .*·/ })).toHaveCount(
      0,
    );
    expect(
      sql(
        `select count(*) from finora.companion_conversations where user_id='${owner}'`,
      ),
    ).toBe("0");
    await user.remove();
    removed = true;
    expect(sql(`select count(*) from finora.users where id='${owner}'`)).toBe(
      "0",
    );
    for (const table of [
      "companion_turns",
      "companion_runs",
      "ledger_accounts",
      "journal_transactions",
      "ledger_entries",
    ])
      expect(
        sql(`select count(*) from finora.${table} where user_id='${owner}'`),
      ).toBe("0");
  } finally {
    if (!removed) await user.remove();
  }
});
