import Link from "next/link";
import { ArrowUpRight, LockKeyhole, Sparkles } from "lucide-react";
import { buttonClass } from "../ui/button";

const examples = [
  [
    "Where did my spending change this month?",
    "Explore category changes with the dates and recorded transactions behind them.",
  ],
  [
    "How much cash came in and went out?",
    "See cash movement alongside recognized income and expenses.",
  ],
  [
    "How much is outstanding on my cards and loans?",
    "Review recorded liabilities and the balances that make up the total.",
  ],
];
export function CompanionPreview() {
  return (
    <div className="finance-stack">
      <div>
        <h1>FINORA Companion</h1>
        <p className="muted">
          A planned way to explore your financial records with plain-language
          questions.
        </p>
      </div>
      <div className="companion-layout">
        <section className="panel finance-panel">
          <h2>Example questions</h2>
          <p className="muted">
            These previews describe future workflows. The listed reports are
            available today.
          </p>
          <ul className="finance-items">
            {examples.map(([question, detail], index) => (
              <li key={question}>
                <Link
                  href={
                    index === 2
                      ? "/dashboard/liabilities"
                      : "/dashboard/analytics"
                  }
                >
                  <span className="record-icon" aria-hidden="true">
                    <Sparkles size={16} />
                  </span>
                  <span className="record-name">
                    <strong>{question}</strong>
                    <small>{detail}</small>
                  </span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <aside className="companion-preview">
          <LockKeyhole size={23} aria-hidden="true" />
          <h2>Planned capability</h2>
          <p className="muted">
            The Companion is currently unavailable. You can review optional
            permissions and manage your financial data in Vault.
          </p>
          <Link
            href="/dashboard/vault"
            className={buttonClass({ variant: "primary" })}
          >
            Open Vault
          </Link>
        </aside>
      </div>
    </div>
  );
}
