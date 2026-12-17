"use server";

import { revalidatePath } from "next/cache";
import { ApiError, api } from "./api";

// Phase 7 Pulse, recurring payments, insights and reports. Each route is
// allowlisted with its method: the browser can never reach another endpoint
// through these actions. Simulations and comparisons are read-only.
const uuid = "[a-f0-9-]{36}";
const routes: [RegExp, string[]][] = [
  [new RegExp(`^/pulse/assessments(?:/${uuid})?$`), ["GET", "POST", "DELETE"]],
  [/^\/pulse\/(?:compare|simulate)$/, ["POST"]],
  [/^\/recurring$/, ["GET"]],
  [/^\/recurring\/(?:detect|simulate)$/, ["POST"]],
  [new RegExp(`^/recurring/${uuid}$`), ["GET", "PATCH"]],
  [/^\/insights(?:\?state=(?:active|unread|dismissed|all)(?:&kind=[a-z_]{1,20})?)?$/, ["GET"]],
  [/^\/insights\/(?:generate|bulk)$/, ["POST"]],
  [new RegExp(`^/insights/${uuid}$`), ["PATCH"]],
  [/^\/reports$/, ["POST"]],
  [/^\/reports\/schedule$/, ["PUT"]],
  [new RegExp(`^/reports/${uuid}$`), ["GET", "DELETE"]],
  [new RegExp(`^/reports/${uuid}/export\\?privacy=(?:true|false)$`), ["GET"]],
  [/^\/intelligence\/preferences$/, ["PATCH"]],
];
const messages: Record<number, string> = {
  400: "Check the values, then try again.",
  404: "This item could not be found. It may have been removed.",
  409: "This changed since you loaded it. Reload to see the latest version.",
  429: "Too many requests. Wait a moment and try again.",
  503: "FINORA is busy. Try again in a few seconds.",
};

export type IntelligenceResult = { data?: unknown; error?: string; status?: number };

export async function intelligenceCall(
  path: string,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" = "GET",
  data?: unknown,
): Promise<IntelligenceResult> {
  if (!routes.some(([pattern, methods]) => pattern.test(path) && methods.includes(method)))
    return { error: "Invalid request.", status: 400 };
  try {
    const result = await api<unknown>(path, method, method === "GET" || method === "DELETE" ? undefined : (data ?? {}));
    if (method !== "GET" && !/\/(?:simulate|compare)$/.test(path)) revalidatePath("/dashboard", "layout");
    return { data: result };
  } catch (error) {
    if (error instanceof ApiError)
      return { error: error.status === 400 && error.message ? error.message : (messages[error.status] ?? error.message), status: error.status };
    return { error: "FINORA could not complete this request. Try again.", status: 500 };
  }
}
