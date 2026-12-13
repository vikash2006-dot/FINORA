import Link from "next/link";
import { notFound } from "next/navigation";
import { api, ApiError, accountState } from "@/lib/api";
import {
  accountTypes,
  historyTypes,
  inr,
  dateToday,
  periods,
  type Account,
  type Activity,
  type Category,
  type Overview,
  type Page,
} from "@/lib/finance";
import { Button, buttonClass } from "@/components/ui/button";
import {
  AccountForm,
  Field,
  FinanceForm,
  Pick,
  RuleForm,
  LiabilityPayment,
  TransactionForm,
} from "./forms";
import { CategoryChart, FinanceChart } from "./charts";

type Search = Record<string, string | string[] | undefined>;
function params(search: Search, keys: string[]) {
  return new URLSearchParams(
    Object.entries(search).flatMap(([key, value]) =>
      keys.includes(key) && typeof value === "string" && value.trim()
        ? [[key, value]]
        : [],
    ),
  );
}
const reportKeys = ["period", "from", "to"];
const filterKeys = [
  "accountId",
  "categoryId",
  "kind",
  "from",
  "to",
  "search",
  "min",
  "max",
  "page",
  "sort",
];
const accountList = () => api<Account[]>("/accounts");
const categoryList = () => api<Category[]>("/categories");
async function today() {
  return dateToday((await accountState()).profile.timezone);
}
async function detail<T>(path: string) {
  try {
    return await api<T>(path);
  } catch (error) {
    if (error instanceof ApiError && [400, 404].includes(error.status))
      notFound();
    throw error;
  }
}

function Panel({
  title,
  children,
  id,
}: {
  title: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <section className="panel finance-panel" id={id}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Details({
  title,
  children,
  id,
}: {
  title: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <details className="panel finance-panel finance-disclosure" id={id}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}
function Metric({ title, value }: { title: string; value: string }) {
  return (
    <article className="panel stat">
      <span>{title}</span>
      <strong>{value}</strong>
    </article>
  );
}
function Breakdown({
  items,
  empty,
}: {
  items: { name: string; amount: string }[];
  empty: string;
}) {
  return items.length ? (
    <ul className="demo-list">
      {items.slice(0, 12).map((item) => (
        <li key={item.name}>
          {item.name}
          <strong>{inr(item.amount)}</strong>
        </li>
      ))}
    </ul>
  ) : (
    <p className="empty">{empty}</p>
  );
}
function AccountList({ accounts }: { accounts: Account[] }) {
  return accounts.length ? (
    <ul className="finance-items">
      {accounts.map((account) => (
        <li key={account.id}>
          <Link href={`/dashboard/accounts/${account.id}`}>
            <span>
              <strong>{account.name}</strong>
              <small>
                {accountTypes[account.kind]}
                {account.archivedAt ? " · Archived" : ""}
              </small>
            </span>
            <strong>{inr(account.balance)}</strong>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p className="empty">No accounts in this section.</p>
  );
}
function ActivityList({ items }: { items: Activity[] }) {
  return items.length ? (
    <ul className="finance-items">
      {items.map((item) => (
        <li key={item.id}>
          <Link href={`/dashboard/transactions/${item.id}`}>
            <span>
              <strong>
                {item.merchant || item.description || historyTypes[item.kind]}
              </strong>
              <small>
                {item.date} · {historyTypes[item.kind]}
                {item.category ? ` · ${item.category}` : ""}
                {item.status === "reversed" ? " · Reversed" : ""}
              </small>
            </span>
            <strong
              className={item.kind === "income" ? "finance-income" : undefined}
            >
              {inr(item.amount)}
            </strong>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p className="empty">No recorded transactions match this view.</p>
  );
}
function ReportingFilter({ search }: { search: Search }) {
  return (
    <form className="finance-filters" method="get">
      <Pick
        name="period"
        label="Reporting period"
        values={Object.entries(periods)}
        value={typeof search.period === "string" ? search.period : "current"}
      />
      <Field
        name="from"
        label="From (custom)"
        type="date"
        value={String(search.from ?? "")}
      />
      <Field
        name="to"
        label="Through (custom)"
        type="date"
        value={String(search.to ?? "")}
      />
      <Button type="submit" variant="outline">
        Apply period
      </Button>
    </form>
  );
}
export async function LiveOverview({
  search,
  analytics = false,
}: {
  search: Search;
  analytics?: boolean;
}) {
  const [state, data] = await Promise.all([
    accountState(),
    api<Overview>(`/dashboard/overview?${params(search, reportKeys)}`),
  ]);
  return (
    <div className="finance-stack">
      <div className="section-top overview-top">
        <div>
          <p className="eyebrow">
            FINORA {analytics ? "ANALYTICS" : "OVERVIEW"}
          </p>
          <h1>
            {analytics
              ? "Financial analytics"
              : `Hello, ${state.profile.fullName.split(" ")[0]}`}
          </h1>
          <p className="muted">
            {data.period.from} to {data.period.to} · INR ledger
          </p>
        </div>
        <div className="button-row">
          <Link
            className={buttonClass()}
            href="/dashboard/transactions#add-transaction"
          >
            Add transaction
          </Link>
          <Link
            className={buttonClass({ variant: "outline" })}
            href="/dashboard/accounts#add-account"
          >
            Add account
          </Link>
          {!analytics && (
            <Link
              href="/dashboard?demo=1"
              className={buttonClass({ variant: "quiet" })}
            >
              View sample dashboard
            </Link>
          )}
        </div>
      </div>
      <ReportingFilter search={search} />
      {!data.available ? (
        <Panel title="Start your financial overview">
          <p className="empty">
            Add your first financial account to start tracking recorded balances
            and activity. Account records use INR.
          </p>
        </Panel>
      ) : (
        <>
          <div className="stat-grid">
            <Metric title="Net worth" value={inr(data.netWorth)} />
            <Metric title="Total assets" value={inr(data.assets)} />
            <Metric title="Total liabilities" value={inr(data.liabilities)} />
            <Metric title="Period income" value={inr(data.income)} />
            <Metric title="Net expenses" value={inr(data.expenses)} />
            <Metric title="Savings" value={inr(data.savings)} />
            <Metric
              title="Savings rate"
              value={
                data.savingsRate === null
                  ? "Unavailable"
                  : `${data.savingsRate}%`
              }
            />
          </div>
          <div className="overview-grid finance-grid">
            <Panel title="Income and expenses">
              <FinanceChart
                points={data.monthly}
                series={[
                  { key: "income", label: "Income", colour: "#10b981" },
                  { key: "expenses", label: "Expenses", colour: "#64748b" },
                ]}
                description="Recorded income and net expenses by month"
              />
            </Panel>
            <Panel title="Net worth history">
              <FinanceChart
                points={data.daily}
                series={[
                  { key: "netWorth", label: "Net worth", colour: "#10b981" },
                ]}
                description="End-of-day net worth"
              />
            </Panel>
            <Panel title="Cash flow">
              <Breakdown
                items={[
                  { name: "Inflows", amount: data.inflows },
                  { name: "Outflows", amount: data.outflows },
                  { name: "Net cash movement", amount: data.cashMovement },
                ]}
                empty="No recorded cash movement."
              />
            </Panel>
            <Panel title="Spending by category">
              <CategoryChart items={data.spending} />
              <Breakdown
                items={data.spending}
                empty="No expenses reported for this period."
              />
            </Panel>
            <Panel title="Account balances">
              <AccountList
                accounts={data.accounts.filter(
                  (account) => account.classification === "asset",
                )}
              />
            </Panel>
            <Panel title="Liabilities">
              <AccountList
                accounts={data.accounts.filter(
                  (account) => account.classification === "liability",
                )}
              />
            </Panel>
            <Panel title="Recent activity">
              <ActivityList items={data.recent} />
            </Panel>
            {analytics && (
              <>
                <Panel title="Income sources">
                  <Breakdown
                    items={data.incomeSources}
                    empty="No income recorded."
                  />
                </Panel>
                <Panel title="Merchant spending">
                  <Breakdown
                    items={data.merchants}
                    empty="Add merchant names to track spending by merchant."
                  />
                </Panel>
                <Panel title="Weekly spending">
                  <FinanceChart
                    points={data.weekly}
                    series={[
                      {
                        key: "expenses",
                        label: "Net expenses",
                        colour: "#10b981",
                      },
                    ]}
                    description="Recorded net expenses by week"
                  />
                </Panel>
              </>
            )}
          </div>
          {data.observations.length > 0 && (
            <Panel title="Recorded observations">
              <ul className="finance-notes">
                {data.observations.map((observation) => (
                  <li key={observation}>{observation}</li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
      {!analytics && state.financial && (
        <Panel title="Onboarding estimates">
          <p className="muted">
            These estimates are kept separately from your ledger.
          </p>
          <ul className="demo-list">
            {[
              ["Monthly income", state.financial.estimatedMonthlyIncome],
              ["Monthly expenses", state.financial.estimatedMonthlyExpenses],
              ["Savings", state.financial.estimatedSavings],
              ["Outstanding debt", state.financial.estimatedOutstandingDebt],
            ]
              .filter(([, amount]) => amount !== null)
              .map(([name, amount]) => (
                <li key={name}>
                  {name}
                  <strong>
                    {new Intl.NumberFormat("en-IN", {
                      style: "currency",
                      currency: state.financial!.currency,
                    }).format(amount as `${number}`)}
                  </strong>
                </li>
              ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
export async function AccountsScreen({
  search,
  liabilities = false,
}: {
  search: Search;
  liabilities?: boolean;
}) {
  const [accounts, report, date] = await Promise.all([
    accountList(),
    api<Overview>("/dashboard/overview"),
    today(),
  ]);
  const visible = accounts.filter(
    (account) => !search.kind || account.kind === search.kind,
  );
  return (
    <div className="finance-stack">
      <div className="section-top">
        <div>
          <h1>{liabilities ? "Liabilities" : "Accounts"}</h1>
          <p className="muted">Track manually recorded balances in INR.</p>
        </div>
      </div>
      <div className="stat-grid">
        {!liabilities && (
          <>
            <Metric title="Assets" value={inr(report.assets)} />
            <Metric title="Net worth" value={inr(report.netWorth)} />
          </>
        )}
        <Metric title="Liabilities" value={inr(report.liabilities)} />
        <Metric
          title="Active accounts"
          value={String(
            accounts.filter(
              (account) =>
                !account.archivedAt &&
                (!liabilities || account.classification === "liability"),
            ).length,
          )}
        />
      </div>
      <Details id="add-account" title="Add an account">
        <AccountForm today={date} />
      </Details>
      <form className="finance-filters" method="get">
        <Pick
          name="kind"
          label="Account type"
          values={Object.entries(accountTypes)}
          value={String(search.kind ?? "")}
        />
        <Button variant="outline">Filter</Button>
      </form>
      {!liabilities && (
        <Panel title="Asset accounts">
          <AccountList
            accounts={visible.filter(
              (a) => !a.archivedAt && a.classification === "asset",
            )}
          />
        </Panel>
      )}
      <Panel title="Liability accounts">
        <AccountList
          accounts={visible.filter(
            (a) => !a.archivedAt && a.classification === "liability",
          )}
        />
      </Panel>
      <Panel title="Archived accounts">
        <AccountList
          accounts={visible.filter(
            (a) =>
              a.archivedAt &&
              (!liabilities || a.classification === "liability"),
          )}
        />
      </Panel>
    </div>
  );
}
export async function TransactionsScreen({ search }: { search: Search }) {
  const query = params(search, filterKeys);
  const [accounts, categories, activity, date, report] = await Promise.all([
    accountList(),
    categoryList(),
    api<Page>(`/transactions?${query}`),
    today(),
    api<Overview>("/analytics/summary"),
  ]);
  const previous = new URLSearchParams(query),
    next = new URLSearchParams(query);
  previous.set("page", String(activity.page - 1));
  next.set("page", String(activity.page + 1));
  return (
    <div className="finance-stack">
      <h1>Transactions</h1>
      <p className="muted">
        Record income, purchases, transfers and repayments.
      </p>
      <div className="stat-grid">
        <Metric title="Income this month" value={inr(report.income)} />
        <Metric title="Net expenses this month" value={inr(report.expenses)} />
      </div>
      {accounts.some((account) => !account.archivedAt) ? (
        <Details id="add-transaction" title="Add a transaction">
          <TransactionForm
            accounts={accounts}
            categories={categories}
            today={date}
          />
        </Details>
      ) : (
        <Link href="/dashboard/accounts#add-account" className={buttonClass()}>
          Add your first account
        </Link>
      )}
      <form className="finance-filters" method="get">
        <Field
          name="search"
          label="Search transactions"
          value={query.get("search")}
        />
        <Pick
          name="kind"
          label="Transaction type"
          values={Object.entries(historyTypes)}
          value={query.get("kind")}
        />
        <Pick
          name="accountId"
          label="Account"
          values={accounts.map((account) => [account.id, account.name])}
          value={query.get("accountId")}
        />
        <Pick
          name="categoryId"
          label="Category"
          values={categories.map((category) => [category.id, category.name])}
          value={query.get("categoryId")}
        />
        <Field name="from" label="From" type="date" value={query.get("from")} />
        <Field name="to" label="Through" type="date" value={query.get("to")} />
        <Field
          name="min"
          label="Minimum amount"
          money
          value={query.get("min")}
        />
        <Field
          name="max"
          label="Maximum amount"
          money
          value={query.get("max")}
        />
        <Pick
          name="sort"
          label="Sort by date"
          values={[
            ["desc", "Newest first"],
            ["asc", "Oldest first"],
          ]}
          value={query.get("sort") ?? "desc"}
        />
        <Button variant="outline">Apply filters</Button>
        <Link
          href="/dashboard/transactions"
          className={buttonClass({ variant: "quiet" })}
        >
          Clear filters
        </Link>
      </form>
      <Panel title={`Activity · ${activity.total}`}>
        <ActivityList items={activity.items} />
        <div className="button-row">
          {activity.page > 1 && (
            <Link
              className={buttonClass({ variant: "outline" })}
              href={`?${previous}`}
            >
              Previous page
            </Link>
          )}
          {activity.page * activity.limit < activity.total && (
            <Link
              className={buttonClass({ variant: "outline" })}
              href={`?${next}`}
            >
              Next page
            </Link>
          )}
        </div>
      </Panel>
      <Details title="Manage categories">
        <FinanceForm path="/categories" label="Create category">
          <Field name="name" label="Category name" required />
          <Pick
            name="classification"
            label="Category type"
            values={[
              ["income", "Income"],
              ["expense", "Expense"],
            ]}
            required
          />
          <Field name="colour" label="Colour (#RRGGBB)" />
          <Field name="icon" label="Icon name" />
        </FinanceForm>
        {categories
          .filter((category) => !category.system && !category.archivedAt)
          .map((category) => (
            <div key={category.id} className="finance-inline">
              <FinanceForm
                path={`/categories/${category.id}`}
                method="PATCH"
                label="Rename"
              >
                <Field
                  name="name"
                  label={`Name for ${category.name}`}
                  value={category.name}
                  required
                />
              </FinanceForm>
              <FinanceForm
                path={`/categories/${category.id}/archive`}
                label={`Archive ${category.name}`}
                confirmation="Archive this category? Existing history remains available."
              />
            </div>
          ))}
      </Details>
      <Details title="Merchant categorisation rules">
        <Rules categories={categories} />
      </Details>
    </div>
  );
}
async function Rules({ categories }: { categories: Category[] }) {
  const rules = await api<
    {
      id: string;
      categoryId: string;
      merchantPattern: string;
      priority: number;
      enabled: boolean;
    }[]
  >("/categorisation-rules");
  return (
    <>
      <p className="muted">
        FINORA checks your merchant text rules by priority when you leave the
        category blank.
      </p>
      <RuleForm categories={categories} />
      {rules.map((rule) => (
        <Details key={rule.id} title={rule.merchantPattern}>
          <RuleForm categories={categories} item={rule} />
          <FinanceForm
            path={`/categorisation-rules/${rule.id}`}
            method="DELETE"
            label="Remove rule"
            confirmation="Remove this suggestion rule?"
          />
        </Details>
      ))}
    </>
  );
}

export async function AccountDetail({
  id,
  search,
}: {
  id: string;
  search: Search;
}) {
  const account = await detail<Account>(`/accounts/${id}`);
  const [history, activity, date, liability, accounts] = await Promise.all([
    api<{ points: { date: string; balance: string }[] }>(
      `/accounts/${id}/balance-history?${params(search, reportKeys)}`,
    ),
    api<Page>(`/accounts/${id}/transactions`),
    today(),
    account.classification === "liability"
      ? api<{
          availableCredit: string | null;
          utilisation: string | null;
          nextPaymentDate: string | null;
          repayments: {
            principal: string;
            interest: string;
            fees: string;
            total: string;
          };
          cardActivity: { purchases: string; refundsToCard: string } | null;
        }>(`/liabilities/${id}`)
      : null,
    account.classification === "liability" ? accountList() : [],
  ]);
  return (
    <div className="finance-stack">
      <Link href="/dashboard/accounts">← Accounts</Link>
      <h1>{account.name}</h1>
      <p className="muted">
        {accountTypes[account.kind]}
        {account.institution ? ` · ${account.institution}` : ""}
        {account.archivedAt ? " · Archived" : ""}
      </p>
      <div className="stat-grid">
        <Metric
          title={
            account.classification === "liability"
              ? "Current outstanding balance"
              : "Recorded balance"
          }
          value={inr(account.balance)}
        />
        {liability?.availableCredit != null && (
          <Metric
            title="Available credit"
            value={inr(liability.availableCredit)}
          />
        )}
        {liability?.utilisation != null && (
          <Metric
            title="Credit utilisation"
            value={`${liability.utilisation}%`}
          />
        )}
        {liability?.nextPaymentDate && (
          <Metric
            title={
              account.kind === "credit_card"
                ? "Estimated payment date"
                : "Next known payment date"
            }
            value={liability.nextPaymentDate}
          />
        )}
      </div>
      {liability && (
        <Panel title="Recorded liability activity">
          <Breakdown
            items={[
              {
                name:
                  account.kind === "credit_card"
                    ? "Card repayments"
                    : "Principal repaid",
                amount: liability.repayments.principal,
              },
              { name: "Interest", amount: liability.repayments.interest },
              { name: "Fees", amount: liability.repayments.fees },
              ...(liability.cardActivity
                ? [
                    {
                      name: "Purchases",
                      amount: liability.cardActivity.purchases,
                    },
                    {
                      name: "Refunds to card",
                      amount: liability.cardActivity.refundsToCard,
                    },
                  ]
                : [
                    {
                      name: "Total recorded repayments",
                      amount: liability.repayments.total,
                    },
                  ]),
              ...(account.metadata.emi
                ? [
                    {
                      name: "User-entered payment commitment",
                      amount: String(account.metadata.emi),
                    },
                  ]
                : []),
            ]}
            empty="No liability activity recorded."
          />
        </Panel>
      )}
      {liability && !account.archivedAt && (
        <Details title="Record repayment">
          <LiabilityPayment
            account={account}
            accounts={accounts}
            today={date}
          />
        </Details>
      )}
      <Details title="Edit account details">
        <AccountForm today={date} account={account} />
      </Details>
      {!account.archivedAt && (
        <Details title="Record a balance adjustment">
          <p className="muted">
            The adjustment records the difference from your balance on the
            selected date and can change historical balances.
          </p>
          <FinanceForm
            path={`/accounts/${id}/adjustments`}
            label="Record adjustment"
            confirmation="Post this balance adjustment?"
          >
            <Field
              name="balance"
              label="Corrected balance (INR)"
              money
              signed
              required
            />
            <Field
              name="date"
              label="Effective date"
              value={date}
              type="date"
              required
            />
            <Field
              name="description"
              label="Reason for adjustment"
              maxLength={400}
              required
            />
          </FinanceForm>
        </Details>
      )}
      <Panel title="Balance history">
        <ReportingFilter search={search} />
        <FinanceChart
          points={history.points}
          series={[{ key: "balance", label: "Balance", colour: "#10b981" }]}
          description="Recorded end-of-day balance history"
        />
      </Panel>
      <Panel title="Account activity">
        <ActivityList items={activity.items} />
        <Link href={`/dashboard/transactions?accountId=${id}`}>
          View all account activity
        </Link>
      </Panel>
      <div className="button-row">
        <FinanceForm
          path={`/accounts/${id}/${account.archivedAt ? "restore" : "archive"}`}
          label={account.archivedAt ? "Restore account" : "Archive account"}
          confirmation={
            account.archivedAt
              ? undefined
              : "Archive this account? It will continue contributing to recorded balances."
          }
        />
        {!activity.total && (
          <FinanceForm
            path={`/accounts/${id}`}
            method="DELETE"
            label="Delete unused account"
            confirmation="Permanently remove this unused account?"
          />
        )}
      </div>
    </div>
  );
}
export async function TransactionDetail({ id }: { id: string }) {
  const [item, accounts, categories, date] = await Promise.all([
    detail<Activity>(`/transactions/${id}`),
    accountList(),
    categoryList(),
    today(),
  ]);
  const refund =
    ["expense", "card_purchase"].includes(item.kind) &&
    item.status === "posted";
  const correct =
    Object.hasOwn(historyTypes, item.kind) &&
    !["opening", "adjustment", "refund"].includes(item.kind) &&
    item.status === "posted";
  return (
    <div className="finance-stack">
      <Link href="/dashboard/transactions">← Transactions</Link>
      <h1>{historyTypes[item.kind]}</h1>
      <Panel title={inr(item.amount)}>
        <p>{item.merchant}</p>
        <p>
          {item.date} · {item.status}
          {item.category ? ` · ${item.category}` : ""}
        </p>
        <p className="muted">{item.description}</p>
        <p>{item.accounts.map((account) => account.name).join(" → ")}</p>
      </Panel>
      {correct && (
        <Details title="Correct transaction">
          <p className="muted">
            A correction records a reversal and a replacement. Historical
            reports can change.
          </p>
          <TransactionForm
            accounts={accounts}
            categories={categories}
            today={date}
            item={item}
          />
        </Details>
      )}
      {refund && (
        <Details title="Record refund">
          <FinanceForm
            path={`/transactions/${id}/refunds`}
            label="Record refund"
          >
            <Field name="amount" label="Refund amount (INR)" money required />
            <Field
              name="date"
              label="Refund date"
              value={date}
              type="date"
              required
            />
            <Pick
              name="destinationId"
              label="Alternative receiving account"
              values={accounts
                .filter((a) => !a.archivedAt && a.classification === "asset")
                .map((a) => [a.id, a.name])}
            />
            <Field name="description" label="Explanation" maxLength={400} />
          </FinanceForm>
        </Details>
      )}
      {item.status === "posted" && item.kind !== "opening" && (
        <FinanceForm
          path={`/transactions/${id}/void`}
          label="Void transaction"
          confirmation="Reverse this transaction? Historical reports can change."
        />
      )}
    </div>
  );
}
