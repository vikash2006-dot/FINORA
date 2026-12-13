import Link from "next/link";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CircleDollarSign,
  Sparkles,
} from "lucide-react";
import { accountState } from "@/lib/api";
import { DemoChart } from "@/components/shared/demo-chart";
import { buttonClass } from "@/components/ui/button";

function minorUnits(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
function decimalString(units: bigint): `${bigint}.${bigint}` | `${bigint}` {
  const magnitude = units < 0n ? -units : units;
  return `${units < 0n ? "-" : ""}${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, "0")}` as `${bigint}.${bigint}`;
}
const emptyContent = [
  ["Cash flow", "Cash flow will appear once transactions are available."],
  [
    "Spending breakdown",
    "Spending categories will appear after you have activity to review.",
  ],
  ["Financial goals", "Goal tracking is planned for a future release."],
  ["Recent transactions", "Your workspace has no transactions yet."],
  ["AI insights", "Personalised insights are planned for a future release."],
];
export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const state = await accountState();
  const demo = (await searchParams).demo === "1";
  const finance = state.financial;
  const income = finance?.estimatedMonthlyIncome ?? null;
  const expenses = finance?.estimatedMonthlyExpenses ?? null;
  const savings =
    income !== null && expenses !== null
      ? decimalString(minorUnits(income) - minorUnits(expenses))
      : null;
  const money = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: demo
      ? "INR"
      : (finance?.currency ?? state.profile.preferredCurrency),
    maximumFractionDigits: 2,
  });
  const stats = [
    { label: "Net worth", value: demo ? 174500 : null, icon: CircleDollarSign },
    {
      label: "Monthly income",
      value: demo ? 48000 : income,
      icon: ArrowDownLeft,
    },
    {
      label: "Monthly expenses",
      value: demo ? 29000 : expenses,
      icon: ArrowUpRight,
    },
    { label: "Monthly savings", value: demo ? 19000 : savings, icon: Activity },
  ];
  return (
    <>
      <div className="section-top overview-top">
        <div>
          <p className="eyebrow">FINORA OVERVIEW</p>
          <h1>
            {demo
              ? "Demo workspace"
              : `Hello, ${state.profile.fullName.split(" ")[0]}`}
          </h1>
          <p className="muted">
            {demo
              ? "All values are fictional demonstration data."
              : "Here’s a summary of the information you’ve shared."}
          </p>
        </div>
        <Link
          className={buttonClass({ variant: "outline" })}
          href={demo ? "/dashboard" : "/dashboard?demo=1"}
        >
          {demo ? "Back to my overview" : "View sample dashboard"}
        </Link>
      </div>
      <div className="stat-grid">
        {stats.map(({ label, value, icon: Icon }) => (
          <article className="panel stat" key={label}>
            <div className="section-top">
              <span>{label}</span>
              <Icon size={18} />
            </div>
            <strong>
              {value === null
                ? "—"
                : money.format(
                    typeof value === "number" ? value : (value as `${number}`),
                  )}
            </strong>
            <small>
              {value === null
                ? "No data yet"
                : demo
                  ? "Demo amount"
                  : "Onboarding estimate"}
            </small>
          </article>
        ))}
      </div>
      <div className="overview-grid">
        {emptyContent.map(([heading, detail], index) => (
          <article
            className={`panel overview-panel overview-${index}`}
            key={heading}
          >
            <h2>{heading}</h2>
            {!demo ? (
              <p className="empty">{detail}</p>
            ) : index === 0 ? (
              <DemoChart />
            ) : index === 1 ? (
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
            ) : index === 2 ? (
              <>
                <p>Emergency fund · ₹45,000 of ₹75,000</p>
                <progress value={60} max={100} />
              </>
            ) : index === 3 ? (
              <ul className="demo-list">
                <li>
                  Groceries <strong>−₹1,850</strong>
                </li>
                <li>
                  Transit pass <strong>−₹900</strong>
                </li>
              </ul>
            ) : (
              <p>
                <Sparkles size={18} /> Example insight · Your sample income
                increased from May to June.
              </p>
            )}
          </article>
        ))}
      </div>
    </>
  );
}
