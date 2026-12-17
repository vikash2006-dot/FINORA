"use client";

import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ProposalRequest } from "@/lib/companion-domain";
import { inr } from "@/lib/finance";
import { confirmProposal, proposeChange } from "@/lib/proposal-actions";

type BudgetProposal = {
  kind: "budgetLimit";
  planId: string;
  planName: string;
  expectedRevision: number;
  categoryId: string;
  categoryName: string;
  currentLimit: string | null;
  limit: string;
  overall: string;
  categoryTotalAfter: string;
  exceedsOverall: boolean;
};
type GoalProposal = {
  kind: "goalAllocation";
  goalId: string;
  goalName: string;
  expectedRevision: number;
  allocatedBefore: string;
  target: string;
  amount: string;
  allocatedAfter: string;
  accountId: string | null;
  accounts: { id: string; name: string; unallocated: string }[];
};
type Built = {
  status: "ready" | "needs_choice" | "unavailable" | "invalid" | "insufficient";
  message?: string;
  choices?: string[];
  note?: string;
  proposal?: BudgetProposal | GoalProposal;
};

const money = /^\d{1,9}(\.\d{1,2})?$/;

/**
 * Gate A · a structured proposal the person reviews, edits and confirms.
 * Nothing is written until Confirm; a stale proposal is rejected by the API.
 */
export function ProposalCard({ request }: { request: ProposalRequest }) {
  const [built, setBuilt] = useState<Built | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const field = useId();

  useEffect(() => {
    let live = true;
    void proposeChange(request).then((result) => {
      if (!live) return;
      if (result.error) return setError(result.error);
      const data = result.data as Built;
      setBuilt(data);
      if (data.proposal?.kind === "budgetLimit") setAmount(data.proposal.limit);
      if (data.proposal?.kind === "goalAllocation") {
        setAmount(data.proposal.amount);
        setAccount(data.proposal.accountId ?? data.proposal.accounts[0]?.id ?? "");
      }
    });
    return () => {
      live = false;
    };
  }, [request]);

  if (error) return <p role="alert">{error}</p>;
  if (!built) return <p className="muted small">Preparing a proposal from your records…</p>;
  if (!built.proposal)
    return (
      <div className="proposal-card" role="group" aria-label="Proposed change">
        <p>{built.message}</p>
        {built.choices?.length ? <p className="muted small">Options: {built.choices.join(", ")}. Ask again with one of these names.</p> : null}
      </div>
    );
  const proposal = built.proposal;
  const confirm = () => {
    if (!money.test(amount)) return setError("Enter an amount in rupees, for example 5000 or 5000.50.");
    const body =
      proposal.kind === "budgetLimit"
        ? { kind: proposal.kind, planId: proposal.planId, expectedRevision: proposal.expectedRevision, categoryId: proposal.categoryId, limit: amount }
        : { kind: proposal.kind, goalId: proposal.goalId, expectedRevision: proposal.expectedRevision, allocatedBefore: proposal.allocatedBefore, accountId: account, amount };
    if (proposal.kind === "goalAllocation" && !account) return setError("Choose the account the money is held in.");
    start(async () => {
      setError(null);
      const result = await confirmProposal(body, crypto.randomUUID());
      if (result.error) setError(result.error);
      else setDone(proposal.kind === "budgetLimit" ? `${proposal.categoryName} limit set to ${inr(amount)}.` : `${inr(amount)} reserved for ${proposal.goalName}.`);
    });
  };
  return (
    <div className="proposal-card" role="group" aria-labelledby={`${field}-title`}>
      <h3 id={`${field}-title`}>{proposal.kind === "budgetLimit" ? `Change the ${proposal.categoryName} limit` : `Reserve money for ${proposal.goalName}`}</h3>
      {proposal.kind === "budgetLimit" ? (
        <p>
          In {proposal.planName}: {proposal.currentLimit === null ? "no limit yet" : `currently ${inr(proposal.currentLimit)}`}. Category limits would total {inr(proposal.categoryTotalAfter)} against an overall limit of {inr(proposal.overall)}.
          {proposal.exceedsOverall ? " This is more than the overall limit, so the budget will refuse it unless you allow overallocation on the Budgets page." : ""}
        </p>
      ) : (
        <p>
          {inr(proposal.allocatedBefore)} of {inr(proposal.target)} is reserved now; this would make it {inr(proposal.allocatedAfter)}.
        </p>
      )}
      {built.message && <p className="muted small">{built.message}</p>}
      {done ? (
        <p role="status">
          Done. {done}{" "}
          <Link href={proposal.kind === "budgetLimit" ? "/dashboard/budgets" : "/dashboard/goals"}>{proposal.kind === "budgetLimit" ? "Open Budgets" : "Open Goals"}</Link>
        </p>
      ) : (
        <>
          <label className="field">
            <span>{proposal.kind === "budgetLimit" ? "New limit (₹)" : "Amount to reserve (₹)"}</span>
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          {proposal.kind === "goalAllocation" && (
            <label className="field">
              <span>From the money held in</span>
              <select value={account} onChange={(event) => setAccount(event.target.value)}>
                {proposal.accounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {inr(item.unallocated)} unallocated
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="muted small">{built.note}</p>
          <Button type="button" onClick={confirm} disabled={pending}>
            {pending ? "Applying…" : "Confirm change"}
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
