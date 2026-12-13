"use server";

import { revalidatePath } from "next/cache";
import { ApiError, api } from "./api";

const endpoint =
  /^\/(accounts|transactions|categories|categorisation-rules)(?:\/[a-f0-9-]{36}(?:\/(archive|restore|adjustments|void|refunds))?)?$/;
export async function financeAction(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  data: unknown,
  key: string,
) {
  if (
    !endpoint.test(path) ||
    !["POST", "PATCH", "DELETE"].includes(method) ||
    !/^[a-f0-9-]{36}$/.test(key)
  )
    return { error: "Invalid financial action." };
  try {
    const result = await api<{ id: string }>(path, method, data, {
      "Idempotency-Key": key,
    });
    revalidatePath("/dashboard", "layout");
    return { id: result.id };
  } catch (error) {
    if (error instanceof ApiError) {
      const messages: Record<number, string> = {
        400: "Check the fields, account types, dates and amounts.",
        404: "This item could not be found.",
        409: "This operation conflicts with the account history or a previous submission.",
      };
      return { error: messages[error.status] ?? error.message };
    }
    return { error: "FINORA could not save this change. Try again." };
  }
}
