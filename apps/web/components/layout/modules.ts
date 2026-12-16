import {
  FileUp,
  Activity,
  ArrowLeftRight,
  BookOpen,
  ChartNoAxesCombined,
  ChartPie,
  House,
  LockKeyhole,
  Settings,
  Sparkles,
  Target,
  Telescope,
  WalletCards,
  Lightbulb,
} from "lucide-react";
export const modules = {
  imports: ["Imports", "Review and post statements.", FileUp],
  overview: ["Overview", "Your financial workspace at a glance.", House],
  transactions: [
    "Transactions",
    "Review and organise your future spending activity.",
    ArrowLeftRight,
  ],
  accounts: [
    "Accounts",
    "Keep track of the accounts you choose to record.",
    WalletCards,
  ],
  liabilities: [
    "Liabilities",
    "Review manually recorded credit and loans.",
    WalletCards,
  ],
  analytics: [
    "Analytics",
    "Explore recorded balances, cash flow and spending.",
    ChartPie,
  ],
  budgets: [
    "Budgets",
    "Plan monthly spending across your priorities.",
    ChartPie,
  ],
  goals: [
    "Goals",
    "Reserve savings for the things that matter and plan contributions.",
    Target,
  ],
  investments: [
    "Investments",
    "Track how your portfolio changes over time.",
    ChartNoAxesCombined,
  ],
  companion: [
    "AI Companion",
    "Explore personal finance questions with an assistant.",
    Sparkles,
  ],
  simulator: [
    "Simulator",
    "Explore how financial decisions could change your future.",
    Telescope,
  ],
  "health-score": [
    "Health Score",
    "Understand indicators of your financial health.",
    Activity,
  ],
  insights: [
    "Insights",
    "Spot trends and patterns in your financial activity.",
    Lightbulb,
  ],
  learn: [
    "Learn",
    "Build confidence with practical personal finance education.",
    BookOpen,
  ],
  vault: [
    "Vault",
    "Manage your optional permissions and export your stored data.",
    LockKeyhole,
  ],
  settings: [
    "Settings",
    "Manage your profile, account and preferences.",
    Settings,
  ],
} as const;
