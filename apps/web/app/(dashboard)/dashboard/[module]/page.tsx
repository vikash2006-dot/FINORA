import { ImportsScreen } from "@/components/imports/screens";
import { CompanionPreview } from "@/components/workspace/companion";
import Link from "next/link";
import {
  AccountsScreen,
  LiveOverview,
  TransactionsScreen,
} from "@/components/finance/screens";
import { notFound } from "next/navigation";
import { modules } from "@/components/layout/modules";
import { accountState, api } from "@/lib/api";
import { Settings } from "@/components/forms/settings";
import { BudgetWorkspace } from "@/components/planning/budgets";
import { GoalsWorkspace } from "@/components/planning/goals";
import type { Category } from "@/lib/finance";
import { dateToday } from "@/lib/finance";

export default async function ModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { module } = await params;
  if (!Object.hasOwn(modules, module) || module === "overview") notFound();
  if (module === "imports") {
    const query = await searchParams;
    const number = Number(query.page ?? 1);
    return (
      <ImportsScreen
        page={
          Number.isSafeInteger(number) && number > 0 && number <= 10000
            ? number
            : 1
        }
      />
    );
  }
  if (module === "accounts" || module === "liabilities")
    return (
      <AccountsScreen
        search={await searchParams}
        liabilities={module === "liabilities"}
      />
    );
  if (module === "transactions")
    return <TransactionsScreen search={await searchParams} />;
  if (module === "budgets") {
    const zone = (await accountState()).profile.timezone;
    // Current periods first: reading them records newly crossed alerts.
    const periods = await api<Parameters<typeof BudgetWorkspace>[0]["periods"]>(
      "/budgets/current",
    );
    const [plans, alerts, categories, suggestions] = await Promise.all([
      api<Parameters<typeof BudgetWorkspace>[0]["plans"]>("/budgets"),
      api<Parameters<typeof BudgetWorkspace>[0]["alerts"]>("/budgets/alerts"),
      api<Category[]>("/categories"),
      api<Parameters<typeof BudgetWorkspace>[0]["suggestions"]>("/budgets/suggestions"),
    ]);
    return (
      <BudgetWorkspace
        plans={plans}
        periods={periods}
        alerts={alerts}
        categories={categories}
        suggestions={suggestions}
        month={dateToday(zone).slice(0, 7)}
      />
    );
  }
  if (module === "goals") {
    const [list, categories, hint] = await Promise.all([
      api<{
        goals: Parameters<typeof GoalsWorkspace>[0]["goals"];
        funding: Parameters<typeof GoalsWorkspace>[0]["funding"];
      }>("/goals"),
      api<Category[]>("/categories"),
      api<Parameters<typeof GoalsWorkspace>[0]["hint"]>("/goals/capacity-hint"),
    ]);
    return (
      <GoalsWorkspace
        goals={list.goals}
        funding={list.funding}
        categories={categories}
        hint={hint}
      />
    );
  }
  if (module === "analytics")
    return <LiveOverview search={await searchParams} analytics />;
  if (module === "companion") {
    const access = await api<{
      available: boolean;
      enabled: boolean;
      financialContext: boolean;
      history: boolean;
      externalEducation: boolean;
      localReasoning?: boolean;
    }>("/companion/status").catch(() => undefined);
    return (
      <CompanionPreview
        access={access}
        timezone={(await accountState()).profile.timezone}
      />
    );
  }
  if (module === "settings" || module === "vault") {
    const state = await accountState();
    const email = (await api<{ email: string }>("/users/me")).email;
    return (
      <Settings
        initial={state}
        email={email}
        privacyOnly={module === "vault"}
      />
    );
  }
  const [name, detail, Icon] = modules[module as keyof typeof modules];
  return (
    <section className="panel placeholder">
      <span className="feature-icon">
        <Icon size={24} />
      </span>
      <p className="eyebrow">COMING SOON</p>
      <h1>{name}</h1>
      <p className="muted">{detail}</p>
      <Link href="/dashboard" className="module-return">
        Back to overview
      </Link>
    </section>
  );
}
