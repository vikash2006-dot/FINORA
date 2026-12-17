// Synthetic Phase 7 demo data for browser workflows and screenshots. Every
// figure is posted through the real ledger API for a disposable synthetic user;
// nothing is written to the database directly.
import { randomUUID } from "node:crypto";
import { throttled } from "./companion-fixtures.mjs";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
export function monthOffset(offset, base = today()) {
  const [y, m] = base.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
}
const day = (month, d) => month + "-" + String(d).padStart(2, "0");

async function send(user, method, path, body) {
  // The same key on every retry, so a rate-limited write is never applied twice.
  const key = randomUUID();
  const response = await throttled(() =>
    fetch(user.api + path, {
      method,
      signal: AbortSignal.timeout(30000),
      headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": key },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  if (response.status >= 300) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

/**
 * Six months of income and spending, five subscriptions (one with a price
 * rise), a budget, an emergency goal with a reservation, and no debt.
 * Options: { intelligence: false } skips detection, insights, Pulse and reports.
 */
export async function phase7Demo(user, { intelligence = true } = {}) {
  const categories = await user.get("/categories");
  const category = async (name, classification = "expense") => {
    const found = categories.find((item) => item.name === name && item.classification === classification);
    if (found) return found.id;
    const created = await send(user, "POST", "/categories", { name, classification });
    categories.push(created);
    return created.id;
  };
  const salary = categories.find((item) => item.name === "Salary").id;
  const months = [-6, -5, -4, -3, -2, -1].map((offset) => monthOffset(offset));
  const bank = (await send(user, "POST", "/accounts", { name: "Demo Bank", kind: "savings", opening: "150000", openingDate: day(months[0], 1) })).id;
  const groceries = await category("Groceries");
  const transport = await category("Transport");
  const entertainment = await category("Entertainment");
  const shopping = await category("Shopping");
  const txn = (body) => send(user, "POST", "/transactions", body);
  for (const [index, month] of months.entries()) {
    await txn({ kind: "income", accountId: bank, categoryId: salary, amount: "85000", date: day(month, 1) });
    await txn({ kind: "expense", accountId: bank, categoryId: groceries, amount: String(9000 + index * 400), date: day(month, 6), merchant: "Fresh Basket" });
    await txn({ kind: "expense", accountId: bank, categoryId: transport, amount: "3200", date: day(month, 9), merchant: "Metro Card" });
    await txn({ kind: "expense", accountId: bank, categoryId: shopping, amount: ["6500", "2300", "8900", "1400", "7600", "21500"][index], date: day(month, [18, 4, 27, 11, 22, 25][index]), merchant: ["City Mall", "Book Nook", "City Mall", "Gift Corner", "Shoe Lab", "City Mall"][index] });
    await txn({ kind: "expense", accountId: bank, categoryId: entertainment, amount: index < 3 ? "499" : "649", date: day(month, 3), merchant: "Netflix" });
    await txn({ kind: "expense", accountId: bank, categoryId: entertainment, amount: "119", date: day(month, 12), merchant: "Spotify" });
    await txn({ kind: "expense", accountId: bank, categoryId: entertainment, amount: "299", date: day(month, 15), merchant: "Hotstar" });
    if (index % 3 === 0) await txn({ kind: "expense", accountId: bank, categoryId: await category("Health"), amount: "4500", date: day(month, 20), merchant: "Cult Fit" });
  }
  // This month's subscription payments already due, so the next estimated
  // renewal always falls within the coming 30 days whatever today's date is.
  const now = today();
  const thisMonth = now.slice(0, 7);
  for (const [merchant, amount, date] of [["Netflix", "649", 3], ["Spotify", "119", 12], ["Hotstar", "299", 15]])
    if (date < Number(now.slice(8, 10))) await txn({ kind: "expense", accountId: bank, categoryId: entertainment, amount, date: day(thisMonth, date), merchant });
  await send(user, "POST", "/budgets", {
    name: "Monthly plan",
    recurrence: "monthly",
    month: months[5],
    overall: "45000",
    categories: [
      { categoryId: groceries, limit: "12000" },
      { categoryId: shopping, limit: "10000" },
      { categoryId: entertainment, limit: "2000" },
    ],
  });
  const goal = await send(user, "POST", "/goals", { name: "Emergency fund", category: "emergency", priority: "high", emergency: { essentialMonthly: "30000", coverageMonths: 6, source: "entered" } });
  await send(user, "POST", `/goals/${goal.id}/allocations`, { accountId: bank, amount: "120000" });
  const preferences = await user.get("/intelligence/preferences");
  await send(user, "PATCH", "/intelligence/preferences", { expectedRevision: preferences.revision, confirmNoDebt: true });
  if (intelligence) {
    await send(user, "POST", "/recurring/detect", {});
    const list = await user.get("/recurring");
    for (const item of list.items.filter((entry) => /netflix|spotify|hotstar/i.test(entry.displayName)))
      await send(user, "PATCH", `/recurring/${item.id}`, { expectedRevision: item.revision, action: "confirm" });
    await send(user, "POST", "/insights/generate", { force: true });
    await send(user, "POST", "/pulse/assessments", {});
    await send(user, "POST", "/reports", { kind: "monthly" });
    await send(user, "POST", "/reports", { kind: "monthly", month: months[4] });
  }
  return { bank, goal: goal.id, months };
}
