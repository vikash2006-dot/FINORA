import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronDown,
  Compass,
  LockKeyhole,
  Menu,
  Sparkles,
  Target,
  WalletCards,
} from "lucide-react";
import { Brand } from "@/components/layout/brand";
import { buttonClass } from "@/components/ui/button";
import { PreviewMotion } from "@/components/shared/preview-motion";

const nav = [
  ["Home", "#home"],
  ["Features", "#features"],
  ["How It Works", "#how"],
  ["Privacy", "#privacy"],
  ["About", "#about"],
];
const features = [
  [
    "Financial overview",
    "See recorded net worth, balances and changes over time in your own workspace.",
    WalletCards,
  ],
  [
    "Spending & cash flow",
    "Record expenses, refunds and transfers. See where your money went over a period.",
    ChartNoAxesCombined,
  ],
  [
    "Cards & loans",
    "Track outstanding balances and repayment history using entries you supply.",
    Target,
  ],
] as const;
const faqs = [
  [
    "Does FINORA move my money?",
    "FINORA records payments you enter. Making transfers, paying bills and repaying loans still happens with your provider.",
  ],
  [
    "Does FINORA provide investment advice?",
    "The workspace reports values you enter and observations based on your records. Investment decisions are yours.",
  ],
  [
    "What can I do with FINORA today?",
    "Track accounts, spending, cards and loans with manual records. Review balances and trends from your own activity.",
  ],
  [
    "Do I need to connect a bank account?",
    "No. The current workspace uses the information you enter yourself.",
  ],
  [
    "Is the dashboard preview real financial data?",
    "The preview and sample dashboard use fictional figures. Your personal dashboard uses your own ledger and labels any onboarding estimates separately.",
  ],
  [
    "Can I change my privacy preferences?",
    "Yes. You can change optional permissions individually in Settings or Vault and download your stored data.",
  ],
];
function Preview() {
  return (
    <div className="preview" aria-label="Fictional financial dashboard preview">
      <div className="preview-head">
        <span>
          <span className="preview-light" />
          FINORA / OVERVIEW
        </span>
        <span className="sample-label">DEMO DATA</span>
      </div>
      <div className="preview-title">
        <div>
          <small>YOUR WORKSPACE</small>
          <strong>Financial overview</strong>
        </div>
        <ChartNoAxesCombined size={19} />
      </div>
      <div className="preview-metrics">
        <div>
          <span>
            <ArrowDownLeft size={13} /> Monthly income
          </span>
          <strong>₹48,000</strong>
        </div>
        <div>
          <span>
            <ArrowUpRight size={13} /> Monthly spending
          </span>
          <strong>₹29,000</strong>
        </div>
      </div>
      <div className="preview-chart">
        <div className="section-top">
          <strong>Cash flow</strong>
          <span>JAN – JUN</span>
        </div>
        <svg
          viewBox="0 0 450 140"
          role="img"
          aria-label="Illustrative monthly income and spending rise from January to June"
        >
          <path
            d="M0 15H450M0 50H450M0 85H450M0 120H450"
            stroke="#27364a"
            fill="none"
          />
          <path
            d="M0 107C30 107 60 85 90 82S150 96 180 90S240 57 270 60S330 67 360 55S420 33 450 23V120H0Z"
            fill="#10b981"
            opacity=".14"
          />
          <path
            d="M0 107C30 107 60 85 90 82S150 96 180 90S240 57 270 60S330 67 360 55S420 33 450 23"
            fill="none"
            stroke="#39e5a7"
            strokeWidth="3"
          />
          <path
            d="M0 114C30 113 60 105 90 105S150 110 180 106S240 94 270 93S330 96 360 88S420 77 450 74"
            fill="none"
            stroke="#8397b3"
            strokeWidth="2"
            strokeDasharray="5 5"
          />
        </svg>
        <div className="preview-months">
          {["Jan", "Feb", "Mar", "Apr", "May", "Jun"].map((month) => (
            <span key={month}>{month}</span>
          ))}
        </div>
      </div>
      <div className="preview-footer">
        <span>
          <i /> Income
        </span>
        <span>
          <i /> Spending
        </span>
        <span>Illustrative values in INR</span>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <main className="marketing" id="home">
      <a className="skip-link" href="#features">
        Skip to FINORA features
      </a>
      <header className="marketing-header">
        <div className="wrap site-nav">
          <Brand />
          <nav className="desktop-nav" aria-label="Main navigation">
            {nav.map(([label, href]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
          </nav>
          <div className="nav-actions">
            <Link href="/sign-in">Sign In</Link>
            <Link className={buttonClass()} href="/sign-up">
              Get Started <ArrowRight size={15} />
            </Link>
          </div>
          <details className="marketing-menu">
            <summary className="icon-button" aria-label="Open menu">
              <Menu size={24} />
            </summary>
            <nav aria-label="Mobile navigation">
              {nav.map(([label, href]) => (
                <a key={href} href={href}>
                  {label}
                </a>
              ))}
              <Link href="/sign-in">Sign In</Link>
              <Link href="/sign-up">Get Started</Link>
            </nav>
          </details>
        </div>
      </header>
      <section className="hero wrap">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="status-dot" /> PERSONAL FINANCE FOR INDIA
          </p>
          <h1>
            Your Money.
            <br />
            Your Future.
            <br />
            <em>Your AI.</em>
          </h1>
          <p className="hero-description">
            See what you own, what you owe and where your money goes. FINORA
            brings your manually recorded accounts, spending and repayments into
            one private workspace.
          </p>
          <div className="button-row">
            <Link href="/sign-up" className={buttonClass()}>
              Get Started <ArrowRight size={17} />
            </Link>
            <a href="#features" className={buttonClass({ variant: "outline" })}>
              Explore FINORA
            </a>
          </div>
          <p className="hero-trust">
            <LockKeyhole size={15} /> Private by default. Built for adults in
            India.
          </p>
        </div>
        <PreviewMotion>
          <Preview />
        </PreviewMotion>
      </section>
      <div className="value-strip">
        <div className="wrap">
          <span>
            <Compass size={18} /> Start with what you know
          </span>
          <span>
            <LockKeyhole size={18} /> Control what you share
          </span>
          <span>
            <Target size={18} /> Focus on your priorities
          </span>
        </div>
      </div>
      <section id="about" className="wrap marketing-section split">
        <div>
          <p className="eyebrow">ABOUT FINORA</p>
          <h2>Making sense of money takes practice.</h2>
        </div>
        <div>
          <p>
            Managing your first salary, tracking irregular income or saving for
            a big purchase can be hard when the numbers live in different
            places.
          </p>
          <p>
            FINORA gives students and young professionals in India one place to
            track accounts and transactions and build a clearer picture of their
            finances.
          </p>
        </div>
      </section>
      <section id="features" className="marketing-band">
        <div className="wrap marketing-section">
          <p className="eyebrow">THE FINORA WORKSPACE</p>
          <h2>Build a clearer picture of your money.</h2>
          <div className="feature-grid">
            {features.map(([title, copy, Icon]) => (
              <article key={title} className="panel feature-card">
                <span className="feature-icon">
                  <Icon size={22} />
                </span>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section id="how" className="wrap marketing-section">
        <p className="eyebrow">HOW IT WORKS</p>
        <h2>Set up at your own pace.</h2>
        <ol className="steps-list">
          <li>
            <h3>Create your account</h3>
            <p>Sign up and verify your email.</p>
          </li>
          <li>
            <h3>Choose what to share</h3>
            <p>
              Add your profile and objectives. Financial estimates are optional.
            </p>
          </li>
          <li>
            <h3>Open your overview</h3>
            <p>
              Review your estimates and manage your preferences in one place.
            </p>
          </li>
        </ol>
      </section>
      <section className="marketing-band">
        <div className="wrap marketing-section roadmap">
          <article className="panel feature-card">
            <span className="feature-icon">
              <Sparkles size={22} />
            </span>
            <p className="eyebrow">PLANNED</p>
            <h3>AI Companion</h3>
            <p>
              Explore questions about everyday finances, from budgeting basics
              to building an emergency fund.
            </p>
          </article>
          <article className="panel feature-card">
            <span className="feature-icon">
              <Compass size={22} />
            </span>
            <p className="eyebrow">PLANNED</p>
            <h3>Financial Life Simulator</h3>
            <p>
              Explore scenarios such as changing jobs or saving for a purchase
              and see how assumptions affect your plan.
            </p>
          </article>
        </div>
      </section>
      <section id="privacy" className="wrap marketing-section split">
        <div>
          <p className="eyebrow">PRIVACY FIRST</p>
          <h2>Your data stays under your control.</h2>
        </div>
        <div>
          <p>
            Share as much or as little as you need. Optional permissions start
            off disabled. You can change those choices and export your stored
            data from your workspace.
          </p>
          <Link href="/privacy" className="inline-link">
            Read the privacy information <ArrowRight size={16} />
          </Link>
        </div>
      </section>
      <section className="marketing-band">
        <div className="wrap marketing-section split">
          <div>
            <p className="eyebrow">QUESTIONS</p>
            <h2>Frequently asked questions.</h2>
          </div>
          <div className="faq">
            {faqs.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <ChevronDown size={17} />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
      <section className="wrap final-cta">
        <div>
          <h2>Take the first step.</h2>
          <p>Intelligence meets financial freedom.</p>
        </div>
        <Link href="/sign-up" className={buttonClass()}>
          Create your account <ArrowRight size={17} />
        </Link>
      </section>
      <footer className="marketing-footer">
        <div className="wrap">
          <Brand />
          <p>Personal finance for your next chapter.</p>
          <nav aria-label="Footer">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/sign-in">Sign In</Link>
          </nav>
        </div>
      </footer>
    </main>
  );
}
