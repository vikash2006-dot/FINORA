"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { OnboardingState, Theme } from "@finora/shared-types";
import { api, ApiError } from "./api";
import { supabase } from "./supabase";

const mutations = {
  profile: ["/profile", "PATCH"],
  onboardingProfile: ["/onboarding/profile", "PATCH"],
  onboardingFinancial: ["/onboarding/financial-profile", "PATCH"],
  onboardingObjectives: ["/onboarding/objectives", "PUT"],
  onboardingPreferences: ["/onboarding/preferences", "PATCH"],
  onboardingComplete: ["/onboarding/complete", "POST"],
} as const;
function failure(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Something went wrong. Try again shortly.";
}
export async function saveAccount(
  update: keyof typeof mutations,
  data: unknown,
) {
  if (!Object.hasOwn(mutations, update)) return { error: "Invalid update." };
  const [path, method] = mutations[update];
  try {
    return { state: await api<OnboardingState>(path, method, data) };
  } catch (error) {
    return { error: failure(error) };
  }
}
export async function saveConsent(type: string, granted: boolean) {
  if (
    ![
      "ai_processing",
      "analytics",
      "email_notifications",
      "personalised_insights",
    ].includes(type) ||
    typeof granted !== "boolean"
  )
    return { error: "Invalid preference." };
  try {
    await api(`/privacy/consents/${type}`, "PUT", { granted });
    return {};
  } catch (error) {
    return { error: failure(error) };
  }
}
export async function saveTheme(theme: Theme) {
  if (!["light", "dark", "system"].includes(theme))
    return { error: "Invalid theme." };
  try {
    await api("/preferences", "PATCH", { theme });
    (await cookies()).set("finora-theme", theme, {
      path: "/",
      sameSite: "lax",
      secure: process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://"),
      maxAge: 31_536_000,
    });
    return {};
  } catch (error) {
    return { error: failure(error) };
  }
}
export async function exportData() {
  try {
    return { content: JSON.stringify(await api("/privacy/export"), null, 2) };
  } catch (error) {
    return { error: failure(error) };
  }
}
export async function deleteAccount(input: unknown) {
  const result = z
    .strictObject({
      confirmation: z.literal("DELETE"),
      password: z.string().min(1).max(72),
    })
    .safeParse(input);
  if (!result.success)
    return { error: "Enter your password and type DELETE to confirm." };
  try {
    const auth = await supabase();
    const { data } = await auth.auth.getUser();
    if (!data.user?.email) return { error: "Please sign in again." };
    const { error } = await auth.auth.signInWithPassword({
      email: data.user.email,
      password: result.data.password,
    });
    if (error) return { error: "Could not confirm your password." };
    await api("/privacy/account-deletion", "POST", {
      confirmation: result.data.confirmation,
    });
    await auth.auth.signOut({ scope: "local" });
  } catch (error) {
    return { error: failure(error) };
  }
  redirect("/sign-in");
}
