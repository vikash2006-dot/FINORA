"use server";

import { revalidatePath } from "next/cache";
import { ApiError, api } from "./api";
import type { ProposalRequest } from "./companion-domain";

// Gate A. Two fixed routes only: build a proposal (read) and confirm one
// (write, with an idempotency key and the reviewed revision). The browser
// never names a path, and no model output reaches either call.
export type ProposalResult = { data?: unknown; error?: string; status?: number };

const messages: Record<number, string> = {
  400: "Check the amount, then try again.",
  403: "Turn on the Companion and its use of your financial records to get proposals.",
  404: "This item could not be found. It may have been archived.",
  409: "This changed after the proposal was made, or the amount is more than is available. Ask again for a fresh proposal.",
  429: "Too many requests. Wait a moment and try again.",
};
const failure = (error: unknown): ProposalResult =>
  error instanceof ApiError
    ? { error: messages[error.status] ?? error.message, status: error.status }
    : { error: "FINORA could not complete this request. Try again.", status: 500 };

export async function proposeChange(request: ProposalRequest): Promise<ProposalResult> {
  try {
    return { data: await api("/companion/proposals", "POST", request) };
  } catch (error) {
    return failure(error);
  }
}

export async function confirmProposal(proposal: Record<string, unknown>, key: string): Promise<ProposalResult> {
  if (!/^[a-f0-9-]{36}$/.test(key)) return { error: "Invalid request.", status: 400 };
  try {
    const data = await api("/companion/proposals/confirm", "POST", proposal, { "Idempotency-Key": key });
    revalidatePath("/dashboard", "layout");
    return { data };
  } catch (error) {
    return failure(error);
  }
}
