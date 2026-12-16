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
