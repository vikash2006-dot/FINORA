import { cache } from "react";
import { redirect } from "next/navigation";
import { authConfigured, supabase } from "./supabase";
import type { OnboardingState } from "@finora/shared-types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  extraHeaders?: Record<string, string>,
  cancellation?: AbortSignal,
): Promise<T> {
  if (!authConfigured())
    throw new ApiError(503, "Authentication is unavailable.");
  const auth = await supabase();
  const {
    data: { session },
  } = await auth.auth.getSession();
  if (!session) throw new ApiError(401, "Please sign in again.");
  const deadline = AbortSignal.timeout(
    path.startsWith("/imports") ? 20_000 : 12_000,
  );
  let response: Response;
  try {
    response = await fetch(
      `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1"}${path}`,
      {
        method,
        cache: "no-store",
        signal: cancellation
          ? AbortSignal.any([deadline, cancellation])
          : deadline,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
          ...extraHeaders,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      },
    );
  } catch {
    throw new ApiError(
      503,
      "FINORA could not reach the account service. Try again shortly.",
    );
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      detail?.error?.message ?? "The request could not be completed.",
    );
  }
  return response.json() as Promise<T>;
}

export const accountState = cache(async () => {
  try {
    return await api<OnboardingState>("/onboarding");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401)
      redirect("/sign-in?reason=session");
    throw error;
  }
});
