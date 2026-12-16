import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

const supabase = new URL(process.env.SUPABASE_URL);
assert(
  ["127.0.0.1", "localhost"].includes(supabase.hostname),
  "Requires local Supabase.",
);
const endpoint = new URL(
  process.env.FINORA_TEST_API_URL ?? "http://localhost:4000/api/v1",
);
assert(
  ["127.0.0.1", "localhost"].includes(endpoint.hostname),
  "Requires a local FINORA API.",
);
const api = endpoint.href.replace(/\/$/, "");
const admin = process.env.SUPABASE_SERVICE_ROLE_KEY;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
assert(admin && key, "Local authentication keys are required.");
async function request(base, path, method, headers, data, status) {
  const result = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  assert.equal(
    result.status,
    status ?? (method === "POST" ? 201 : 200),
    `${method} ${path} returned ${result.status}`,
  );
  return result.json();
}
async function createIdentity() {
  const email = `finora-import-${randomUUID()}@example.com`;
  const password = randomUUID() + randomUUID();
  await request(
    supabase.origin,
    "/auth/v1/admin/users",
    "POST",
    { apikey: admin, authorization: "Bearer " + admin },
    {
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Synthetic Import" },
    },
    200,
  );
  const auth = await request(
    supabase.origin,
    "/auth/v1/token?grant_type=password",
    "POST",
    { apikey: key },
    { email, password },
    200,
  );
  return { authorization: "Bearer " + auth.access_token };
}
const auth = await createIdentity();
const other = await createIdentity();
const get = (path, authn = auth, status) =>
  request(api, path, "GET", authn, undefined, status);
const post = (path, data, k = randomUUID(), status) =>
  request(api, path, "POST", { ...auth, "Idempotency-Key": k }, data, status);
const patch = (path, data) => request(api, path, "PATCH", auth, data);
const data = await readFile(
  new URL("../apps/web/public/templates/finora-statement.csv", import.meta.url),
);
const account = async (name, kind, opening) =>
  (await post("/accounts", { name, kind, opening, openingDate: "2026-12-01" }))
    .id;
async function verifyReliability() {
  const day = "2026-12-10";
  const rowCsv = async (accountId, name, day, description, debit, credit) => {
    const job = await post("/imports", {
      accountId,
      name,
      content: Buffer.from(
        [
          "Date,Description,Debit,Credit",
          [day, description, debit, credit].join(","),
        ].join("\n"),
      ).toString("base64"),
    });
    const path = "/imports/" + job.id;
    return { path, detail: await get(path) };
  };
  const approve = async (item, fields) =>
    patch(item.path + "/transactions/" + item.detail.rows[0].id, {
      revision: item.detail.revision,
      ...fields,
    });
  const confirm = (
    item,
    revision,
    expected = 201,
    key = randomUUID(),
    previewToken,
  ) =>
    post(
      item.path + "/confirm",
      {
        revision,
        confirmed: true,
        acknowledge: true,
        ...(previewToken ? { previewToken } : {}),
      },
      key,
      expected,
    );
  const current = async (accountId) =>
    (await get("/accounts/" + accountId)).balance;
  const bank = await account("Link fixture bank", "savings", "10000");
  const manual = await post("/transactions", {
    accountId: bank,
    kind: "expense",
    amount: "500",
    date: day,
    merchant: "Swiggy",
  });
  const duplicate = await rowCsv(
    bank,
    "link.csv",
    "2026-12-11",
    "UPI/SWIGGY/ORDER PAYMENT",
    "500",
    "",
  );
  assert.equal(duplicate.detail.rows[0].candidate.journalId, manual.id);
  assert.equal(duplicate.detail.rows[0].candidate.kind, "fuzzy_merchant");
  const link = await approve(duplicate, {
    decision: "linked",
    linkedJournalId: manual.id,
  });
  const preview = await get(duplicate.path + "/confirmation-preview");
  assert.equal(preview.projection.changes.netWorth, "0.00");
  const linked = await confirm(
    duplicate,
    link.revision,
    201,
    randomUUID(),
    preview.token,
  );
  assert.equal(linked.posted, 0);
  assert.equal(linked.linked, 1);
  assert.equal(await current(bank), "9500.00");
  const linkJob = await get(duplicate.path);
  await post(duplicate.path + "/reverse", {
    revision: linkJob.revision,
    confirmed: true,
  });
  assert.equal(await current(bank), "9500.00");
  const repeat = await rowCsv(
    bank,
    "repeat.csv",
    day,
    "Swiggy second receipt",
    "500",
    "",
  );
  const repeatApproval = await approve(repeat, {
    decision: "approved",
    duplicateOverride: true,
  });
  await confirm(repeat, repeatApproval.revision);
  assert.equal(await current(bank), "9000.00");

  const pair = async (
    kind,
    firstKind,
    amount,
    sourceName,
    targetName,
    name,
    mode = "source-first",
  ) => {
    const source = await account(sourceName, "savings", "20000");
    const target = await account(
      targetName,
      firstKind,
      firstKind === "credit_card" ? "0" : "5000",
    );
    if (firstKind === "credit_card")
      await post("/transactions", {
        accountId: target,
        kind: "card_purchase",
        amount,
        date: day,
      });
    const debitUpload = () =>
      rowCsv(source, name + "-debit.csv", day, name, amount, "");
    const creditUpload = () =>
      rowCsv(target, name + "-credit.csv", day, name, "", amount);
    if (mode === "pre-existing") {
      const manualTransfer = await post("/transactions", {
        kind,
        accountId: source,
        destinationId: target,
        amount,
        date: day,
      });
      for (const side of [await debitUpload(), await creditUpload()]) {
        assert.equal(
          side.detail.rows[0].candidate.journalId,
          manualTransfer.id,
        );
        const approved = await approve(side, {
          decision: "linked",
          linkedJournalId: manualTransfer.id,
        });
        assert.equal((await confirm(side, approved.revision)).posted, 0);
      }
      assert.equal(
        (await get("/transactions/" + manualTransfer.id)).statementProvenance
          .length,
        2,
      );
      return [await current(source), await current(target)];
    }
    let debit;
    let credit;
    if (mode === "destination-first") {
      credit = await creditUpload();
      debit = await debitUpload();
    } else {
      debit = await debitUpload();
      credit = await creditUpload();
    }
    const debitApproval = await approve(debit, {
      decision: "approved",
      kind,
      destinationId: target,
    });
    const creditApproval = await approve(credit, {
      decision: "approved",
      kind,
      destinationId: source,
    });
    let unresolved = credit;
    if (mode === "concurrent") {
      const attempts = await Promise.all(
        [
          [debit, debitApproval],
          [credit, creditApproval],
        ].map(async ([record, approval]) =>
          fetch(api + record.path + "/confirm", {
            method: "POST",
            signal: AbortSignal.timeout(20_000),
            headers: {
              ...auth,
              "Content-Type": "application/json",
              "Idempotency-Key": randomUUID(),
            },
            body: JSON.stringify({
              revision: approval.revision,
              confirmed: true,
              acknowledge: true,
            }),
          }),
        ),
      );
      assert.deepEqual(
        attempts.map((attempt) => attempt.status).sort(),
        [201, 409],
      );
      unresolved = attempts[0].status === 409 ? debit : credit;
    } else if (mode === "destination-first") {
      await confirm(credit, creditApproval.revision);
      await confirm(debit, debitApproval.revision, 409);
      unresolved = debit;
    } else {
      await confirm(debit, debitApproval.revision);
      await confirm(credit, creditApproval.revision, 409);
    }
    unresolved.detail = await get(unresolved.path);
    const match = unresolved.detail.rows[0].candidate;
    assert.equal(match.kind, "counterpart_movement");
    const resolved = await approve(unresolved, {
      decision: "linked",
      linkedJournalId: match.journalId,
    });
    assert.equal((await confirm(unresolved, resolved.revision)).posted, 0);
    assert.equal(
      (await get("/transactions/" + match.journalId)).statementProvenance
        .length,
      2,
    );
    return [await current(source), await current(target)];
  };
  assert.deepEqual(
    await pair(
      "transfer",
      "savings",
      "5000",
      "Transfer source",
      "Transfer destination",
      "Transfer",
      "concurrent",
    ),
    ["15000.00", "10000.00"],
  );
  for (const mode of ["destination-first", "pre-existing"])
    assert.deepEqual(
      await pair(
        "transfer",
        "savings",
        "5000",
        `Bank A ${mode}`,
        `Bank B ${mode}`,
        "Transfer",
        mode,
      ),
      ["15000.00", "10000.00"],
    );
  assert.deepEqual(
    await pair(
      "card_repayment",
      "credit_card",
      "3000",
      "Repayment bank",
      "Repayment card",
      "Card repayment",
    ),
    ["17000.00", "0.00"],
  );

  const lines = Array.from({ length: 120 }, (_, i) =>
    [
      new Date(Date.UTC(2026, 11, 1) - (119 - i) * 86400000)
        .toISOString()
        .slice(0, 10),
      "Expense" + i,
      "10.00",
      "",
    ].join(","),
  );
  const batchBank = await post("/accounts", {
    name: "Batch reference",
    kind: "savings",
    opening: "10000",
    openingDate: "2026-08-01",
  });
  const upload = await post("/imports", {
    accountId: batchBank.id,
    name: "batch.csv",
    content: Buffer.from(
      ["Date,Description,Debit,Credit", ...lines].join("\n"),
    ).toString("base64"),
  });
  const path = "/imports/" + upload.id;
  let revision = upload.revision;
  for (let page = 1; page <= 5; page++) {
    const detail = await get(path + "?page=" + page);
    const updated = await post(path + "/transactions/bulk-review", {
      revision,
      ids: detail.rows.map((row) => row.id),
      decision: "approved",
    });
    revision = updated.revision;
  }
  const item = { path };
  const firstKey = randomUUID();
  const checkCompanion = process.env.FINORA_VERIFY_COMPANION_PARTIAL === "1";
  const metric = async (intent, label, range = {}) => {
    const reply = await post("/companion/read", { intent, ...range });
    return reply.metrics.find((item) => item.label === label)?.value;
  };
  const range = {
    from: lines[0].split(",")[0],
    to: lines.at(-1).split(",")[0],
  };
  const paise = (amount) => BigInt(amount.replace(".", ""));
  let originalPosted = 0,
    originalExpenses = 0n;
  if (checkCompanion) {
    for (const name of ["companion_enabled", "companion_financial_context"])
      await request(api, "/privacy/consents/" + name, "PUT", auth, {
        granted: true,
      });
    const quality = await post("/companion/read", { intent: "quality" });
    originalPosted = quality.rows.posted;
    assert.equal(quality.rows.approvedUnposted, 120);
    if (process.env.FINORA_VERIFY_EVIDENCE_COVERAGE === "1") {
      const unposted = quality.evidence.find(
        ({ metric }) => metric === "Approved unposted rows",
      );
      assert.equal(unposted.value, "120");
      assert.equal(unposted.unit, "rows");
      assert.equal(unposted.source, "Statement imports");
      assert(
        quality.presentation.blocks
          .find(({ type }) => type === "dataQuality")
          .evidenceIds.includes(unposted.id),
      );
    }
    originalExpenses = paise(await metric("expenses", "Net expenses", range));
  }
  const previewStart = performance.now();
  const batchPreview = await get(path + "/confirmation-preview");
  const previewMs = Math.round(performance.now() - previewStart);
  assert.equal(batchPreview.projection.transactions, 50);
  assert.equal(batchPreview.projection.closing, "9500.00");
  const postStart = performance.now();
  const first = await confirm(
    item,
    revision,
    201,
    firstKey,
    batchPreview.token,
  );
  const postingMs = Math.round(performance.now() - postStart);
  assert.equal(first.posted, 50);
  assert.equal(first.remaining, 70);
  assert.deepEqual(
    await confirm(item, revision, 201, firstKey, batchPreview.token),
    first,
  );
  assert.equal(await current(batchBank.id), "9500.00");
  if (checkCompanion) {
    const quality = await post("/companion/read", { intent: "quality" });
    assert.equal(quality.rows.posted, originalPosted + 50);
    assert.equal(quality.rows.approvedUnposted, 70);
    assert.equal(await metric("accounts", "Batch reference", range), "9500.00");
    assert.equal(
      paise(await metric("expenses", "Net expenses", range)) - originalExpenses,
      50_000n,
    );
  }

  const conflictDate = lines[51].split(",")[0];
  const conflict = await post("/transactions", {
    accountId: batchBank.id,
    kind: "expense",
    amount: "10",
    date: conflictDate,
    merchant: "Expense51",
  });
  revision = (await get(path)).revision;
  await confirm(item, revision, 409);
  assert.equal((await get(path)).posted, 50);
  assert.equal((await get(path)).state, "posting");
  await post("/transactions/" + conflict.id + "/void", {});
  assert.equal(await current(batchBank.id), "9500.00");
  assert.equal((await confirm(item, revision)).remaining, 20);
  assert.equal(await current(batchBank.id), "9000.00");
  revision = (await get(path)).revision;
  const lastKey = randomUUID();
  const final = await confirm(item, revision, 201, lastKey);
  assert.equal(final.complete, true);
  assert.deepEqual(await confirm(item, revision, 201, lastKey), final);
  assert.equal((await get(path)).posted, 120);
  assert.equal(await current(batchBank.id), "8800.00");
  if (checkCompanion) {
    const quality = await post("/companion/read", { intent: "quality" });
    assert.equal(quality.rows.posted, originalPosted + 120);
    assert.equal(quality.rows.approvedUnposted, 0);
    assert.equal(await metric("accounts", "Batch reference", range), "8800.00");
    assert.equal(
      paise(await metric("expenses", "Net expenses", range)) - originalExpenses,
      120_000n,
    );
    await request(
      api,
      "/privacy/consents/companion_financial_context",
      "PUT",
      auth,
      { granted: false },
    );
    console.log(
      "Companion partial-import reference passed. Financial reads reflected committed rows only.",
    );
  }

  console.log(
    JSON.stringify({
      sample: "50-row batch",
      previewMs,
      postingAndRevalidationMs: postingMs,
    }),
  );
  console.log(
    "Phase 4.1 linking, transfer and repayment matching, preview and interrupted multi-batch recovery passed.",
  );
}
try {
  const bank = await account("Reference bank", "savings", "10000");
  const cash = await account("Reference wallet", "cash", "0");
  const upload = {
    accountId: bank,
    name: "reference.csv",
    content: data.toString("base64"),
  };
  const item = await post("/imports", upload);
  assert.equal(item.state, "review");
  const path = "/imports/" + item.id;
  await get(path, other, 404);
  let job = await get(path);
  assert.equal(job.total, 7);
  assert.deepEqual(job.metadata.reconciliation, {
    opening: "10000.00",
    closing: "42500.00",
    debits: "8000.00",
    credits: "40500.00",
    expectedClosing: "42500.00",
    difference: "0.00",
    mismatches: 0,
    status: "balanced",
  });
  const summary = () =>
    get("/dashboard/overview?from=2026-12-01&to=2026-12-07");
  assert.equal((await summary()).netWorth, "10000.00");
  const row = (description) =>
    job.rows.find((entry) => entry.payload.source.description === description)
      .id;
  if (process.env.FINORA_VERIFY_ENTRY_GATES === "1") {
    for (const suffix of [
      "/status",
      "/transactions",
      "/duplicates",
      "/reconciliation",
      "/confirmation-preview",
      "/reversal-preview",
    ])
      await get(path + suffix, other, 404);
    for (const [suffix, method, body] of [
      ["/transactions/" + job.rows[0].id, "PATCH", { decision: "approved" }],
      [
        "/transactions/" + job.rows[0].id,
        "PATCH",
        { decision: "linked", linkedJournalId: randomUUID() },
      ],
      ["/confirm", "POST", { confirmed: true }],
      ["/reverse", "POST", { confirmed: true }],
      ["/document", "DELETE", {}],
    ])
      await request(
        api,
        path + suffix,
        method,
        { ...other, "Idempotency-Key": randomUUID() },
        { revision: job.revision, ...body },
        404,
      );
    const draft = await get(path + "/confirmation-preview");
    assert.equal(draft.projection, null);
    assert.equal(draft.counts.pending, 7);
    assert.equal(draft.ledger.closing, "10000.00");
    assert.equal((await get(path)).revision, job.revision);
    console.log(
      "Entry gates: cross-owner route matrix and draft financial boundaries passed.",
    );
  }
  const refund = row("Shopping refund"),
    shopping = row("Shopping"),
    transfer = row("Transfer to cash");
  let changed = await post(path + "/transactions/bulk-review", {
    revision: job.revision,
    ids: job.rows.map((row) => row.id),
    decision: "approved",
  });
  // A late invalid refund forces rollback after earlier rows have been attempted.
  changed = await patch(path + "/transactions/" + transfer, {
    revision: changed.revision,
    decision: "approved",
    kind: "transfer",
    destinationId: cash,
  });
  await post(
    path + "/confirm",
    { revision: changed.revision, confirmed: true },
    randomUUID(),
    409,
  );
  assert.equal((await summary()).netWorth, "10000.00");
  assert.equal((await get(path)).rows.filter((row) => row.journalId).length, 0);
  changed = await patch(path + "/transactions/" + refund, {
    revision: changed.revision,
    decision: "approved",
    kind: "refund",
    originalRowId: shopping,
  });
  if (process.env.FINORA_VERIFY_ENTRY_GATES === "1") {
    const preview = await get(path + "/confirmation-preview");
    assert.equal(preview.ledger.opening, "0.00");
    assert.equal(preview.ledger.closing, "10000.00");
    assert.equal(preview.ledger.openingDifference, "-10000.00");
    assert.equal(preview.projection.closing, "42500.00");
    assert.equal(preview.projection.closingDifference, "0.00");
    assert.equal((await summary()).netWorth, "10000.00");
    console.log(
      "Entry gates: source, ledger and projected balances stayed separate.",
    );
  }
  const stamp = randomUUID(),
    confirmation = { revision: changed.revision, confirmed: true };
  const [one, two] = await Promise.all([
    post(path + "/confirm", confirmation, stamp),
    post(path + "/confirm", confirmation, stamp),
  ]);
  assert.deepEqual(one, two);
  assert.equal(one.posted, 7);
  await post(
    path + "/confirm",
    { ...confirmation, acknowledge: true },
    stamp,
    409,
  );
  const results = await summary();
  assert.equal(
    results.accounts.find((account) => account.id === bank).balance,
    "42500.00",
  );
  assert.equal(
    results.accounts.find((account) => account.id === cash).balance,
    "3000.00",
  );
  for (const [key, value] of Object.entries({
    assets: "45500.00",
    liabilities: "0.00",
    netWorth: "45500.00",
    income: "40000.00",
    expenses: "4500.00",
    savings: "35500.00",
    savingsRate: "88.75",
    cashMovement: "35500.00",
  }))
    assert.equal(results[key], value, key);
  if (process.env.FINORA_VERIFY_COMPANION === "1") {
    const query = { intent: "netWorth", period: "current" };
    await request(api, "/companion/read", "POST", {}, query, 401);
    await post("/companion/read", query, randomUUID(), 403);
    for (const name of ["companion_enabled", "companion_financial_context"])
      await request(api, "/privacy/consents/" + name, "PUT", auth, {
        granted: true,
      });
    if (process.env.FINORA_VERIFY_COMPANION_EDUCATION === "1") {
      const publicTopic = { topic: "interest" };
      await post("/companion/education", publicTopic, randomUUID(), 403);
      await request(
        api,
        "/privacy/consents/companion_external_education",
        "PUT",
        auth,
        { granted: true },
      );
      const education = await post("/companion/education", publicTopic);
      assert.equal(
        education.provider,
        process.env.FINORA_EXPECT_EDUCATION_PROVIDER ?? "deterministic",
      );
      assert(["definition", "walkthrough"].includes(education.presentation));
      await post(
        "/companion/education",
        { ...publicTopic, question: "Personal test input" },
        randomUUID(),
        400,
      );
      await request(
        api,
        "/privacy/consents/companion_external_education",
        "PUT",
        auth,
        { granted: false },
      );
      await post("/companion/education", publicTopic, randomUUID(), 403);
      console.log(
        "Provider education opt-in, allowlisted payload and revocation passed.",
      );
    }
    if (process.env.FINORA_VERIFY_COMPANION_ENTITIES === "1") {
      const getMetric = async (intent, entity) =>
        (await post("/companion/read", { intent, entity })).metrics;
      assert.deepEqual(await getMetric("spendingEntity", " groceries "), [
        { label: "Groceries · Merchant", value: "1500.00" },
      ]);
      assert.deepEqual(await getMetric("accountEntity", "REFERENCE BANK"), [
        { label: "Reference bank", value: "42500.00" },
      ]);
      assert.deepEqual(
        await getMetric("spendingEntity", "Unrecorded company"),
        [],
      );
      assert.deepEqual(
        (await post("/companion/read", { intent: "creditUtilization" }))
          .metrics,
        [],
      );
      console.log(
        "Companion exact merchant and account resolution and unavailable credit data passed.",
      );
    }
    const measured = performance.now();
    const reply = await post("/companion/read", query);
    const elapsedMs = Math.round(performance.now() - measured);
    if (process.env.FINORA_VERIFY_SIGNED_COMPANION === "1")
      assert.equal(reply.presentation.renderedBy, "private_service");
    assert.equal(
      reply.metrics.find((metric) => metric.label === "Net worth").value,
      "45500.00",
    );
    assert.equal(
      (await post("/companion/read", { intent: "savings" })).metrics.find(
        (metric) => metric.unit === "percent",
      ).value,
      "88.75",
    );
    if (process.env.FINORA_VERIFY_COMPANION_COMPARISON === "1") {
      const comparisonOwner = await createIdentity();
      const comparisonPost = (path, data) =>
        request(
          api,
          path,
          "POST",
          {
            ...comparisonOwner,
            "Idempotency-Key": randomUUID(),
          },
          data,
        );
      try {
        for (const name of ["companion_enabled", "companion_financial_context"])
          await request(
            api,
            "/privacy/consents/" + name,
            "PUT",
            comparisonOwner,
            { granted: true },
          );
        const comparisonAccount = await comparisonPost("/accounts", {
          name: "Synthetic monthly comparison",
          kind: "savings",
          opening: "0",
          openingDate: "2025-05-01",
        });
        for (const [date, income, expense] of [
          ["2025-05-15", "30000", "12000"],
          ["2025-06-15", "40000", "15000"],
        ]) {
          await comparisonPost("/transactions", {
            date,
            accountId: comparisonAccount.id,
            kind: "income",
            amount: income,
          });
          await comparisonPost("/transactions", {
            date,
            accountId: comparisonAccount.id,
            kind: "expense",
            amount: expense,
          });
        }
        const comparison = await comparisonPost("/companion/read", {
          intent: "comparison",
          from: "2025-06-01",
          to: "2025-06-30",
        });
        const observed = Object.fromEntries(
          comparison.metrics.map(({ label, value, unit }) => [
            label,
            [value, unit ?? null],
          ]),
        );
        for (const [label, expected] of Object.entries({
          "Income change": ["10000.00", null],
          "Income change rate": ["33.33", "percent"],
          "Expenses change": ["3000.00", null],
          "Expenses change rate": ["25.00", "percent"],
          "Savings change": ["7000.00", null],
          "Savings change rate": ["38.89", "percent"],
          "Savings rate change": ["2.50", "percentage_points"],
        }))
          assert.deepEqual(observed[label], expected, label);
        console.log(
          "Companion comparison verified rupee deltas, percentages and percentage points separately.",
        );
      } finally {
        await comparisonPost("/privacy/account-deletion", {
          confirmation: "DELETE",
        });
      }
    }
    await request(api, "/companion/read", "POST", other, query, 403);
    await post(
      "/companion/read",
      { ...query, userId: randomUUID() },
      randomUUID(),
      400,
    );
    await post("/companion/read", { intent: "delete" }, randomUUID(), 400);
    if (process.env.FINORA_VERIFY_COMPANION_HISTORY === "1") {
      assert.equal((await get("/companion/conversations")).length, 0);
      await request(api, "/privacy/consents/companion_history", "PUT", auth, {
        granted: true,
      });
      const input = { ...query, requestKey: randomUUID() };
      const first = await post("/companion/read", input);
      const replay = await post("/companion/read", input);
      assert(first.conversationId);
      assert.deepEqual(first, replay);
      const conversationPath =
        "/companion/conversations/" + first.conversationId;
      assert.equal((await get(conversationPath)).turns.length, 1);
      await request(api, "/privacy/consents/companion_history", "PUT", other, {
        granted: true,
      });
      for (const name of ["companion_enabled", "companion_financial_context"])
        await request(api, "/privacy/consents/" + name, "PUT", other, {
          granted: true,
        });
      await get(conversationPath, other, 404);
      await request(api, conversationPath, "DELETE", other, undefined, 404);
      assert.equal(
        (await get("/privacy/export")).companionConversations.length,
        1,
      );
      await request(api, "/privacy/consents/companion_history", "PUT", auth, {
        granted: false,
      });
      assert.equal(
        (await get("/privacy/export")).companionConversations.length,
        0,
      );
      await post("/companion/read", input, randomUUID(), 403);
      console.log(
        "Companion history replay, owner isolation, export, and revocation verified.",
      );
    }
    await request(
      api,
      "/privacy/consents/companion_financial_context",
      "PUT",
      auth,
      { granted: false },
    );
    await post("/companion/read", query, randomUUID(), 403);
    console.log(
      JSON.stringify({
        sample: "Companion deterministic net worth HTTP read",
        elapsedMs,
      }),
    );
  }
  assert.equal((await post("/imports", upload)).duplicateDocument, true);
  assert.deepEqual(await summary(), results);
  const pdf = await readFile(
    new URL("../services/ai/tests/fixtures/reference.pdf", import.meta.url),
  );
  const overlap = await post("/imports", {
    accountId: bank,
    name: "reference.pdf",
    content: pdf.toString("base64"),
  });
  const overlapJob = await get("/imports/" + overlap.id);
  assert.equal(overlapJob.metadata.parser, "pdf-generic-v1");
  assert.equal(overlapJob.total, 7);
  assert(
    overlapJob.rows.every(
      (line) =>
        line.candidate?.kind === "previous_import" &&
        typeof line.candidate.journalId === "string",
    ),
  );
  await post("/imports/" + overlap.id + "/cancel", {
    revision: overlapJob.revision,
  });
  const remap = await post("/imports", {
    accountId: bank,
    name: "remap.csv",
    content: Buffer.from(
      "Booked,Memo,Signed\n2026-12-10,Manual mapping,1.00\n",
    ).toString("base64"),
  });
  assert.equal(remap.state, "needs_mapping");
  const mapped = await post("/imports/" + remap.id + "/mapping", {
    revision: remap.revision,
    mapping: { date: 0, description: 1, amount: 2 },
  });
  assert.equal(mapped.state, "review");
  await post("/imports/" + remap.id + "/cancel", {
    revision: mapped.revision,
  });
  assert.deepEqual(await summary(), results);
  job = await get(path);
  assert.equal(job.retained, false);
  const snapshot = await get("/privacy/export");
  assert.equal(
    snapshot.finance.journals.filter(
      (journal) => journal.source === "statement_import",
    ).length,
    7,
  );
  assert(!Object.hasOwn(snapshot.imports[0], "document"));
  for (const journal of snapshot.finance.journals) {
    const signed = journal.entries.reduce((total, entry) => {
      const [whole, frac = ""] = entry.amount.split(".");
      return (
        total +
        (BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"))) *
          (entry.direction === "debit" ? 1n : -1n)
      );
    }, 0n);
    assert.equal(signed, 0n);
  }
  await post(path + "/reverse", { revision: job.revision, confirmed: true });
  assert.equal((await summary()).netWorth, "10000.00");
  console.log(
    "Reference passed: 7 rows, ₹42,500 bank, ₹3,000 cash, ₹45,500 net worth, ₹40,000 income, ₹4,500 expenses, ₹35,500 savings, 88.75% savings rate, and zero ledger imbalance.",
  );
  console.log(
    "Cross-owner access, rollback, concurrent idempotency, duplicate re-import, PDF overlap, manual mapping, export, source purge, and reversal passed.",
  );
  if (process.env.FINORA_VERIFY_RELIABILITY === "1") await verifyReliability();
  if (process.env.FINORA_VERIFY_CATEGORIES === "1") {
    const create = (name) =>
      post("/categories", { name, classification: "expense" });
    const low = await create("Gate low priority");
    const high = await create("Gate high priority");
    for (const [category, priority] of [
      [low, 10],
      [high, 20],
    ])
      await post("/categorisation-rules", {
        merchantPattern: " groceries ",
        categoryId: category.id,
        priority,
      });
    const category = { merchant: "GROCERIES", classification: "expense" };
    assert.equal((await post("/categories/suggest", category)).id, high.id);
    assert.notEqual(
      (await request(api, "/categories/suggest", "POST", other, category)).id,
      high.id,
    );
    for (const [filename, content] of [
      ["categories.csv", data],
      ["categories.pdf", pdf],
    ]) {
      const target = await account(filename, "savings", "10000");
      const importJob = await post("/imports", {
        accountId: target,
        name: filename,
        content: content.toString("base64"),
      });
      const path = "/imports/" + importJob.id;
      const review = await get(path);
      const groceries = review.rows.find(
        (row) => row.payload.source.description === "Groceries",
      );
      assert.equal(groceries.suggestedCategory, high.name);
      const excluded = await post(path + "/transactions/bulk-review", {
        revision: review.revision,
        ids: review.rows
          .filter((row) => row.id !== groceries.id)
          .map((row) => row.id),
        decision: "rejected",
      });
      const approved = await patch(path + "/transactions/" + groceries.id, {
        revision: excluded.revision,
        decision: "approved",
        categoryId: low.id,
      });
      await post(path + "/confirm", {
        revision: approved.revision,
        confirmed: true,
      });
      const posted = (await get(path)).rows.find(
        (row) => row.id === groceries.id,
      );
      assert.equal(
        (await get("/transactions/" + posted.journalId)).categoryId,
        low.id,
      );
    }
    await post("/categories/" + high.id + "/archive", {});
    assert.equal((await post("/categories/suggest", category)).id, low.id);
    console.log(
      "Entry gates: rule priority, isolation, archived exclusion and explicit overrides in CSV and PDF passed.",
    );
  }

  if (process.env.FINORA_VERIFY_OCR_PDF) {
    const scan = await readFile(process.env.FINORA_VERIFY_OCR_PDF);
    const created = await post("/imports", {
      accountId: bank,
      name: "synthetic-scan.pdf",
      content: scan.toString("base64"),
    });
    const draft = "/imports/" + created.id;
    const extracted = await get(draft);
    assert.equal(
      extracted.metadata.parser,
      "pdf-ocr-generic-v1",
      `OCR ended in ${extracted.state} with ${extracted.failure ?? "no failure code"}`,
    );
    assert.equal(extracted.total, 7);
    assert.equal(typeof extracted.metadata.ocrConfidence, "number");
    const row = extracted.rows[0];
    assert.equal(typeof row.payload.source.ocrFields.date, "number");
    await post(
      draft + "/transactions/bulk-review",
      {
        ids: [row.id],
        revision: extracted.revision,
        decision: "approved",
      },
      randomUUID(),
      409,
    );
    await request(
      api,
      draft + "/transactions/" + row.id,
      "PATCH",
      auth,
      {
        revision: extracted.revision,
        decision: "approved",
      },
      409,
    );
    const checked = await patch(draft + "/transactions/" + row.id, {
      revision: extracted.revision,
      decision: "approved",
      verifiedExtraction: true,
    });
    if (process.env.FINORA_VERIFY_CATEGORIES === "1") {
      const fallback = await post("/categories", {
        name: "OCR fallback",
        classification: "expense",
      });
      const priority = await post("/categories", {
        name: "OCR priority",
        classification: "expense",
      });
      const outsider = await request(api, "/categories", "POST", other, {
        name: "Other owner OCR category",
        classification: "expense",
      });
      for (const [category, priorityValue] of [
        [fallback, 51],
        [priority, 70],
      ])
        await post("/categorisation-rules", {
          merchantPattern: "groceries",
          categoryId: category.id,
          priority: priorityValue,
        });
      const updated = await get(draft);
      const groceries = updated.rows.find(
        (row) => row.payload.source.description === "Groceries",
      );
      assert.equal(groceries.suggestedCategory, priority.name);
      await post("/categories/" + priority.id + "/archive", {});
      assert.equal(
        (await get(draft)).rows.find((row) => row.id === groceries.id)
          .suggestedCategory,
        fallback.name,
      );
      let changed = await patch(draft + "/transactions/" + groceries.id, {
        revision: checked.revision,
        decision: "pending",
        correction: { description: "Unknown Synthetic OCR Merchant" },
      });
      assert.notEqual(
        (await get(draft)).rows.find((row) => row.id === groceries.id)
          .suggestedCategory,
        fallback.name,
      );
      changed = await post(draft + "/transactions/bulk-review", {
        revision: changed.revision,
        decision: "rejected",
        ids: updated.rows
          .filter((row) => row.id !== groceries.id)
          .map((row) => row.id),
      });
      changed = await patch(draft + "/transactions/" + groceries.id, {
        revision: changed.revision,
        decision: "approved",
        verifiedExtraction: true,
        categoryId: outsider.id,
      });
      await post(
        draft + "/confirm",
        { revision: changed.revision, confirmed: true },
        randomUUID(),
        404,
      );
      changed = await patch(draft + "/transactions/" + groceries.id, {
        revision: changed.revision,
        decision: "approved",
        verifiedExtraction: true,
        categoryId: fallback.id,
        correction: { description: "Unknown Synthetic OCR Merchant" },
      });
      await post(draft + "/confirm", {
        revision: changed.revision,
        confirmed: true,
      });
      const posted = (await get(draft)).rows.find(
        (row) => row.id === groceries.id,
      );
      assert.equal(
        (await get("/transactions/" + posted.journalId)).categoryId,
        fallback.id,
      );
      console.log(
        "OCR merchant rules, archive exclusions, corrections, explicit overrides and foreign categories verified.",
      );
    } else {
      await post(draft + "/cancel", { revision: checked.revision });
    }
    console.log(
      "OCR field signals, mandatory individual review and cancellation passed.",
    );
  }
} finally {
  await Promise.all(
    [auth, other].map((owner) =>
      request(api, "/privacy/account-deletion", "POST", owner, {
        confirmation: "DELETE",
      }),
    ),
  );
}
