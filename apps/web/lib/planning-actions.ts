"use server";

import { revalidatePath } from "next/cache";
import { ApiError, api } from "./api";

// Only budget and goal endpoints; every write carries an idempotency key and,
// for edits, the revision the person reviewed. Simulations are read-only.
const writes =
  /^\/(?:budgets(?:\/[a-f0-9-]{36}(?:\/archive)?)?|budgets\/alerts\/[a-f0-9-]{36}|goals(?:\/[a-f0-9-]{36}(?:\/(?:close|allocations|releases))?)?)$/;
const reads =
  /^\/(?:budgets\/(?:templates\/preview|[a-f0-9-]{36}\/simulate)|goals\/simulations\/(?:projection|expense-reduction|capacity|emergency-essentials))$/;
const views =
  /^\/(?:budgets(?:\/current|\/alerts|\/suggestions)?|budgets\/[a-f0-9-]{36}(?:\/period|\/history)?|goals(?:\/funding|\/capacity-hint)?|goals\/[a-f0-9-]{36})(?:\?[a-zA-Z0-9=&-]{0,80})?$/;

const messages: Record<number, string> = {
  400: "Check the amounts, dates and categories, then try again.",
  404: "This item could not be found. It may have been archived.",
  409: "This changed since you loaded it, or the amount is more than is available. Reload to see the latest figures.",
  429: "Too many requests. Wait a moment and try again.",
};

export type PlanningResult = {
  data?: unknown;
  error?: string;
  status?: number;
};

function failure(error: unknown): PlanningResult {
  if (error instanceof ApiError)
    return { error: messages[error.status] ?? error.message, status: error.status };
  return { error: "FINORA could not complete this request. Try again.", status: 500 };
}

export async function planningWrite(
  path: string,
  method: "POST" | "PATCH",
  data: unknown,
  key: string,
): Promise<PlanningResult> {
  if (!writes.test(path) || !["POST", "PATCH"].includes(method) || !/^[a-f0-9-]{36}$/.test(key))
    return { error: "Invalid planning action.", status: 400 };
  try {
    const result = await api<unknown>(path, method, data, {
      "Idempotency-Key": key,
    });
    revalidatePath("/dashboard", "layout");
    return { data: result };
  } catch (error) {
    return failure(error);
  }
}

/** Hypothetical calculations: nothing is saved. */
export async function planningSimulate(
  path: string,
  data: unknown,
): Promise<PlanningResult> {
  if (!reads.test(path)) return { error: "Invalid simulation.", status: 400 };
  try {
    return { data: await api<unknown>(path, "POST", data) };
  } catch (error) {
    return failure(error);
  }
}

export async function planningRead(path: string): Promise<PlanningResult> {
  if (!views.test(path)) return { error: "Invalid request.", status: 400 };
  try {
    return { data: await api<unknown>(path) };
  } catch (error) {
    return failure(error);
  }
}
