"use client";

import { PrivateRegion } from "@/components/workspace/privacy";
import { useState, useTransition } from "react";
import type { OnboardingState, Theme, ConsentType } from "@finora/shared-types";
import {
  deleteAccount,
  exportData,
  saveAccount,
  saveConsent,
  saveTheme,
} from "@/lib/account-actions";
import { signOut } from "@/lib/auth-actions";
import { consentCopy, financeFields, objectives } from "@/lib/options";
import { ProfileFields } from "./profile-fields";
import { Button, buttonClass } from "../ui/button";
import Link from "next/link";

export function Settings({
  initial,
  email,
  privacyOnly = false,
}: {
  initial: OnboardingState;
  email?: string;
  privacyOnly?: boolean;
}) {
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [theme, setTheme] = useState(initial.preferences.theme);
  const [consents, setConsents] = useState(initial.consents);
  const [finance, setFinance] = useState(initial.financial);
  const [currency, setCurrency] = useState(initial.profile.preferredCurrency);
  const [pending, start] = useTransition();
  function report(error: string | undefined, success: string) {
    setNotice({ text: error ?? success, error: Boolean(error) });
  }
  return (
    <div className="settings-stack">
      <header className="settings-heading">
        <h1>{privacyOnly ? "Vault" : "Settings"}</h1>
        <p className="muted">
          {privacyOnly
            ? "Review permissions, export records and manage your account data."
            : "Manage your profile, preferences, privacy and account access."}
        </p>
      </header>
      <nav
        className="settings-nav"
        aria-label={privacyOnly ? "Vault sections" : "Settings sections"}
      >
        {!privacyOnly && (
          <>
            <a href="#profile-settings">Profile</a>
            <a href="#finance-settings">Financial preferences</a>
            <a href="#appearance-settings">Appearance</a>
          </>
        )}
        <a href="#privacy-settings">Permissions and export</a>
        <a href="#account-settings">Account and security</a>
      </nav>
      {notice && (
        <p
          className={notice.error ? "error" : "notice"}
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
      {!privacyOnly && (
        <>
          <section className="panel settings-panel" id="profile-settings">
            <h2>Profile</h2>
            <form
              method="post"
              onSubmit={(event) => {
                event.preventDefault();
                const data = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                start(async () => {
                  const result = await saveAccount("profile", data);
                  if (!result.error)
                    setCurrency(String(data.preferredCurrency));
                  report(result.error, "Profile saved.");
                });
              }}
            >
              <ProfileFields profile={initial.profile} withExperience />
              <Button disabled={pending}>Save profile</Button>
            </form>
          </section>
          <section className="panel settings-panel" id="finance-settings">
            <h2>Financial estimates</h2>
            <p className="muted">
              Saving records the amounts in your preferred currency ({currency}
              ). Leave any amount blank to clear it. Ledger records use INR.
            </p>
            {finance && finance.currency !== currency && (
              <p className="notice">
                Previously saved amounts are in {finance.currency}. Enter new
                amounts to save them in {currency}.
              </p>
            )}
            <PrivateRegion>
              <form
                method="post"
                key={currency}
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const values = Object.fromEntries(
                    Object.keys(financeFields).map((key) => [
                      key,
                      String(data.get(key) ?? "").trim() || null,
                    ]),
                  );
                  start(async () => {
                    const result = await saveAccount(
                      "onboardingFinancial",
                      values,
                    );
                    if (result.state) setFinance(result.state.financial);
                    report(result.error, "Estimates saved.");
                  });
                }}
              >
                <div className="form-grid">
                  {Object.entries(financeFields).map(([key, label]) => (
                    <label className="field" key={key}>
                      {label} ({currency})
                      <input
                        name={key}
                        inputMode="decimal"
                        pattern="[0-9]{1,14}(\.[0-9]{1,2})?"
                        defaultValue={
                          finance?.currency === currency
                            ? (finance[key as keyof typeof financeFields] ?? "")
                            : ""
                        }
                      />
                    </label>
                  ))}
                </div>
                <Button disabled={pending}>Save estimates</Button>
              </form>
            </PrivateRegion>
          </section>
          <section className="panel settings-panel">
            <h2>Financial objectives</h2>
            <form
              method="post"
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget).getAll(
                  "objective",
                );
                start(async () =>
                  report(
                    (
                      await saveAccount("onboardingObjectives", {
                        objectives: values,
                      })
                    ).error,
                    "Objectives saved.",
                  ),
                );
              }}
            >
              <div className="choices">
                {objectives.map((objective) => (
                  <label className="choice" key={objective}>
                    <input
                      type="checkbox"
                      name="objective"
                      value={objective}
                      defaultChecked={initial.objectives.includes(objective)}
                    />
                    {objective}
                  </label>
                ))}
              </div>
              <Button disabled={pending}>Save objectives</Button>
            </form>
          </section>
          <section className="panel settings-panel" id="appearance-settings">
            <h2>Appearance</h2>
            <label className="field">
              <span>Colour theme</span>
              <select
                value={theme}
                disabled={pending}
                onChange={(event) => {
                  const next = event.target.value as Theme;
                  start(async () => {
                    const result = await saveTheme(next);
                    if (!result.error) {
                      setTheme(next);
                      document.documentElement.dataset.theme = next;
                    }
                    report(result.error, "Appearance saved.");
                  });
                }}
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="system">System preference</option>
              </select>
            </label>
          </section>
        </>
      )}
      <section className="panel settings-panel" id="privacy-settings">
        <h2>Privacy preferences</h2>
        <p className="muted">
          Optional choices can be changed at any time. Core access is
          independent of these permissions.
        </p>
        <div className="choices">
          {Object.entries(consentCopy).map(([name, [label, detail]]) => {
            const type = name as ConsentType;
            return (
              <label key={type} className="choice">
                <input
                  type="checkbox"
                  checked={consents[type]}
                  disabled={pending}
                  onChange={(event) => {
                    const granted = event.target.checked;
                    setConsents((current) => ({ ...current, [type]: granted }));
                    setNotice(undefined);
                    start(async () => {
                      const result = await saveConsent(type, granted);
                      if (result.error) {
                        setConsents((current) => ({
                          ...current,
                          [type]: !granted,
                        }));
                      }
                      report(result.error, "Privacy preference saved.");
                    });
                  }}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{detail}</small>
                </span>
              </label>
            );
          })}
        </div>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const result = await exportData();
              if (!result.content) {
                report(result.error, "");
                return;
              }
              const url = URL.createObjectURL(
                new Blob([result.content], { type: "application/json" }),
              );
              const anchor = Object.assign(document.createElement("a"), {
                href: url,
                download: "finora-data.json",
              });
              anchor.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              report(undefined, "Data export downloaded.");
            })
          }
        >
          Export my data
        </Button>
        <p className="muted export-detail">
          The JSON export includes your profile, app preferences, consent
          history and stored financial records.
        </p>
      </section>
      {
        <section className="panel settings-panel" id="account-settings">
          <h2>Account and security</h2>
          <p className="muted">{email}</p>
          <div className="button-row">
            <Link
              href="/forgot-password"
              className={buttonClass({ variant: "outline" })}
            >
              Reset password
            </Link>
            <form action={signOut}>
              <Button variant="outline">Sign out</Button>
            </form>
          </div>
          <details className="delete-details">
            <summary>Delete account</summary>
            <p className="muted">
              This permanently removes your FINORA account and application
              records, including ledger accounts, transactions and preferences.
              Export a copy before continuing. Enter your password to confirm.
              If FINORA reports an error, review the message before trying
              again.
            </p>
            <form
              method="post"
              onSubmit={(event) => {
                event.preventDefault();
                const payload = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                start(async () =>
                  report(
                    (await deleteAccount(payload)).error,
                    "Account deletion completed.",
                  ),
                );
              }}
            >
              <label className="field">
                Current password
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              <label className="field">
                Type DELETE to confirm
                <input name="confirmation" required pattern="DELETE" />
              </label>
              <Button className="danger" disabled={pending}>
                Permanently delete account
              </Button>
            </form>
          </details>
        </section>
      }
    </div>
  );
}
