import { redirect } from "next/navigation";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { accountState } from "@/lib/api";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const state = await accountState();
  if (!state.completed) redirect("/onboarding");
  return (
    <DashboardShell
      name={state.profile.fullName}
      theme={state.preferences.theme}
    >
      {children}
    </DashboardShell>
  );
}
