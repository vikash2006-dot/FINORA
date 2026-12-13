import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { LiveOverview } from "@/components/finance/screens";
import { FinanceChart } from "@/components/finance/charts";
import { PrivateRegion, PrivateValue } from "@/components/workspace/privacy";
import { inr } from "@/lib/finance";

const accounts = [
  ["Savings account", "142500"],
  ["Cash wallet", "5000"],
  ["Fixed deposit", "45000"],
  ["Credit card balance", "3000"],
  ["Loan principal", "15000"],
];
const trends = [
  { date: "Apr", income: "42000", expenses: "26000" },
  { date: "May", income: "39000", expenses: "24000" },
  { date: "Jun", income: "48000", expenses: "29000" },
];

export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (query.demo !== "1") return <LiveOverview search={query} />;
  return (
    <div className="finance-stack">
      <div className="section-top overview-top">
        <div>
          <p className="eyebrow">FICTIONAL EXAMPLE</p>
          <h1>Demo workspace</h1>
          <p className="muted">All values are fictional demonstration data.</p>
        </div>
        <Link className={buttonClass({ variant: "outline" })} href="/dashboard">
          Back to my overview
        </Link>
      </div>
      <section className="net-worth-panel">
        <div className="worth-summary">
          <div>
            <h2>Recorded net worth</h2>
            <p className="worth-value">
              <PrivateValue>{inr("174500")}</PrivateValue>
            </p>
          </div>
          <dl className="worth-breakdown">
            <div>
              <dt>Assets</dt>
              <dd>
                <PrivateValue>{inr("192500")}</PrivateValue>
              </dd>
            </div>
            <div>
              <dt>Liabilities</dt>
              <dd>
                <PrivateValue>{inr("18000")}</PrivateValue>
              </dd>
            </div>
          </dl>
        </div>
      </section>
      <div className="stat-grid">
        {[
          ["Monthly income", "48000"],
          ["Monthly expenses", "29000"],
          ["Monthly savings", "19000"],
        ].map(([name, value]) => (
          <article className="panel stat" key={name}>
            <span>{name}</span>
            <strong>
              <PrivateValue>{inr(value)}</PrivateValue>
            </strong>
          </article>
        ))}
      </div>
      <div className="overview-grid finance-grid">
        <section className="panel finance-panel">
          <h2>Income and expenses</h2>
          <FinanceChart
            points={trends}
            series={[
              {
                key: "income",
                label: "Income",
                colour: "var(--chart-primary)",
              },
              {
                key: "expenses",
                label: "Expenses",
                colour: "var(--chart-secondary)",
              },
            ]}
            description="Synthetic income and expenses for three months"
          />
        </section>
        <section className="panel finance-panel">
          <h2>Accounts and liabilities</h2>
          <ul className="demo-list">
            {accounts.map(([name, value]) => (
              <li key={name}>
                {name}
                <strong>
                  <PrivateValue>{inr(value)}</PrivateValue>
                </strong>
              </li>
            ))}
          </ul>
        </section>
        <section className="panel finance-panel">
          <h2>Spending breakdown</h2>
          <ul className="demo-list">
            {[
              ["Housing", "14000"],
              ["Food", "7500"],
              ["Other", "7500"],
            ].map(([name, value]) => (
              <li key={name}>
                {name}
                <strong>
                  <PrivateValue>{inr(value)}</PrivateValue>
                </strong>
              </li>
            ))}
          </ul>
        </section>
        <section className="panel finance-panel">
          <h2>Recent sample transactions</h2>
          <ul className="demo-list">
            <li>
              Salary{" "}
              <strong>
                <PrivateValue>{inr("48000")}</PrivateValue>
              </strong>
            </li>
            <li>
              Groceries · card purchase{" "}
              <strong>
                <PrivateValue>{inr("1850")}</PrivateValue>
              </strong>
            </li>
            <li>
              Transit pass{" "}
              <strong>
                <PrivateValue>{inr("900")}</PrivateValue>
              </strong>
            </li>
          </ul>
        </section>
        <section className="panel finance-panel">
          <h2>Sample observation</h2>
          <PrivateRegion>
            <p className="muted">
              Monthly income increased by ₹9,000 from May to June in this
              example.
            </p>
          </PrivateRegion>
        </section>
      </div>
    </div>
  );
}
