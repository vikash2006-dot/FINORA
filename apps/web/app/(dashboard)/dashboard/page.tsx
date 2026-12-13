import Link from "next/link";
import { DemoChart } from "@/components/shared/demo-chart";
import { buttonClass } from "@/components/ui/button";
import { LiveOverview } from "@/components/finance/screens";
import { inr } from "@/lib/finance";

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
          <p className="eyebrow">FINORA OVERVIEW</p>
          <h1>Demo workspace</h1>
          <p className="muted">All values are fictional demonstration data.</p>
        </div>
        <Link className={buttonClass({ variant: "outline" })} href="/dashboard">
          Back to my overview
        </Link>
      </div>
      <div className="stat-grid">
        {[
          ["Net worth", "174500"],
          ["Monthly income", "48000"],
          ["Monthly expenses", "29000"],
          ["Monthly savings", "19000"],
        ].map(([name, value]) => (
          <article className="panel stat" key={name}>
            <span>{name}</span>
            <strong>{inr(value)}</strong>
            <small>Demo amount</small>
          </article>
        ))}
      </div>
      <div className="overview-grid">
        <article className="panel overview-panel">
          <h2>Cash flow</h2>
          <DemoChart />
        </article>
        <article className="panel overview-panel">
          <h2>Spending breakdown</h2>
          <ul className="demo-list">
            <li>
              Housing <strong>₹14,000</strong>
            </li>
            <li>
              Food <strong>₹7,500</strong>
            </li>
            <li>
              Other <strong>₹7,500</strong>
            </li>
          </ul>
        </article>
        <article className="panel overview-panel">
          <h2>Financial goals</h2>
          <p>Emergency fund · ₹45,000 of ₹75,000</p>
          <progress
            value={60}
            max={100}
            aria-label="Demo emergency fund progress"
          />
        </article>
        <article className="panel overview-panel">
          <h2>Recent transactions</h2>
          <ul className="demo-list">
            <li>
              Groceries <strong>−₹1,850</strong>
            </li>
            <li>
              Transit pass <strong>−₹900</strong>
            </li>
          </ul>
        </article>
        <article className="panel overview-panel">
          <h2>AI insights</h2>
          <p>
            Example insight · Your sample income increased from May to June.
          </p>
        </article>
      </div>
    </div>
  );
}
