import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const supabase = new URL(process.env.SUPABASE_URL);
assert(
  ["127.0.0.1", "localhost"].includes(supabase.hostname),
  "Requires local Supabase.",
);
const auth = supabase.origin + "/auth/v1";
const localApi = new URL(
  process.env.FINORA_TEST_API_URL ?? "http://localhost:4000/api/v1",
);
assert(["127.0.0.1", "localhost"].includes(localApi.hostname));
const api = localApi.href.replace(/\/$/, "");
const admin = process.env.SUPABASE_SERVICE_ROLE_KEY;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
assert(admin && key, "Local authentication keys are required.");
const email = "finora-reference-" + randomUUID() + "@example.com";
const password = randomUUID() + randomUUID();
async function call(base, path, method, headers, body) {
  const r = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw Error(method + " " + path + " returned " + r.status);
  return r.json();
}
await call(
  auth,
  "/admin/users",
  "POST",
  { apikey: admin, authorization: "Bearer " + admin },
  {
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "Synthetic Reference" },
  },
);
const { access_token } = await call(
  auth,
  "/token?grant_type=password",
  "POST",
  { apikey: key },
  { email, password },
);
const headers = { authorization: "Bearer " + access_token };
const post = (path, data) =>
  call(
    api,
    path,
    "POST",
    { ...headers, "Idempotency-Key": randomUUID() },
    data,
  );
const get = (path) => call(api, path, "GET", headers);
const date = "2025-06-15";
try {
  const account = async (name, kind, opening = "0") =>
    (await post("/accounts", { name, kind, opening, openingDate: date })).id;
  const bank = await account("Reference Savings", "savings", "50000");
  const cash = await account("Reference Wallet", "cash");
  const card = await account("Reference Card", "credit_card");
  const loan = await account("Reference Loan", "personal_loan");
  const categories = await get("/categories");
  const category = (name) => categories.find((c) => c.name === name).id;
  const event = (kind, accountId, amount, extra = {}) =>
    post("/transactions", { date, kind, accountId, amount, ...extra });
  await event("income", bank, "40000", { categoryId: category("Salary") });
  const expense = await event("expense", bank, "5000");
  await post("/transfers", {
    date,
    accountId: bank,
    destinationId: cash,
    amount: "10000",
  });
  await event("card_purchase", card, "3000");
  await post("/liabilities/" + card + "/repayments", {
    date,
    accountId: bank,
    amount: "3000",
  });
  await event("loan_disbursement", loan, "100000", { destinationId: bank });
  await post("/liabilities/" + loan + "/repayments", {
    date,
    accountId: bank,
    amount: "5000",
    principal: "4000",
    interest: "1000",
  });
  await post("/transactions/" + expense.id + "/refunds", {
    date,
    amount: "1000",
  });
  const report = await get("/dashboard/overview?from=2025-06-01&to=2025-06-30");
  const balance = (id) => report.accounts.find((a) => a.id === id).balance;
  const expected = {
    bank: "168000.00",
    cash: "10000.00",
    card: "0.00",
    loan: "96000.00",
    assets: "178000.00",
    liabilities: "96000.00",
    netWorth: "82000.00",
    income: "40000.00",
    expenses: "8000.00",
    savings: "32000.00",
    savingsRate: "80.00",
    cashMovement: "128000.00",
  };
  const observed = {
    bank: balance(bank),
    cash: balance(cash),
    card: balance(card),
    loan: balance(loan),
    ...Object.fromEntries(
      Object.keys(expected)
        .slice(4)
        .map((k) => [k, report[k]]),
    ),
  };
  assert.deepEqual(observed, expected);
  const cents = (s) => {
    const [whole, frac = ""] = String(s).split(".");
    return BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"));
  };
  const ledgerBefore = (await get("/privacy/export")).finance.journals;
  if (process.env.FINORA_VERIFY_COMPANION === "1") {
    for (const type of ["companion_enabled", "companion_financial_context"])
      await call(api, "/privacy/consents/" + type, "PUT", headers, {
        granted: true,
      });
    const dateRange = { from: "2025-06-01", to: "2025-06-30" };
    if (process.env.FINORA_VERIFY_LOCAL_REASONING === "1") {
      const question = "What portion of my earnings did I keep after costs?";
      const interpret = () =>
        fetch(api + "/companion/interpret", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ question }),
          signal: AbortSignal.timeout(10000),
        });
      assert.equal((await interpret()).status, 403);
      const consentPath = "/privacy/consents/companion_local_reasoning";
      await call(api, consentPath, "PUT", headers, { granted: true });
      const choice = (await (await interpret()).json()).choice;
      assert.deepEqual(choice, { intent: "savings", period: "current" });
      const answer = await post("/companion/read", { ...choice, ...dateRange });
      assert.equal(
        answer.metrics.find(({ label }) => label === "Savings")?.value,
        "32000.00",
      );
      await call(api, consentPath, "PUT", headers, { granted: false });
      assert.equal((await interpret()).status, 403);
      console.log(
        "Live loopback Ollama interpreted a synthetic financial question and the signed savings tool returned exact ledger evidence.",
      );
    }
    const batch = await post("/companion/read-batch", {
      tools: [
        { intent: "netWorth", ...dateRange },
        { intent: "savings", ...dateRange },
      ],
    });
    const [netWorthEvidence] = batch.reports[0].evidence;
    assert.equal(netWorthEvidence.value, "82000.00");
    assert.equal(netWorthEvidence.unit, "INR");
    assert.deepEqual(netWorthEvidence.period, dateRange);
    assert.equal(netWorthEvidence.source, "FINORA posted ledger");
    assert(!Object.hasOwn(netWorthEvidence, "owner"));
    assert.equal(
      netWorthEvidence.requestId,
      batch.reports[1].evidence[0].requestId,
    );
    assert.notEqual(
      netWorthEvidence.capabilityId,
      batch.reports[1].evidence[0].capabilityId,
    );
    assert(Number.isFinite(Date.parse(netWorthEvidence.retrievedAt)));
    assert.deepEqual(
      batch.reports.map(({ tool }) => tool),
      ["netWorth", "savings"],
    );
    assert.equal(
      batch.reports[0].report.metrics.find(({ label }) => label === "Net worth")
        ?.value,
      "82000.00",
    );
    assert.equal(
      batch.reports[1].report.metrics.find(({ label }) => label === "Savings")
        ?.value,
      "32000.00",
    );
    console.log(
      "The bounded financial batch returned individually authorized net worth and savings evidence.",
    );
    const contextualComparison = await post("/companion/read", {
      intent: "comparison",
      from: "2025-06-16",
      to: "2025-06-30",
      compareFrom: "2025-06-01",
      compareTo: "2025-06-15",
    });
    assert.equal(
      contextualComparison.metrics.find(
        ({ label }) => label === "2025-06-01 to 2025-06-15",
      )?.value,
      "8000.00",
    );
    assert.equal(
      contextualComparison.metrics.find(
        ({ label }) => label === "Expenses change",
      )?.value,
      "-8000.00",
    );
    const history = await post("/companion/read-batch", {
      tools: [
        { intent: "accountHistory", entity: "Reference Savings", ...dateRange },
        { intent: "savingsHistory", ...dateRange },
        { intent: "interestPaid", ...dateRange },
      ],
    });
    assert.equal(history.reports[0].report.metrics.at(-1).value, "168000.00");
    assert.deepEqual(history.reports[1].report.metrics, [
      { label: "2025-06", value: "32000.00" },
    ]);
    assert.equal(history.reports[2].report.metrics[0].value, "1000.00");
    const recentExpenses = await post("/companion/read", {
      intent: "recentExpenses",
      ...dateRange,
    });
    assert.deepEqual(recentExpenses.metrics.map(({ value }) => value).sort(), [
      "3000.00",
      "5000.00",
    ]);
    const categoryChange = await post("/companion/read", {
      intent: "spendingChange",
      from: "2025-06-16",
      to: "2025-06-30",
      compareFrom: "2025-06-01",
      compareTo: "2025-06-15",
    });
    assert.equal(
      categoryChange.metrics.find(({ label }) => label === "Interest").value,
      "-1000.00",
    );
    const contribution = categoryChange.presentation.blocks.find(
      ({ type }) => type === "categoryContribution",
    );
    assert(
      contribution.evidenceIds.every((id) =>
        categoryChange.presentation.evidenceIds.includes(id),
      ),
    );
    assert.deepEqual(categoryChange.comparisonPeriod, {
      from: "2025-06-01",
      to: "2025-06-15",
    });
    const metrics = {};
    if (process.env.FINORA_VERIFY_LOCAL_MODEL === "1") {
      const query = { intent: "netWorth", ...dateRange };
      const before = await post("/companion/read", query);
      assert.equal(before.presentation.mode, "deterministic");
      await call(
        api,
        "/privacy/consents/companion_local_model",
        "PUT",
        headers,
        { granted: true },
      );
      const approved = await post("/companion/read", query);
      const expectedMode =
        process.env.FINORA_VERIFY_MODEL_FALLBACK === "1"
          ? "deterministic"
          : "ollama";
      assert.equal(approved.presentation.mode, expectedMode);
      if (expectedMode === "ollama") {
        assert(
          approved.presentation.evidenceIds.includes(
            approved.presentation.focusEvidenceId,
          ),
        );
      } else {
        assert.equal(approved.presentation.focusEvidenceId, undefined);
      }
      assert.deepEqual(approved.metrics, before.metrics);
      await call(
        api,
        "/privacy/consents/companion_local_model",
        "PUT",
        headers,
        { granted: false },
      );
      const revoked = await post("/companion/read", query);
      assert.equal(revoked.presentation.mode, "deterministic");
      assert.deepEqual(revoked.metrics, before.metrics);
      console.log(
        expectedMode === "ollama"
          ? "Verified live local Ollama evidence selection with a synthetic ledger, opt-in, and revocation."
          : "Unavailable local model fell back to deterministic presentation with exact ledger values.",
      );
    }
    for (const intent of [
      "accounts",
      "netWorth",
      "summary",
      "savings",
      "cashFlow",
    ]) {
      const answer = await post("/companion/read", { intent, ...dateRange });
      for (const item of answer.metrics) metrics[item.label] = item.value;
    }
    assert.deepEqual(
      {
        bank: metrics["Reference Savings"],
        cash: metrics["Reference Wallet"],
        card: metrics["Reference Card"],
        loan: metrics["Reference Loan"],
        assets: metrics.Assets,
        liabilities: metrics.Liabilities,
        netWorth: metrics["Net worth"],
        income: metrics.Income,
        expenses: metrics["Net expenses"],
        savings: metrics.Savings,
        savingsRate: metrics["Savings rate"],
        cashMovement: metrics["Net cash movement"],
      },
      expected,
    );
    console.log(
      "Companion read-only output matched the twelve original reference values.",
    );
  }
  const { finance } = await get("/privacy/export");
  let debit = 0n,
    credit = 0n,
    entries = 0;
  assert.equal(finance.journals.length, 9);
  assert.deepEqual(finance.journals, ledgerBefore);
  console.log(
    "Companion reads preserved all original journal and ledger entry contents.",
  );
  for (const j of finance.journals) {
    let d = 0n,
      c = 0n;
    assert.equal(j.currency, "INR");
    assert.equal(j.sealed, true);
    for (const e of j.entries) {
      assert.equal(e.currency, "INR");
      assert(cents(e.amount) > 0n);
      if (e.direction === "debit") d += cents(e.amount);
      else {
        assert.equal(e.direction, "credit");
        c += cents(e.amount);
      }
      entries++;
    }
    assert.equal(d, c, j.kind);
    debit += d;
    credit += c;
  }
  console.log(
    JSON.stringify(
      {
        expected,
        observed,
        reconciliation: {
          journals: 9,
          entries,
          debitPaise: String(debit),
          creditPaise: String(credit),
          differencePaise: String(debit - credit),
        },
      },
      null,
      2,
    ),
  );
  if (process.env.FINORA_VERIFY_COMPANION === "1") {
    const dateRange = { from: "2025-06-01", to: "2025-06-30" };
    await account("Reference Savings", "cash");
    const choices = await post("/companion/read", {
      intent: "accountEntity",
      entity: "Reference Savings",
      ...dateRange,
    });
    assert.deepEqual(choices.metrics, []);
    assert.equal(choices.clarification.choices.length, 2);
    const selected = await post("/companion/read", {
      intent: "accountEntity",
      entity: "Reference Savings as savings",
      ...dateRange,
    });
    assert.deepEqual(selected.metrics, [
      { label: "Reference Savings", value: "168000.00" },
    ]);
    await event("expense", bank, "100", {
      categoryId: category("Groceries"),
      merchant: "Groceries",
    });
    const spending = (entity) =>
      post("/companion/read", {
        intent: "spendingEntity",
        entity,
        ...dateRange,
      });
    const ambiguous = await spending("Groceries");
    assert.deepEqual(ambiguous.metrics, []);
    assert.equal(ambiguous.clarification.choices.length, 2);
    assert.deepEqual((await spending("Groceries as merchant")).metrics, [
      { label: "Groceries · Merchant", value: "100.00" },
    ]);
    assert.deepEqual((await spending("Groceries as category")).metrics, [
      { label: "Groceries · Category", value: "100.00" },
    ]);
    await event("expense", bank, "75", { merchant: "Corner Market West" });
    const alias = await spending("Corner Market");
    assert.deepEqual(alias.metrics, []);
    assert.equal(alias.clarification.choices.length, 1);
    assert.match(
      alias.clarification.choices[0],
      /Corner Market West as merchant/,
    );
    assert.deepEqual(
      (await spending("Corner Market West as merchant")).metrics,
      [{ label: "Corner Market West · Merchant", value: "75.00" }],
    );
    const rule = await post("/categorisation-rules", {
      merchantPattern: "Market West",
      categoryId: category("Groceries"),
      priority: 20,
    });
    assert(rule.id);
    const ruleAlias = await spending("Market West");
    assert.deepEqual(ruleAlias.metrics, []);
    assert.match(
      ruleAlias.clarification.choices[0],
      /Corner Market West as merchant/,
    );
    console.log(
      "Verified account-name and merchant/category clarification with authorized synthetic entities.",
    );
  }
  if (process.env.FINORA_VERIFY_CONVERSATION_LIFECYCLE === "1") {
    assert(
      ["localhost", "127.0.0.1"].includes(
        new URL(process.env.DATABASE_URL).hostname,
      ),
      "History fixture requires local PostgreSQL.",
    );
    const require = createRequire(
      new URL("../apps/api/package.json", import.meta.url),
    );
    const { PrismaClient } = require("@prisma/client");
    const temporaryDb = new PrismaClient();
    try {
      const synthetic = await temporaryDb.user.findUniqueOrThrow({
        where: { email },
        select: { id: true },
      });
      assert.equal(
        await temporaryDb.companionConversation.count({
          where: { userId: synthetic.id },
        }),
        0,
      );
      assert.equal(
        await temporaryDb.companionTurn.count({
          where: { userId: synthetic.id },
        }),
        0,
      );
    } finally {
      await temporaryDb.$disconnect();
    }

    await call(api, "/privacy/consents/companion_history", "PUT", headers, {
      granted: true,
    });
    const created = await post("/companion/conversations");
    const path = "/companion/conversations/" + created.id;
    const title = "<strong>My synthetic evidence</strong>";
    assert.equal(
      (await call(api, path, "PATCH", headers, { title })).title,
      title,
    );
    const query = {
      intent: "netWorth",
      from: "2025-06-01",
      to: "2025-06-30",
      conversationId: created.id,
    };
    const first = await post("/companion/read", {
      ...query,
      requestKey: randomUUID(),
    });
    assert.equal(first.metrics[0].value, "81825.00");

    await event("expense", bank, "25");
    const ledgerBefore = (await get("/privacy/export")).finance.journals;
    const attempt = { requestKey: randomUUID(), runId: randomUUID() };
    const endpoint = path + "/turns/" + first.turnId + "/regenerate";
    const fresh = await post(endpoint, attempt);
    assert.equal(fresh.metrics[0].value, "81800.00");
    assert.equal(fresh.parentTurnId, first.turnId);
    assert.notEqual(fresh.turnId, first.turnId);
    const retry = await post(endpoint, { ...attempt, runId: randomUUID() });
    assert.deepEqual(retry, fresh);
    const edit = await post("/companion/read", {
      ...query,
      intent: "expenses",
      parentTurnId: first.turnId,
      requestKey: randomUUID(),
    });
    assert.equal(edit.parentTurnId, first.turnId);
    assert.equal(edit.metrics[0].value, "8200.00");

    const firstPage = await get(path + "?limit=1");
    assert.equal(firstPage.nextOffset, 1);
    assert.equal(firstPage.turns[0].result.metrics[0].value, "81825.00");
    assert.equal(
      (await get(path + "?offset=1&limit=1")).turns[0].id,
      fresh.turnId,
    );
    const exported = await get("/privacy/export");
    const saved = exported.companionConversations.find(
      ({ id }) => id === created.id,
    );
    assert.equal(saved.turns.length, 3);
    for (const turn of saved.turns) {
      assert(!Object.hasOwn(turn, "requestKey"));
      assert(!Object.hasOwn(turn.canonicalQuery, "runId"));
      assert(!Object.hasOwn(turn.canonicalQuery, "question"));
    }
    assert.deepEqual(exported.finance.journals, ledgerBefore);

    const db = new PrismaClient();
    try {
      await db.companionConversation.update({
        where: { id: created.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
    } finally {
      await db.$disconnect();
    }
    assert(
      (await get("/companion/conversations")).every(
        ({ id }) => id !== created.id,
      ),
    );
    const expired = await fetch(api + path, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(expired.status, 404);
    assert(
      (await get("/privacy/export")).companionConversations.every(
        ({ id }) => id !== created.id,
      ),
    );
    assert.equal((await call(api, path, "DELETE", headers)).deleted, true);
    console.log(
      "Conversation creation, rename, pagination, regeneration, branching, expiry and export verified.",
    );
  }
} finally {
  const result = await post("/privacy/account-deletion", {
    confirmation: "DELETE",
  });
  assert.equal(result.status, "deleted");
  console.log("Synthetic account deleted.");
}
