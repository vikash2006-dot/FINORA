"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authSchemas, type AuthFlow } from "./auth-schema";
import { authConfigured, supabase } from "./supabase";

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
export async function authenticate(
  flow: AuthFlow,
  input: unknown,
): Promise<{ error?: string }> {
  if (!Object.hasOwn(authSchemas, flow))
    return { error: "Invalid authentication action." };
  const result = authSchemas[flow].safeParse(input);
  if (!result.success)
    return {
      error: result.error.issues[0]?.message ?? "Check the form and try again.",
    };
  if (!authConfigured())
    return { error: "Authentication is unavailable in this environment." };
  const auth = await supabase();
  const data = result.data as {
    email: string;
    password: string;
    fullName: string;
  };
  if (flow === "sign-up") {
    const { error } = await auth.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        data: {
          full_name: data.fullName,
          acknowledgement_version: "phase1-v1",
        },
        emailRedirectTo: `${appUrl()}/auth/callback`,
      },
    });
    if (
      error &&
      !["user_already_exists", "email_exists"].includes(error.code ?? "")
    )
      return {
        error:
          "We couldn’t start registration. Check the form or try again shortly.",
      };
    redirect("/verify-email");
  }
  if (flow === "sign-in") {
    const { error, data: session } = await auth.auth.signInWithPassword({
      email: data.email,
      password: data.password,
    });
    if (error || !session.user?.email_confirmed_at)
      return {
        error:
          "Unable to sign in. Check your credentials and email verification.",
      };
    redirect("/dashboard");
  }
  if (flow === "forgot-password") {
    await auth.auth.resetPasswordForEmail(data.email, {
      redirectTo: `${appUrl()}/auth/callback?flow=recovery`,
    });
    redirect("/verify-email?flow=recovery");
  }
  const jar = await cookies();
  const { data: verified } = await auth.auth.getUser();
  if (!verified.user || jar.get("finora-recovery")?.value !== verified.user.id)
    return { error: "Open a fresh link from your password reset email." };
  const { error } = await auth.auth.updateUser({ password: data.password });
  if (error)
    return { error: "Unable to update your password. Try a fresh reset link." };
  jar.delete("finora-recovery");
  await auth.auth.signOut({ scope: "global" });
  redirect("/sign-in?reason=reset");
}

export async function signOut() {
  if (authConfigured()) {
    const auth = await supabase();
    await auth.auth.signOut({ scope: "local" });
  }
  (await cookies()).delete("finora-recovery");
  redirect("/sign-in");
}
