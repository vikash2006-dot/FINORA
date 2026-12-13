import { redirect } from "next/navigation";
import { Brand } from "@/components/layout/brand";
import { Onboarding } from "@/components/forms/onboarding";
import { accountState } from "@/lib/api";

export default async function OnboardingPage() {
  const state = await accountState();
  if (state.completed) redirect("/dashboard");
  return (
    <main className="wizard-page">
      <Brand />
      <Onboarding initial={state} />
    </main>
  );
}
