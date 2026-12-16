import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const supabase = new URL(process.env.SUPABASE_URL);
const database = new URL(process.env.DATABASE_URL);
for (const url of [supabase, database])
  assert(
    ["localhost", "127.0.0.1"].includes(url.hostname),
    "Run only against local services.",
  );
const require = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
const location = await mkdtemp(join(tmpdir(), "finora-recovery-"));
const socketPath = join(location, "worker.sock");
const port = process.env.FINORA_RECOVERY_TEST_PORT ?? "4500";
const api = "http://127.0.0.1:" + port + "/api/v1";
const workers = new Set();
let held;
let apiProcess;
const worker = createServer({ allowHalfOpen: true }, (socket) => {
  workers.add(socket);
  socket.on("close", () => workers.delete(socket));
  socket.on("error", () => {});
  let fixture = "";
  socket.on("data", (data) => {
    fixture += data.toString("utf8");
  });
  socket.on("end", () => {
    const row = {
      position: 2,
      date: "2025-08-02",
      description: "Synthetic recovery",
      direction: "credit",
      amount: "3.00",
      balance: "13.00",
      reference: null,
    };
    const finish = () =>
      socket.end(
        JSON.stringify({
          state: "review",
          columns: ["Date", "Description", "Credit"],
          rows: fixture.includes("Active batch marker")
            ? [
                row,
                {
                  ...row,
                  position: 3,
                  date: "2025-08-03",
                  description: "Second entry",
                  amount: "4.00",
                  balance: "17.00",
                },
              ]
            : [row],
          warnings: [],
          invalidRows: 0,
          opening: "10.00",
          closing: fixture.includes("Active batch marker") ? "17.00" : "13.00",
          parser: "csv-generic-v1",
        }),
      );
    if (held === undefined) held = finish;
    else finish();
  });
});
worker.listen(socketPath);
await once(worker, "listening");

async function poll(predicate) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await predicate().catch(() => null);
    if (result) return result;
    await setTimeout(100);
  }
  assert.fail("Expected lifecycle state did not appear.");
}
async function start() {
  apiProcess = spawn(process.execPath, ["apps/api/dist/main.js"], {
    env: {
      ...process.env,
      NODE_ENV: "development",
      API_PORT: port,
      FINORA_IMPORT_WORKER_SOCKET: socketPath,
      FINORA_IMPORT_BATCH_SIZE: "1",
    },
    stdio: "ignore",
  });
  await poll(async () => (await fetch(api + "/health/ready")).ok);
}
async function stop() {
  if (!apiProcess || apiProcess.exitCode !== null) return;
  apiProcess.kill("SIGKILL");
  await once(apiProcess, "exit");
}
async function request(base, path, method, headers, body) {
  return fetch(base + path, {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  });
}
const admin = process.env.SUPABASE_SERVICE_ROLE_KEY;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
assert(admin && key);
const accounts = [];
async function identity() {
  const email = `finora-recovery-${randomUUID()}@example.com`;
  const password = randomUUID() + "V9!";
  const adminHeaders = { apikey: admin, authorization: "Bearer " + admin };
  const created = await request(
    supabase.origin,
    "/auth/v1/admin/users",
    "POST",
    adminHeaders,
    {
      email,
      password,
      email_confirm: true,
    },
  );
  assert.equal(created.status, 200);
  const session = await request(
    supabase.origin,
    "/auth/v1/token?grant_type=password",
    "POST",
    {
      apikey: key,
    },
    { email, password },
  );
  const headers = {
    authorization: "Bearer " + (await session.json()).access_token,
  };
  accounts.push(headers);
  const response = await request(
    api,
    "/accounts",
    "POST",
    {
      ...headers,
      "Idempotency-Key": randomUUID(),
    },
    {
      name: "Synthetic recovery",
      kind: "savings",
      opening: "10.00",
      openingDate: "2025-08-01",
    },
  );
  assert.equal(response.status, 201);
  return { headers, id: (await response.json()).id };
}
function upload(account, description = "Synthetic recovery") {
  return request(api, "/imports", "POST", account.headers, {
    accountId: account.id,
    name: "synthetic-recovery.csv",
    content: Buffer.from(
      `Date,Description,Credit\n2025-08-02,${description},3.00\n`,
    ).toString("base64"),
  }).catch(() => null);
}
async function processing(account) {
  await poll(async () => held);
  const list = await request(api, "/imports", "GET", account.headers);
  assert.equal(list.status, 200);
  const [job] = await list.json();
  assert.equal(job.state, "processing");
  return job;
}
try {
  await start();
  const deleting = await identity();
  const interrupted = upload(deleting);
  const active = await processing(deleting);
  const deletion = await request(
    api,
    "/privacy/account-deletion",
    "POST",
    deleting.headers,
    {
      confirmation: "DELETE",
    },
  );
  assert.equal(deletion.status, 201);
  held();
  held = undefined;
  const rejected = await interrupted;
  assert(rejected && !rejected.ok);
  assert.equal(await db.statementImport.count({ where: { id: active.id } }), 0);
  assert.equal(
    await db.statementRow.count({ where: { importId: active.id } }),
    0,
  );

  const restarting = await identity();
  const disconnected = upload(restarting);
  const stale = await processing(restarting);
  await stop();
  assert.equal(await disconnected, null);
  held = null;
  await db.statementImport.update({
    where: { id: stale.id },
    data: { updatedAt: new Date(Date.now() - 30_000) },
  });
  await start();
  await poll(
    async () =>
      (await db.statementImport.findUnique({ where: { id: stale.id } }))
        ?.state === "review",
  );
  assert.equal(
    await db.statementRow.count({ where: { importId: stale.id } }),
    1,
  );
  await stop();
  await db.statementImport.update({
    where: { id: stale.id },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  await start();
  await poll(
    async () =>
      (await db.statementImport.findUnique({ where: { id: stale.id } }))
        ?.document === null,
  );
  assert.equal(
    await db.statementRow.count({ where: { importId: stale.id } }),
    1,
  );
  console.log(
    "Deletion during active extraction, automatic restart recovery and expiry purge passed.",
  );
  for (const activeBatch of [false, true]) {
    const fixture = await identity();
    const uploaded = await upload(fixture, "Active batch marker");
    assert.equal(uploaded.status, 201);
    const item = await uploaded.json();
    const path = "/imports/" + item.id;
    const details = await (
      await request(api, path, "GET", fixture.headers)
    ).json();
    const approved = await request(
      api,
      path + "/transactions/bulk-review",
      "POST",
      fixture.headers,
      {
        ids: details.rows.map((row) => row.id),
        revision: details.revision,
        decision: "approved",
      },
    );
    assert.equal(approved.status, 201);
    const confirm = (revision, stamp) =>
      request(
        api,
        path + "/confirm",
        "POST",
        {
          ...fixture.headers,
          "Idempotency-Key": stamp,
        },
        { revision, confirmed: true },
      );
    const revision = (await approved.json()).revision;
    const first = await confirm(revision, randomUUID());
    assert.equal(first.status, 201);
    assert.equal((await first.json()).remaining, 1);
    const progress = await (
      await request(api, path, "GET", fixture.headers)
    ).json();
    assert.equal(progress.state, "posting");
    assert.equal(progress.posted, 1);
    const owner = await db.ledgerAccount.findUniqueOrThrow({
      where: { id: fixture.id },
      select: { userId: true },
    });
    const stamp = randomUUID();
    const remove = () =>
      request(api, "/privacy/account-deletion", "POST", fixture.headers, {
        confirmation: "DELETE",
      });
    if (activeBatch) {
      const locked = Promise.withResolvers();
      const release = Promise.withResolvers();
      const blockade = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM ledger_accounts WHERE id = ${fixture.id}::uuid FOR UPDATE`;
          locked.resolve();
          await release.promise;
        },
        { timeout: 8_000 },
      );
      await locked.promise;
      const posting = confirm(progress.revision, stamp);
      let deleting;
      try {
        await poll(async () => {
          try {
            await db.$queryRaw`SELECT id FROM users WHERE id = ${owner.userId}::uuid FOR UPDATE NOWAIT`;
            return false;
          } catch (error) {
            if (error.meta?.code === "55P03") return true;
            throw error;
          }
        });
        deleting = remove();
      } finally {
        release.resolve();
        await blockade;
      }
      assert.equal((await posting).status, 201);
      assert.equal((await deleting).status, 201);
    } else {
      assert.equal((await remove()).status, 201);
    }
    assert.equal((await confirm(progress.revision, stamp)).ok, false);
    assert.equal(
      await db.statementRow.count({ where: { importId: item.id } }),
      0,
    );
    assert.equal(await db.statementImport.count({ where: { id: item.id } }), 0);
    assert.equal(
      await db.financialJournal.count({ where: { userId: owner.userId } }),
      0,
    );
  }
  console.log(
    "Deletion during active posting, while awaiting batch continuation, and replay after deletion passed.",
  );
} finally {
  for (const headers of accounts)
    await request(api, "/privacy/account-deletion", "POST", headers, {
      confirmation: "DELETE",
    }).catch(() => {});
  await stop();
  for (const connection of workers) connection.destroy();
  await new Promise((done) => worker.close(done));
  await db.$disconnect();
  await rm(location, { recursive: true, force: true });
}
