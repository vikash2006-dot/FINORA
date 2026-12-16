export const accountTypes = {
  savings: "Savings account",
  current: "Current account",
  cash: "Cash wallet",
  wallet: "Digital wallet",
  deposit: "Fixed deposit",
  investment: "Investment account",
  other_asset: "Other asset",
  credit_card: "Credit card",
  personal_loan: "Personal loan",
  education_loan: "Education loan",
  vehicle_loan: "Vehicle loan",
  home_loan: "Home loan",
  other_liability: "Other liability",
};
export const eventTypes = {
  income: "Income",
  expense: "Expense",
  transfer: "Internal transfer",
  card_purchase: "Credit card purchase",
  card_repayment: "Credit card repayment",
  loan_disbursement: "Loan disbursement",
  loan_repayment: "Loan repayment",
};
export const historyTypes: Record<string, string> = {
  ...eventTypes,
  opening: "Opening balance",
  adjustment: "Balance adjustment",
  refund: "Refund",
};
export type Account = {
  id: string;
  name: string;
  kind: keyof typeof accountTypes;
  classification: "asset" | "liability";
  balance: string;
  currency: string;
  institution: string | null;
  description: string | null;
  archivedAt: string | null;
  metadata: Record<string, string | number>;
};
export type Category = {
  id: string;
  name: string;
  classification: "income" | "expense";
  archivedAt: string | null;
  system: boolean;
  colour?: string;
  icon?: string;
};
export type Activity = {
  source?: string;
  importId?: string | null;
  statementProvenance?: {
    importId: string;
    sourcePosition: number;
    relationship: "linked" | "posted";
    importState: string;
    reversed: boolean;
  }[];
  id: string;
  kind: string;
  date: string;
  amount: string;
  status: string;
  category: string | null;
  categoryId: string | null;
  merchant: string | null;
  description: string | null;
  accounts: { id: string; name: string; kind: string; direction: string }[];
  counterpartId?: string | null;
  accountId: string | null;
  tags: string[];
  principal?: string;
  interest?: string;
  fees?: string;
};
export type Page = {
  items: Activity[];
  total: number;
  limit: number;
  page: number;
};
export type Point = {
  date: string;
  income: string;
  expenses: string;
  cashMovement: string;
  netWorth: string;
};
export type Overview = {
  currency: string;
  available: boolean;
  period: { from: string; to: string };
  assets: string;
  liabilities: string;
  netWorth: string;
  income: string;
  expenses: string;
  savings: string;
  savingsRate: string | null;
  previousIncome?: string;
  previousExpenses?: string;
  spendingChange?: string | null;
  inflows: string;
  outflows: string;
  cashMovement: string;
  spending: { name: string; amount: string }[];
  incomeSources: { name: string; amount: string }[];
  merchants: { name: string; amount: string }[];
  daily: Point[];
  monthly: Point[];
  weekly: Point[];
  accounts: Account[];
  recent: Activity[];
  observations: string[];
};
export const periods = {
  current: "This month",
  previous: "Previous month",
  three: "Last three months",
  six: "Last six months",
  year: "This year",
};
export function inr(value: string) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return "—";
  const [, sign, whole, fraction = ""] = match;
  const end = whole.slice(-3);
  const prefix = whole.slice(0, -3).replace(/\B(?=(?:\d{2})+(?!\d))/g, ",");
  return `${sign}₹${prefix ? prefix + "," : ""}${end}.${fraction.padEnd(2, "0")}`;
}
export function dateToday(zone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
