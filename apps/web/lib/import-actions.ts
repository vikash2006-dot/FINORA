"use server";

import { revalidatePath } from "next/cache";
import { api, ApiError } from "./api";

const route =
  /^\/imports\/[\da-f-]{36}(?:\/(?:mapping|password|retry|cancel|confirm|reverse|document|transactions\/(?:[\da-f-]{36}|bulk-review)))$/i;
function failure(error: unknown) {
  const messages: Record<number, string> = {
    400: "Check the file, selected account, or review fields.",
    401: "Sign in to continue.",
    404: "The import or selected record is unavailable.",
    409: "The import has changed or a review requirement is unresolved. Refresh and check approvals, duplicates and reconciliation.",
    413: "The statement exceeds the size limit.",
    429: "Wait a moment before trying again.",
  };
  return {
    error:
      error instanceof ApiError
        ? (messages[error.status] ?? "FINORA could not complete this import.")
        : "FINORA could not complete this import.",
  };
}
export async function uploadStatement(form: FormData) {
  const file = form.get("statement"),
    accountId = form.get("accountId");
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > 2 * 1024 * 1024 ||
    typeof accountId !== "string"
  )
    return { error: "Choose an account and a CSV or PDF up to 2 MB." };
  try {
    const result = await api<{ id: string }>("/imports", "POST", {
      accountId,
      name: file.name,
      content: Buffer.from(await file.arrayBuffer()).toString("base64"),
    });
    revalidatePath("/dashboard/imports");
    return result;
  } catch (error) {
    return failure(error);
  }
}
export async function updateStatement(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  data: unknown,
  key: string,
) {
  if (
    !route.test(path) ||
    !["POST", "PATCH", "DELETE"].includes(method) ||
    !/^[0-9a-f-]{36}$/i.test(key)
  )
    return { error: "Invalid import action." };
  try {
    await api(path, method, data, { "Idempotency-Key": key });
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
