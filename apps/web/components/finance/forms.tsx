"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePrivacy } from "@/components/workspace/privacy";
import { Button } from "@/components/ui/button";
import {
  accountTypes,
  eventTypes,
  type Account,
  type Activity,
  type Category,
} from "@/lib/finance";
import { financeAction } from "@/lib/finance-actions";

type Input = Record<string, unknown>;
const pattern = "[0-9]{1,14}(\\.[0-9]{1,2})?";
const clean = (input: Input) =>
  Object.fromEntries(
    Object.entries(input).filter(
      ([, value]) => value !== "" && value !== undefined,
    ),
  );

export function FinanceForm({
  path,
  method = "POST",
  label,
  children,
  prepare,
  confirmation,
}: {
  path: string;
  method?: "POST" | "PATCH" | "DELETE";
  label: string;
  children?: ReactNode;
  prepare?: (data: FormData) => Input;
  confirmation?: string;
}) {
  const { hidden } = usePrivacy();
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [failed, setFailed] = useState(false);
  const submission = useRef<{ fingerprint: string; key: string } | null>(null);
  if (hidden)
    return (
      <p className="private-placeholder">
        Turn off privacy mode to edit financial records.
      </p>
    );
  return (
    <form
      method="post"
      className="finance-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || (confirmation && !window.confirm(confirmation))) return;
        const form = event.currentTarget;
        const raw = new FormData(form);
        const body = prepare ? prepare(raw) : clean(Object.fromEntries(raw));
        const fingerprint = JSON.stringify(body);
        if (submission.current?.fingerprint !== fingerprint)
          submission.current = { fingerprint, key: crypto.randomUUID() };
        setBusy(true);
        setMessage("");
        try {
          const result = await financeAction(
            path,
            method,
            body,
            submission.current.key,
          );
          setFailed(Boolean(result.error));
          setMessage(result.error ?? "Saved.");
          if (!result.error) {
            submission.current = null;
            if (method === "POST") form.reset();
            router.refresh();
          }
        } catch {
          setFailed(true);
          setMessage(
            "The result is uncertain. Retry the same submission to check it.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        <div className="form-grid">{children}</div>
        <Button disabled={busy}>{busy ? "Saving…" : label}</Button>
        {message && (
          <p
            className={failed ? "error" : "notice"}
            role={failed ? "alert" : "status"}
          >
            {message}
          </p>
        )}
      </fieldset>
    </form>
  );
}

export function Field({
  name,
  label,
  value,
  type = "text",
  required,
  maxLength = 80,
  money = false,
  signed = false,
}: {
  name: string;
  label: string;
  value?: string | number | null;
  type?: string;
  required?: boolean;
  maxLength?: number;
  money?: boolean;
  signed?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={value ?? ""}
        required={required}
        maxLength={maxLength}
        inputMode={money ? "decimal" : undefined}
        pattern={money ? (signed ? "-?" : "") + pattern : undefined}
      />
    </label>
  );
}
export function Pick({
  name,
  label,
  values,
  value,
  required = false,
}: {
  name: string;
  label: string;
  values: [string, string][];
  value?: string | null;
  required?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""} required={required}>
        <option value="">Choose an option</option>
        {values.map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}
function Notes({ item }: { item?: Activity }) {
  return (
    <>
      <Field
        name="merchant"
        label="Merchant or source"
        value={item?.merchant}
      />
      <Field
        name="description"
        label="Description"
        value={item?.description}
        maxLength={400}
      />
      <Field
        name="tags"
        label="Tags, separated by commas"
        value={item?.tags.join(", ")}
        maxLength={200}
      />
    </>
  );
}
const cardFields = ["creditLimit", "closingDay", "dueDay"];
const loanFields = [
  "originalPrincipal",
  "annualRate",
  "rateType",
  "emi",
  "frequency",
  "nextPayment",
  "maturity",
];
const accountOptions = (accounts: Account[]) =>
  accounts.map((account) => [account.id, account.name] as [string, string]);

export function AccountForm({
  today,
  account,
}: {
  today: string;
  account?: Account;
}) {
  const [kind, setKind] = useState(account?.kind ?? "savings");
  const card = kind === "credit_card",
    liability = card || kind.endsWith("_loan") || kind === "other_liability";
  const prior = account?.metadata ?? {};
  return (
    <FinanceForm
      path={account ? `/accounts/${account.id}` : "/accounts"}
      method={account ? "PATCH" : "POST"}
      label={account ? "Save account details" : "Create account"}
      prepare={(form) => {
        const data = clean(Object.fromEntries(form));
        const metadata: Input = {};
        for (const key of [...cardFields, ...loanFields]) {
          if (data[key] !== undefined)
            metadata[key] = ["closingDay", "dueDay"].includes(key)
              ? Number(data[key])
              : data[key];
          delete data[key];
        }
        if (liability && Object.keys(metadata).length) data.metadata = metadata;
        return data;
      }}
    >
      <Field name="name" label="Account name" value={account?.name} required />
      {!account && (
        <label className="field">
          <span>Account type</span>
          <select
            name="kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            {Object.entries(accountTypes).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
      )}
      <Field
        name="institution"
        label="Institution or lender"
        value={account?.institution}
      />
      <Field
        name="description"
        label="Description"
        value={account?.description}
        maxLength={400}
      />
      {!account && (
        <>
          <Field
            name="opening"
            label={
              liability
                ? "Opening outstanding balance (INR)"
                : "Opening balance (INR)"
            }
            value="0.00"
            money
            required
          />
          <Field
            name="openingDate"
            label="Opening balance date"
            value={today}
            type="date"
            required
          />
        </>
      )}
      {card && (
        <>
          <Field
            name="creditLimit"
            label="Credit limit (INR)"
            value={prior.creditLimit}
            money
          />
          <Field
            name="closingDay"
            label="Statement closing day"
            value={prior.closingDay}
            type="number"
          />
          <Field
            name="dueDay"
            label="Payment due day"
            value={prior.dueDay}
            type="number"
          />
        </>
      )}
      {liability && !card && (
        <>
          <Field
            name="originalPrincipal"
            label="Original principal (INR)"
            value={prior.originalPrincipal}
            money
          />
          <Field
            name="annualRate"
            label="Annual interest rate (%)"
            value={prior.annualRate}
            money
          />
          <Pick
            name="rateType"
            label="Interest rate type"
            values={[
              ["fixed", "Fixed"],
              ["variable", "Variable"],
            ]}
            value={String(prior.rateType ?? "")}
          />
          <Field
            name="emi"
            label="Known payment amount (INR)"
            value={prior.emi}
            money
          />
          <Pick
            name="frequency"
            label="Payment frequency"
            values={["weekly", "monthly", "quarterly", "annual"].map(
              (value) => [value, value],
            )}
            value={String(prior.frequency ?? "")}
          />
          <Field
            name="nextPayment"
            label="Next known payment"
            value={prior.nextPayment}
            type="date"
          />
          <Field
            name="maturity"
            label="Maturity date"
            value={prior.maturity}
            type="date"
          />
        </>
      )}
    </FinanceForm>
  );
}

export function TransactionForm({
  accounts,
  categories,
  today,
  item,
  initialKind,
}: {
  accounts: Account[];
  categories: Category[];
  today: string;
  item?: Activity;
  initialKind?: string;
}) {
  const [kind, setKind] = useState<keyof typeof eventTypes>(
    item?.kind && Object.hasOwn(eventTypes, item.kind)
      ? (item.kind as keyof typeof eventTypes)
      : initialKind && Object.hasOwn(eventTypes, initialKind)
        ? (initialKind as keyof typeof eventTypes)
        : "expense",
  );
  const assets = accounts.filter(
      (account) => account.classification === "asset" && !account.archivedAt,
    ),
    cards = accounts.filter(
      (account) => account.kind === "credit_card" && !account.archivedAt,
    );
  const loans = accounts.filter(
    (account) =>
      account.classification === "liability" &&
      account.kind !== "credit_card" &&
      !account.archivedAt,
  );
  const source =
    kind === "card_purchase"
      ? cards
      : kind === "loan_disbursement"
        ? loans
        : assets;
  const destination =
    kind === "card_repayment"
      ? cards
      : kind === "loan_repayment"
        ? loans
        : ["transfer", "loan_disbursement"].includes(kind)
          ? assets
          : null;
  const classification =
    kind === "income"
      ? "income"
      : ["expense", "card_purchase"].includes(kind)
        ? "expense"
        : null;
  const sourceId = kind === "income" ? item?.accounts[0]?.id : item?.accountId;
  return (
    <FinanceForm
      path={item ? `/transactions/${item.id}` : "/transactions"}
      method={item ? "PATCH" : "POST"}
      label={item ? "Post correction" : "Record transaction"}
      confirmation={
        item
          ? "This records a reversal and replacement and may change historical reports. Continue?"
          : undefined
      }
      prepare={(form) => {
        const data = clean(Object.fromEntries(form));
        if (typeof data.tags === "string")
          data.tags = data.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean);
        return data;
      }}
    >
      <label className="field">
        <span>Transaction type</span>
        <select
          name="kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as typeof kind)}
        >
          {Object.entries(eventTypes).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
      </label>
      <Pick
        key={`source-${kind}`}
        name="accountId"
        label="Account"
        values={accountOptions(source)}
        value={sourceId}
        required
      />
      {destination && (
        <Pick
          key={`destination-${kind}`}
          name="destinationId"
          label="Destination account"
          values={accountOptions(destination)}
          value={item?.counterpartId}
          required
        />
      )}
      {classification && (
        <Pick
          key={classification}
          name="categoryId"
          label="Category (optional suggestion)"
          values={categories
            .filter(
              (category) =>
                category.classification === classification &&
                !category.archivedAt,
            )
            .map((category) => [category.id, category.name])}
          value={item?.categoryId}
        />
      )}
      <Field
        name="amount"
        label="Amount (INR)"
        value={item?.amount}
        required
        money
      />
      <Field
        name="date"
        label="Effective date"
        type="date"
        value={item?.date ?? today}
        required
      />
      {kind === "loan_repayment" && (
        <>
          <Field
            name="principal"
            label="Principal (INR)"
            value={item?.principal ?? "0.00"}
            money
            required
          />
          <Field
            name="interest"
            label="Interest (INR)"
            value={item?.interest ?? "0.00"}
            money
            required
          />
          <Field name="fees" label="Fees (INR)" value={item?.fees} money />
        </>
      )}
      <Notes item={item} />
    </FinanceForm>
  );
}

export function RuleForm({
  categories,
  item,
}: {
  categories: Category[];
  item?: {
    id: string;
    categoryId: string;
    merchantPattern: string;
    priority: number;
    enabled: boolean;
  };
}) {
  return (
    <FinanceForm
      path={item ? `/categorisation-rules/${item.id}` : "/categorisation-rules"}
      method={item ? "PATCH" : "POST"}
      label={item ? "Save rule" : "Add rule"}
      prepare={(form) => ({
        merchantPattern: String(form.get("merchantPattern") ?? ""),
        categoryId: String(form.get("categoryId") ?? ""),
        priority: Number(form.get("priority") || 0),
        enabled: form.has("enabled"),
      })}
    >
      <Field
        name="merchantPattern"
        label="Merchant text"
        value={item?.merchantPattern}
        required
      />
      <Pick
        name="categoryId"
        label="Suggested category"
        values={categories
          .filter((category) => !category.archivedAt)
          .map((category) => [category.id, category.name])}
        value={item?.categoryId}
        required
      />
      <Field
        name="priority"
        label="Priority (0–1000)"
        type="number"
        value={item?.priority ?? 0}
        required
      />
      <label className="choice">
        <input
          name="enabled"
          type="checkbox"
          defaultChecked={item?.enabled ?? true}
        />
        Enabled
      </label>
    </FinanceForm>
  );
}

export function LiabilityPayment({
  account,
  accounts,
  today,
}: {
  account: Account;
  accounts: Account[];
  today: string;
}) {
  const card = account.kind === "credit_card";
  return (
    <FinanceForm
      path="/transactions"
      label="Record repayment"
      prepare={(form) => ({
        ...clean(Object.fromEntries(form)),
        kind: card ? "card_repayment" : "loan_repayment",
        destinationId: account.id,
      })}
    >
      <Pick
        name="accountId"
        label="Paying account"
        values={accountOptions(
          accounts.filter(
            (item) => !item.archivedAt && item.classification === "asset",
          ),
        )}
        required
      />
      <Field name="amount" label="Total payment (INR)" money required />
      {!card && (
        <>
          <Field
            name="principal"
            label="Principal (INR)"
            value="0.00"
            money
            required
          />
          <Field
            name="interest"
            label="Interest (INR)"
            value="0.00"
            money
            required
          />
          <Field name="fees" label="Fees (INR)" money />
        </>
      )}
      <Field
        name="date"
        label="Effective date"
        type="date"
        value={today}
        required
      />
      <Field name="description" label="Description" maxLength={400} />
    </FinanceForm>
  );
}
