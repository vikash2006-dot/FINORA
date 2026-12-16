import Link from "next/link";
import { notFound } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { inr, type Account, type Category } from "@/lib/finance";
import { PrivateRegion, PrivateValue } from "@/components/workspace/privacy";
import { ImportForm, UploadStatement } from "./editor";

type Summary = {
  id: string;
  name: string;
  format: string;
  state: string;
  revision: number;
  failure: string | null;
  expiresAt: string;
  createdAt: string;
};
type Row = {
  id: string;
  position: number;
  decision: string;
  suggestedCategory?: string | null;
  journalId: string | null;
  linkedJournalId?: string | null;
  linkActive?: boolean | null;
  candidate: {
    kind: string;
    journalId: string | null;
    score: number;
    reasons: string[];
    conflicts: string[];
  } | null;
  payload: {
    source: {
      date: string;
      description: string;
      amount: string;
      direction: string;
      balance: string | null;
      reference: string | null;
      ocrFields?: Record<string, number | null>;
    };
    review: Record<string, string> & {
      correction?: {
        date?: string;
        amount?: string;
        direction?: string;
        description?: string;
      };
    };
  };
};
type Detail = Summary & {
  rows: Row[];
  page: number;
  total: number;
  posted: number;
  batchLimit: number;
  decisions: Record<string, number>;
  accountName: string | null;
  accountKind: string | null;
  retained?: boolean;
  metadata: {
    parser?: string;
    ocrConfidence?: number | null;
    period?: { from: string; to: string };
    columns?: string[];
    warnings?: { position: number; code: string }[];
    reconciliation?: {
      status: string;
      opening: string | null;
      closing: string | null;
      debits: string;
      credits: string;
      expectedClosing: string | null;
      difference: string | null;
      mismatches: number;
    };
  };
};
type Preview = {
  counts: {
    pending: number;
    newTransactions: number;
    linked: number;
    excluded: number;
    skipped: number;
  };
  ledger: {
    opening: string;
    closing: string;
    openingDifference: string | null;
    closingDifference: string | null;
  };
  projection: {
    closing: string;
    closingDifference: string | null;
    transactions: number;
    changes: Record<string, string>;
  } | null;
  token: string | null;
};
const impactLabels: Record<string, string> = {
  assets: "Assets",
  liabilities: "Liabilities",
  netWorth: "Net worth",
  income: "Income",
  expenses: "Net expenses",
  savings: "Savings",
  cashMovement: "Cash movement",
};
const statuses: Record<string, string> = {
  uploaded: "Uploaded",
  processing: "Processing",
  needs_mapping: "Map columns",
  failed: "Needs attention",
  review: "Ready for review",
  posted: "Posted",
  posting: "Partially posted",
  cancelled: "Cancelled",
  reversed: "Reversed",
};
const messages: Record<string, string> = {
  password_required: "This PDF needs a password. Enter it to retry extraction.",
  incorrect_password: "The PDF password was rejected. Check it and retry.",
  text_layer_required:
    "This PDF has no text layer. Export a CSV or select a text-searchable statement.",
  invalid_document:
    "FINORA could not extract this document. Check its format or use CSV.",
  no_transactions: "No supported transaction rows were found.",
  worker_limit: "The extractor reached its processing limit.",
  ocr_unavailable: "Local rasterization and OCR tools are unavailable.",
  ocr_failed:
    "Local OCR could not read this scan. Upload a CSV or searchable PDF.",
  encrypted_scan_unsupported:
    "Upload an authorized decrypted copy or a CSV to process this scanned statement.",
  worker_busy: "The parser is busy. Retry shortly.",
  unsupported_pdf_features:
    "The PDF includes features the statement extractor does not accept.",
  review_row_limit:
    "The statement exceeds the 1,000-row review limit. Use a smaller source file.",
};
const kinds = [
  ["income", "Income"],
  ["expense", "Expense"],
  ["transfer", "Transfer"],
  ["refund", "Refund"],
  ["card_purchase", "Card purchase"],
  ["card_repayment", "Card repayment"],
  ["loan_disbursement", "Loan disbursement"],
  ["loan_repayment", "Loan repayment"],
];
export async function ImportsScreen({ page = 1 }: { page?: number }) {
  const [jobs, accounts] = await Promise.all([
    api<Summary[]>(`/imports?page=${page}`),
    api<Account[]>("/accounts"),
  ]);
  return (
    <div className="finance-stack">
      <header>
        <h1>Statement imports</h1>
        <p className="muted">
          Upload an INR statement, review each row and confirm the approved
          entries.
        </p>
      </header>
      <PrivateRegion>
        <section className="panel finance-panel">
          <h2>Upload a statement</h2>
          <p className="muted">
            CSV or supported text PDF, up to 2 MB. Raw files are encrypted while
            retained and are removed on posting or after the retention period.
          </p>
          <UploadStatement
            accounts={accounts.filter(
              (item) =>
                !item.archivedAt &&
                (item.classification === "asset" ||
                  item.kind === "credit_card"),
            )}
          />
          <a href="/templates/finora-statement.csv" download>
            Download the synthetic CSV template
          </a>
        </section>
        <section className="panel finance-panel">
          <h2>Import history</h2>
          {jobs.length ? (
            <ul className="finance-items">
              {jobs.map((job) => (
                <li key={job.id}>
                  <Link href={`/dashboard/imports/${job.id}`}>
                    <span className="record-name">
                      <strong>{job.name}</strong>
                      <small>
                        {job.createdAt.slice(0, 10)} ·{" "}
                        {job.format.toUpperCase()}
                      </small>
                    </span>
                    <strong>{statuses[job.state] ?? job.state}</strong>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">Uploaded statements will appear here.</p>
          )}
          <div className="button-row">
            {page > 1 && <Link href={`?page=${page - 1}`}>Previous page</Link>}
            {jobs.length === 25 && (
              <Link href={`?page=${page + 1}`}>Next page</Link>
            )}
          </div>
        </section>
      </PrivateRegion>
    </div>
  );
}
export async function ImportDetail({ id, page }: { id: string; page: number }) {
  const base = `/imports/${id}`;
  const job = await api<Detail>(`${base}?page=${page}`).catch((error) => {
    if (error instanceof ApiError && [400, 404].includes(error.status))
      notFound();
    throw error;
  });
  const [accounts, categories] =
    job.state === "review"
      ? await Promise.all([
          api<Account[]>("/accounts"),
          api<Category[]>("/categories"),
        ])
      : [[], []];
  const canPost = ["review", "posting"].includes(job.state);
  const preview = canPost
    ? await api<Preview>(base + "/confirmation-preview").catch(() => null)
    : null;
  const rec = job.metadata.reconciliation;
  return (
    <div className="finance-stack">
      <Link href="/dashboard/imports">← Statement imports</Link>
      <h1>Import details</h1>
      <PrivateRegion>
        <section className="panel finance-panel">
          <h2>{job.name}</h2>
          <p>
            {statuses[job.state] ?? job.state} ·{" "}
            {job.accountName ?? "Account unavailable"}
          </p>
          <p className="muted">
            {job.format.toUpperCase()}
            {job.metadata.parser ? ` · ${job.metadata.parser}` : ""} ·{" "}
            {job.total} extracted rows
          </p>
          {job.metadata.period && (
            <p className="muted">
              Statement dates: {job.metadata.period.from} to{" "}
              {job.metadata.period.to}
            </p>
          )}
          <p className="muted">
            {job.decisions.approved ?? 0} approved ·{" "}
            {job.decisions.rejected ?? 0} rejected · {job.posted} posted
          </p>
          {job.metadata.parser?.startsWith("pdf-ocr") && (
            <p role="status" className="notice">
              Verify each date, amount and direction against the original scan.
              {job.metadata.ocrConfidence != null &&
                ` Lowest OCR word confidence: ${job.metadata.ocrConfidence}/100.`}
            </p>
          )}
          {job.failure && (
            <p className="error" role="alert">
              {messages[job.failure] ??
                "Processing failed. Review the file and retry or upload a CSV."}
            </p>
          )}
          {job.state === "processing" && (
            <p role="status">
              Extraction is in progress. Refresh this page to check its status.
            </p>
          )}
          {["failed", "processing", "uploaded"].includes(job.state) && (
            <ImportForm
              path={base + "/retry"}
              revision={job.revision}
              label="Retry extraction"
            />
          )}
          {["password_required", "incorrect_password"].includes(
            job.failure ?? "",
          ) && (
            <ImportForm
              path={base + "/password"}
              revision={job.revision}
              label="Unlock and extract"
            >
              <label className="field">
                Statement password
                <input
                  name="password"
                  type="password"
                  autoComplete="off"
                  required
                  maxLength={128}
                />
              </label>
            </ImportForm>
          )}
          {job.state === "needs_mapping" && (
            <ImportForm
              path={base + "/mapping"}
              revision={job.revision}
              kind="mapping"
              label="Apply mapping"
            >
              <div className="form-grid">
                {[
                  "date",
                  "description",
                  "debit",
                  "credit",
                  "amount",
                  "direction",
                  "balance",
                  "reference",
                ].map((field) => (
                  <label className="field" key={field}>
                    {field}
                    <select
                      name={field}
                      defaultValue=""
                      required={["date", "description"].includes(field)}
                    >
                      <option value="">Unmapped</option>
                      {job.metadata.columns?.map((column, i) => (
                        <option value={i} key={i}>
                          {column}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </ImportForm>
          )}
          <div className="button-row">
            {[
              "uploaded",
              "processing",
              "failed",
              "needs_mapping",
              "review",
            ].includes(job.state) && (
              <ImportForm
                path={base + "/cancel"}
                revision={job.revision}
                label="Cancel import"
              />
            )}
            {job.retained && job.state !== "processing" && (
              <ImportForm
                path={base + "/document"}
                method="DELETE"
                revision={job.revision}
                label="Delete source document"
              />
            )}
          </div>
        </section>
        {rec && (
          <section className="panel finance-panel">
            <h2>Statement reconciliation</h2>
            <p className="muted">
              Statement arithmetic · {rec.status} · {rec.mismatches} running
              balance mismatches
            </p>
            <ul className="demo-list">
              {[
                ["Opening", rec.opening],
                ["Debits", rec.debits],
                ["Credits", rec.credits],
                ["Expected closing", rec.expectedClosing],
                ["Statement closing", rec.closing],
                ["Difference", rec.difference],
              ].map(([label, value]) => (
                <li key={label}>
                  {label}
                  <strong>
                    <PrivateValue>
                      {value === null ? "Unavailable" : inr(value)}
                    </PrivateValue>
                  </strong>
                </li>
              ))}
            </ul>
            {Boolean(job.metadata.warnings?.length) && (
              <ul className="finance-notes">
                {job.metadata.warnings?.map((warning) => (
                  <li key={warning.position}>
                    Source row {warning.position}:{" "}
                    {warning.code.replaceAll("_", " ")}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {job.rows.length > 0 && (
          <section className="panel finance-panel">
            <h2>Statement transactions</h2>
            {job.state === "review" &&
              !job.metadata.parser?.startsWith("pdf-ocr") && (
                <ImportForm
                  path={base + "/transactions/bulk-review"}
                  revision={job.revision}
                  label="Approve straightforward rows on this page"
                  defaults={{
                    ids: job.rows
                      .filter(
                        (row) =>
                          row.decision === "pending" &&
                          !row.candidate &&
                          !/\b(transfer|repayment|refund|reversal|emi|loan|cash withdrawal)\b/i.test(
                            row.payload.source.description,
                          ) &&
                          !(
                            job.accountKind === "credit_card" &&
                            row.payload.source.direction === "credit"
                          ),
                      )
                      .map((row) => row.id),
                    decision: "approved",
                  }}
                />
              )}
            {job.rows.map((row) => (
              <details
                key={row.id}
                className="panel finance-panel finance-disclosure"
              >
                <summary>
                  {row.payload.source.date} · {row.payload.source.description} ·{" "}
                  <PrivateValue>{inr(row.payload.source.amount)}</PrivateValue>{" "}
                  · {row.journalId ? "Posted" : row.decision}
                </summary>
                <p className="muted">
                  Source row {row.position} · {row.payload.source.direction}
                  {row.candidate
                    ? ` · Possible duplicate (${row.candidate.kind.replaceAll("_", " ")})`
                    : ""}
                </p>
                {row.payload.source.ocrFields && (
                  <p className="muted">
                    OCR signals ·{" "}
                    {Object.entries(row.payload.source.ocrFields)
                      .map(
                        ([field, score]) =>
                          `${field}: ${score === null ? "unverified" : `${score}/100`}`,
                      )
                      .join(" · ")}
                  </p>
                )}
                {row.payload.review.correction && (
                  <p className="muted">
                    Correction ·{" "}
                    {Object.values(row.payload.review.correction).join(" · ")}
                  </p>
                )}
                {row.suggestedCategory && (
                  <p className="muted">
                    Suggested category: {row.suggestedCategory}
                  </p>
                )}
                {row.candidate && (
                  <p className="muted">
                    Match score {row.candidate.score}/100 ·{" "}
                    {row.candidate.reasons.join(" · ")}
                    {row.candidate.conflicts.length > 0 &&
                      ` · ${row.candidate.conflicts.join(" · ")}`}
                  </p>
                )}
                {row.linkedJournalId && (
                  <p>
                    <Link
                      href={`/dashboard/transactions/${row.linkedJournalId}`}
                    >
                      View linked transaction
                    </Link>
                    {row.linkActive === false &&
                      " · The original transaction has been reversed or corrected."}
                  </p>
                )}
                {row.candidate?.journalId && (
                  <Link
                    href={`/dashboard/transactions/${row.candidate.journalId}`}
                  >
                    Inspect possible match
                  </Link>
                )}
                {job.state === "review" && row.candidate?.journalId && (
                  <ImportForm
                    path={base + "/transactions/" + row.id}
                    method="PATCH"
                    revision={job.revision}
                    label="Link to existing transaction"
                    kind="review"
                    defaults={{
                      decision: "linked",
                      linkedJournalId: row.candidate.journalId,
                    }}
                  >
                    {job.metadata.parser?.startsWith("pdf-ocr") && (
                      <label className="choice">
                        <input
                          name="verifiedExtraction"
                          type="checkbox"
                          required
                        />
                        I verified the date, amount and direction against the
                        scan.
                      </label>
                    )}
                  </ImportForm>
                )}
                {row.journalId && (
                  <Link href={`/dashboard/transactions/${row.journalId}`}>
                    View ledger transaction
                  </Link>
                )}
                {job.state === "review" && (
                  <ImportForm
                    path={base + "/transactions/" + row.id}
                    method="PATCH"
                    revision={job.revision}
                    kind="review"
                    label="Save review"
                  >
                    {job.metadata.parser?.startsWith("pdf-ocr") && (
                      <label className="choice">
                        <input name="verifiedExtraction" type="checkbox" />I
                        verified the date, amount and direction against the
                        scan.
                      </label>
                    )}
                    <details>
                      <summary>Correct extracted fields</summary>
                      <div className="form-grid">
                        <label className="field">
                          Corrected date
                          <input
                            name="correctedDate"
                            type="date"
                            defaultValue={row.payload.review.correction?.date}
                          />
                        </label>
                        <label className="field">
                          Corrected amount
                          <input
                            name="correctedAmount"
                            inputMode="decimal"
                            pattern="[0-9]+[.][0-9]{2}"
                            defaultValue={row.payload.review.correction?.amount}
                          />
                        </label>
                        <label className="field">
                          Corrected direction
                          <select
                            name="correctedDirection"
                            defaultValue={
                              row.payload.review.correction?.direction ?? ""
                            }
                          >
                            <option value="">Keep extracted direction</option>
                            <option value="debit">Debit</option>
                            <option value="credit">Credit</option>
                          </select>
                        </label>
                        <label className="field">
                          Corrected description
                          <input
                            name="correctedDescription"
                            maxLength={400}
                            defaultValue={
                              row.payload.review.correction?.description
                            }
                          />
                        </label>
                      </div>
                    </details>
                    <div className="form-grid">
                      <label className="field">
                        Decision
                        <select name="decision" defaultValue={row.decision}>
                          <option value="pending">Pending</option>
                          <option value="approved">Approve</option>
                          <option value="rejected">Exclude</option>
                          <option value="duplicate">Skip as duplicate</option>
                        </select>
                      </label>
                      <label className="field">
                        Classification
                        <select
                          name="kind"
                          defaultValue={row.payload.review.kind ?? ""}
                        >
                          <option value="">Use default when unambiguous</option>
                          {kinds.map(([kind, label]) => (
                            <option key={kind} value={kind}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        Related account
                        <select
                          name="destinationId"
                          defaultValue={row.payload.review.destinationId ?? ""}
                        >
                          <option value="">None</option>
                          {accounts
                            .filter((account) => !account.archivedAt)
                            .map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="field">
                        Category
                        <select
                          name="categoryId"
                          defaultValue={row.payload.review.categoryId ?? ""}
                        >
                          <option value="">Suggest a category</option>
                          {categories
                            .filter((category) => !category.archivedAt)
                            .map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="field">
                        Earlier refund source on this page
                        <select
                          name="originalRowId"
                          defaultValue={row.payload.review.originalRowId ?? ""}
                        >
                          <option value="">None</option>
                          {job.rows
                            .filter((item) => item.position < row.position)
                            .map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.position} ·{" "}
                                {item.payload.source.description}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="field">
                        Existing refund source transaction ID
                        <input
                          name="originalJournalId"
                          defaultValue={
                            row.payload.review.originalJournalId ?? ""
                          }
                        />
                      </label>
                      {["principal", "interest", "fees"].map((field) => (
                        <label className="field" key={field}>
                          Loan {field}
                          <input
                            name={field}
                            inputMode="decimal"
                            defaultValue={row.payload.review[field] ?? ""}
                          />
                        </label>
                      ))}
                    </div>
                    <label className="choice">
                      <input name="duplicateOverride" type="checkbox" />I
                      verified this is a separate transaction.
                    </label>
                  </ImportForm>
                )}
              </details>
            ))}
            <div className="button-row">
              {page > 1 && (
                <Link href={`?page=${page - 1}`}>Previous page</Link>
              )}
              {page * 25 < job.total && (
                <Link href={`?page=${page + 1}`}>Next page</Link>
              )}
            </div>
          </section>
        )}
        {canPost && (
          <section className="panel finance-panel">
            <h2>Ledger reconciliation and next batch impact</h2>
            {preview ? (
              <>
                <dl>
                  <div>
                    <dt>Ledger opening</dt>
                    <dd>{inr(preview.ledger.opening)}</dd>
                  </div>
                  <div>
                    <dt>Ledger closing before this batch</dt>
                    <dd>{inr(preview.ledger.closing)}</dd>
                  </div>
                  <div>
                    <dt>Opening difference from statement</dt>
                    <dd>
                      {preview.ledger.openingDifference == null
                        ? "Unavailable"
                        : inr(preview.ledger.openingDifference)}
                    </dd>
                  </div>
                  <div>
                    <dt>Closing difference before this batch</dt>
                    <dd>
                      {preview.ledger.closingDifference == null
                        ? "Unavailable"
                        : inr(preview.ledger.closingDifference)}
                    </dd>
                  </div>
                  {preview.projection && (
                    <div>
                      <dt>Projected closing after this batch</dt>
                      <dd>{inr(preview.projection.closing)}</dd>
                    </div>
                  )}
                  {preview.projection && (
                    <div>
                      <dt>Projected closing difference</dt>
                      <dd>
                        {preview.projection.closingDifference == null
                          ? "Unavailable"
                          : inr(preview.projection.closingDifference)}
                      </dd>
                    </div>
                  )}
                </dl>
                <p>
                  {preview.counts.newTransactions} approved remaining ·{" "}
                  {preview.counts.linked} linked · {preview.counts.skipped}{" "}
                  skipped · {preview.counts.excluded} excluded ·{" "}
                  {preview.counts.pending} unresolved
                </p>
                {preview.projection && (
                  <dl>
                    {Object.entries(preview.projection.changes).map(
                      ([key, amount]) => (
                        <div key={key}>
                          <dt>{impactLabels[key]} change</dt>
                          <dd>{inr(amount)}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                )}
              </>
            ) : (
              <p>
                Impact preview is unavailable. Check the review decisions and
                statement dates.
              </p>
            )}
          </section>
        )}
        {canPost && (
          <section className="panel finance-panel">
            <h2>Post approved rows</h2>
            <p className="muted">
              Review all rows first. FINORA posts up to {job.batchLimit}{" "}
              approved transactions in an atomic batch. Continue from this page
              if any approved rows remain.
            </p>
            <ImportForm
              path={base + "/confirm"}
              revision={job.revision}
              kind="confirm"
              disabled={!preview?.token}
              defaults={preview?.token ? { previewToken: preview.token } : {}}
              label={
                job.state === "posting" ? "Continue posting" : "Post to ledger"
              }
            >
              <label className="choice">
                <input name="confirmed" type="checkbox" required />I authorize
                posting the approved rows.
              </label>
              {rec?.status !== "balanced" && (
                <label className="choice">
                  <input name="acknowledge" type="checkbox" required />I
                  reviewed the reconciliation warning.
                </label>
              )}
            </ImportForm>
          </section>
        )}
        {["posted", "posting"].includes(job.state) && (
          <section className="panel finance-panel">
            <h2>Reverse this import</h2>
            <p className="muted">
              FINORA will post offsetting ledger entries for the transactions
              created by this import. Linked history can prevent the reversal.
            </p>
            <ImportForm
              path={base + "/reverse"}
              revision={job.revision}
              kind="reverse"
              label="Reverse imported journals"
            >
              <label className="choice">
                <input name="confirmed" type="checkbox" required />I authorize
                reversing this import.
              </label>
            </ImportForm>
          </section>
        )}
      </PrivateRegion>
    </div>
  );
}
