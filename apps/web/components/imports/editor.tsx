"use client";

import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "../ui/button";
import { uploadStatement, updateStatement } from "@/lib/import-actions";

export function UploadStatement({
  accounts,
}: {
  accounts: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      method="post"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        setPending(true);
        setError("");
        try {
          const result = await uploadStatement(data);
          if ("error" in result) setError(result.error);
          else router.push(`/dashboard/imports/${result.id}`);
        } catch {
          setError("Upload could not finish. Retry with the same statement.");
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset disabled={pending} className="form-grid">
        <label className="field">
          Import into
          <select name="accountId" required defaultValue="">
            <option value="">Choose an account</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Statement
          <input
            type="file"
            name="statement"
            accept=".csv,.pdf,text/csv,application/pdf"
            required
          />
        </label>
      </fieldset>
      <Button disabled={pending || !accounts.length}>
        {pending ? "Uploading and extracting…" : "Upload for review"}
      </Button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function ImportForm({
  path,
  method = "POST",
  revision,
  label,
  kind = "default",
  children,
  defaults = {},
  disabled = false,
}: {
  path: string;
  method?: "POST" | "PATCH" | "DELETE";
  revision: number;
  label: string;
  kind?: "default" | "review" | "mapping" | "confirm" | "reverse";
  children?: ReactNode;
  defaults?: Record<string, unknown>;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    clientReady,
    serverReady,
  );
  const unavailable = !hydrated || pending || disabled;
  const submission = useRef<{ fingerprint: string; key: string } | null>(null);
  return (
    <form
      method="post"
      className="finance-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (unavailable) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const formRevision = Number(data.get("revision"));
        data.delete("revision");
        const values = Object.fromEntries(
          [...data].filter(([, value]) => value !== ""),
        );
        const body: Record<string, unknown> = {
          revision: formRevision,
          ...defaults,
          ...values,
        };
        if (kind === "mapping") {
          body.mapping = Object.fromEntries(
            Object.entries(values).map(([field, index]) => [
              field,
              Number(index),
            ]),
          );
          for (const name of Object.keys(values)) delete body[name];
        }
        if (kind === "review") {
          body.duplicateOverride = data.has("duplicateOverride");
          body.verifiedExtraction = data.has("verifiedExtraction");
          const correction = Object.fromEntries(
            Object.entries(values)
              .filter(([field]) => field.startsWith("corrected"))
              .map(([field, value]) => [field.slice(9).toLowerCase(), value]),
          );
          for (const field of Object.keys(values))
            if (field.startsWith("corrected")) delete body[field];
          if (Object.keys(correction).length) body.correction = correction;
        }
        if (kind === "confirm" || kind === "reverse") {
          body.confirmed = data.has("confirmed");
          if (kind === "confirm") body.acknowledge = data.has("acknowledge");
        }
        // Password retries carry no persisted client fingerprint.
        const fingerprint = data.has("password")
          ? "password"
          : JSON.stringify(body);
        if (submission.current?.fingerprint !== fingerprint)
          submission.current = { fingerprint, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const result = await updateStatement(
            path,
            method,
            body,
            submission.current.key,
          );
          if (data.has("password")) form.reset();
          if ("error" in result) setError(result.error);
          else window.location.reload();
        } catch {
          setError(
            "The result is uncertain. Retry the same operation or refresh to check its status.",
          );
        } finally {
          setPending(false);
        }
      }}
    >
      <input type="hidden" name="revision" value={revision} />
      <fieldset disabled={unavailable}>{children}</fieldset>
      <Button variant="outline" disabled={unavailable}>
        {pending ? "Working…" : label}
      </Button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}
