"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { PrivateRegion } from "./privacy";
import {
  type FinancialContext,
  interestIllustration,
  topics,
  type Topic,
} from "@/lib/companion-education";

import {
  listCompanionHistory,
  createCompanionHistory,
  openCompanionHistory,
  renameCompanionHistory,
  deleteCompanionHistory,
  type SavedConversation,
  type FinancialReply,
} from "@/lib/companion-actions";
import { FinanceChart } from "@/components/finance/charts";
import { FinancialCard, suggestedQuestions } from "./companion-cards";
import { nextContext, resolveQuestion } from "@/lib/companion-resolve";
import type { ProposalRequest } from "@/lib/companion-domain";
import { ProposalCard } from "./companion-proposal";

type Exchange = {
  question: string;
  topic?: Topic;
  report?: FinancialReply;
  error?: string;
  proposal?: ProposalRequest;
  walkthrough?: boolean;
  regenerateTurnId?: string;
  provider?: "gemini" | "ollama";
};
const walkthroughs: Record<Topic, string> = {
  emergency:
    "List the essential bills you would still need to pay if your income stopped. Compare those costs with the accessible savings you would set aside.",
  budgeting:
    "Put expected income and essential bills in a monthly plan. After the month ends, compare each planned amount with the amount you actually paid.",
  interest:
    "Try the same starting amount, annual rate and term in both modes of the illustration. Compare the interest earned at the end.",
  savings:
    "Start with the income and expenses for one period. Subtract the expenses, then divide that result by the same period’s income if it is positive.",
  cash: "Consider a loan payment split into principal and interest. The full payment moves cash out. Principal reduces what is owed, while interest is an expense.",
  wealth:
    "List the value of what you own and the remaining balances of what you owe. Use the same date for both before subtracting the debts.",
  credit:
    "Use the card balance and limit from the same statement date. If the limit is missing, leave the ratio unavailable.",
  inflation:
    "Compare the price of the same basket of goods at two points in time. A rise in the cost illustrates how purchasing power can change.",
  diversification:
    "Consider how a portfolio with exposure to several industries would respond to trouble in one industry. It can still lose value if a wider market falls.",
  fraud:
    "If a message claims to be from your bank, open the bank’s official site or app yourself and check the request there.",
};
const financialFollowUps = {
  expenses: "How much did I spend?",
  savings: "What is my savings rate?",
  netWorth: "What is my net worth?",
};

const prompts = [
  "What is an emergency fund?",
  "What is compound interest?",
  "What is the difference between cash flow and expenses?",
];

const stages: Record<string, string> = {
  accepted: "Request accepted",
  interpreting: "Resolving the question and reporting period",
  reading: "Retrieving and verifying financial evidence",
  education: "Preparing the education response",
};

async function readCompanion(
  request: Record<string, string | undefined>,
  signal: AbortSignal,
  onProgress?: (stage: string) => void,
): Promise<{
  reply?: FinancialReply;
  message?: string;
  education?: {
    provider: "deterministic" | "ollama" | "gemini";
    presentation: "definition" | "walkthrough";
  };
  interpretation?: { intent: string; period: string };
}> {
  const response = await fetch("/api/companion", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok || !response.body) throw new Error("Companion unavailable");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("Incomplete response");
      buffer += chunk.value;
      if (buffer.length > 64_000) throw new Error("Oversized response");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!part.startsWith("data: ")) continue;
        const event = JSON.parse(part.slice(6));
        if (event.type === "result")
          return {
            reply: event.reply,
            interpretation: event.interpretation,
            education: event.education,
          };
        if (event.type === "error") return { message: event.message };
        if (event.type === "progress") onProgress?.(event.stage);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function savedContext(turn: { intent: string; period: string }) {
  if (
    ["spendingEntity", "accountEntity", "accountHistory"].includes(turn.intent)
  ) {
    try {
      const [period, , , entity] = JSON.parse(turn.period);
      if (typeof period === "string" && typeof entity === "string")
        return { intent: turn.intent, period, entity };
    } catch {
      // The saved reply remains readable if its routing context is unavailable.
    }
  }
  return { intent: turn.intent, period: turn.period };
}

export function CompanionPreview({
  access,
  timezone,
}: {
  timezone: string;
  access?: {
    available: boolean;
    enabled: boolean;
    financialContext: boolean;
    history?: boolean;
    externalEducation?: boolean;
    localReasoning?: boolean;
  };
}) {
  const [messages, setMessages] = useState<Exchange[]>([]);
  const [question, setQuestion] = useState("");
  const [illustration, setIllustration] =
    useState<ReturnType<typeof interestIllustration>>();
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState("Request submitted");
  const [stopNotice, setStopNotice] = useState("");
  const [outcome, setOutcome] = useState("");
  const requestVersion = useRef(0);
  const activeRequest = useRef<
    { id: string; controller: AbortController } | undefined
  >(undefined);
  const conversation = useRef<string | undefined>(undefined);
  const [history, setHistory] = useState<SavedConversation[]>([]);
  const [historyNotice, setHistoryNotice] = useState("");
  const [rename, setRename] = useState<{ id: string; title: string }>();
  const [editingTurn, setEditingTurn] = useState<string>();
  const [historyOffset, setHistoryOffset] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  async function manageHistory(action: () => Promise<void>) {
    setHistoryNotice("");
    try {
      await action();
    } catch {
      setHistoryNotice("FINORA could not update your saved conversations.");
    }
  }
  const context = useRef<FinancialContext | undefined>(undefined);
  const earlierContext = useRef<FinancialContext | undefined>(undefined);
  const personalized = Boolean(
    access?.available && access.enabled && access.financialContext,
  );
  async function ask(value: string, regenerateTurnId?: string) {
    const text = value.trim();
    if (!text || text.length > 300 || pending) return;
    setStopNotice("");
    setProgress("Request submitted");
    setOutcome("");
    const regenerating = Boolean(
      regenerateTurnId && conversation.current && access?.history,
    );
    const resolution = resolveQuestion(
      text,
      {
        lastTopic: messages.at(-1)?.topic,
        context: context.current,
        earlier: earlierContext.current,
      },
      { now: new Date(), timezone, localReasoning: access?.localReasoning },
    );
    const topic = regenerating ? undefined : resolution.topic;
    const selection = regenerating ? undefined : resolution.selection;
    const canInterpret = !regenerating && resolution.canInterpret;
    setQuestion("");
    const append = (exchange: Exchange) =>
      setMessages((previous) => [...previous.slice(-11), exchange]);
    if (!regenerating && resolution.proposal) {
      append({ question: text, proposal: resolution.proposal });
      return;
    }
    if (!regenerating && resolution.declined) {
      append({ question: text, error: resolution.declined });
      return;
    }
    if (personalized && (selection || canInterpret || regenerating)) {
      const version = ++requestVersion.current;
      setPending(true);
      try {
        const active = {
          id: crypto.randomUUID(),
          controller: new AbortController(),
        };
        activeRequest.current = active;
        const result = await readCompanion(
          {
            ...(regenerating
              ? { regenerateTurnId }
              : (selection ?? { question: text, ...(context.current?.intent ? { previousIntent: context.current.intent } : {}) })),
            runId: active.id,
            ...(access?.history
              ? {
                  requestKey: crypto.randomUUID(),
                  ...(!regenerating && editingTurn
                    ? { parentTurnId: editingTurn }
                    : {}),
                  ...(conversation.current
                    ? { conversationId: conversation.current }
                    : {}),
                }
              : {}),
          },
          active.controller.signal,
          (stage) => {
            if (version !== requestVersion.current) return;
            if (stages[stage]) setProgress(stages[stage]);
          },
        );
        if (version !== requestVersion.current) return;
        if (result.reply) {
          earlierContext.current = context.current;
          context.current = nextContext(
            selection ?? result.interpretation,
            result.reply,
          );
          conversation.current = result.reply.conversationId;
          setEditingTurn(undefined);
        }
        append({
          question: text,
          report: result.reply,
          error: result.message,
          regenerateTurnId,
        });
        setOutcome(
          result.reply
            ? "Financial response ready. Completed."
            : "The request failed. Nothing was saved from it.",
        );
      } catch {
        if (version === requestVersion.current) {
          append({
            question: text,
            error: "FINORA could not load the report.",
            regenerateTurnId,
          });
          setOutcome("The request failed. Nothing was saved from it.");
        }
      } finally {
        if (version === requestVersion.current) setPending(false);
      }
      return;
    }
    if (topic && access?.externalEducation) {
      const version = ++requestVersion.current;
      setPending(true);
      try {
        const active = {
          id: crypto.randomUUID(),
          controller: new AbortController(),
        };
        activeRequest.current = active;
        const { education: reply } = await readCompanion(
          { educationTopic: topic, runId: active.id },
          active.controller.signal,
          (stage) => {
            if (version !== requestVersion.current) return;
            if (stages[stage]) setProgress(stages[stage]);
          },
        );
        if (version === requestVersion.current)
          append({
            question: text,
            topic,
            walkthrough: reply?.presentation === "walkthrough",
            provider:
              reply?.provider === "ollama" || reply?.provider === "gemini"
                ? reply.provider
                : undefined,
          });
      } catch {
        if (version === requestVersion.current)
          append({ question: text, topic });
      } finally {
        if (version === requestVersion.current) setPending(false);
      }
      return;
    }
    append({ question: text, topic });
  }
  return (
    <div className="finance-stack">
      <div>
        <h1>FINORA Companion</h1>
        <p className="muted">
          Explore financial concepts and work through hypothetical examples.
        </p>
      </div>
      <div className="companion-layout">
        <PrivateRegion>
          <section className="panel finance-panel">
            <h2>Ask a finance question</h2>
            <div className="button-row">
              {prompts.map((prompt) => (
                <Button
                  key={prompt}
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void ask(prompt)}
                >
                  {prompt}
                </Button>
              ))}
            </div>
            <div role="log" aria-label="Conversation" aria-live="polite">
              {messages.map((message, index) => {
                const response = message.topic
                  ? topics[message.topic]
                  : undefined;
                return (
                  <article className="finance-panel" key={index}>
                    <p>
                      <strong>You</strong> · {message.question}
                    </p>
                    <h3>
                      {message.report?.title ??
                        response?.title ??
                        "Companion response"}
                    </h3>
                    {message.report?.parentTurnId && (
                      <p>
                        New attempt with fresh evidence. The earlier result
                        remains in this conversation.
                      </p>
                    )}
                    {access?.history && message.report?.turnId && (
                      <div className="button-row">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending}
                          onClick={() =>
                            void ask(
                              "Regenerate saved response",
                              message.report?.turnId,
                            )
                          }
                        >
                          Regenerate response
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending}
                          onClick={() => setEditingTurn(message.report?.turnId)}
                        >
                          Edit request
                        </Button>
                      </div>
                    )}
                    {message.error && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                          void ask(message.question, message.regenerateTurnId)
                        }
                      >
                        Retry request
                      </Button>
                    )}
                    {message.report ? (
                      <>
                        {message.report.period && (
                          <p>
                            {message.report.period.from} to{" "}
                            {message.report.period.to}
                          </p>
                        )}
                        {message.report.comparisonPeriod && (
                          <p>
                            Compared with {message.report.comparisonPeriod.from}{" "}
                            to {message.report.comparisonPeriod.to}
                          </p>
                        )}
                        {message.report.chart &&
                          message.report.metrics.length > 1 && (
                            <FinanceChart
                              points={(message.report.chart === "comparison"
                                ? message.report.metrics.slice(0, 2)
                                : message.report.metrics
                              )
                                .filter((metric) => !metric.unit)
                                .map(({ label, value }) => ({
                                  date: label,
                                  value,
                                }))}
                              series={[
                                {
                                  key: "value",
                                  label:
                                    message.report.seriesLabel ??
                                    (message.report.chart === "line"
                                      ? "Net worth"
                                      : "Net spending"),
                                  colour: "var(--chart-primary)",
                                },
                              ]}
                              description={
                                message.report.seriesLabel ??
                                (message.report.chart === "line"
                                  ? "Net worth over time"
                                  : "Recorded spending comparison")
                              }
                              variant={
                                message.report.chart === "line"
                                  ? "line"
                                  : "category"
                              }
                              quiet
                            />
                          )}
                        {message.report.clarification && (
                          <div className="finance-stack">
                            {message.report.clarification.choices.map(
                              (choice) => (
                                <Button
                                  key={choice}
                                  type="button"
                                  variant="outline"
                                  disabled={pending}
                                  onClick={() => void ask(choice)}
                                >
                                  {choice}
                                </Button>
                              ),
                            )}
                          </div>
                        )}
                        <FinancialCard
                          reply={message.report}
                          focusIndex={(() => {
                            const focus =
                              message.report.presentation?.focusEvidenceId;
                            const index = focus
                              ? message.report.presentation!.evidenceIds.indexOf(
                                  focus,
                                )
                              : -1;
                            return index >= 0 ? index : undefined;
                          })()}
                        />
                        {message.report.presentation?.followUp && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={pending}
                            onClick={() => {
                              const topic =
                                message.report?.presentation?.followUp;
                              if (topic) void ask(financialFollowUps[topic]);
                            }}
                          >
                            {
                              financialFollowUps[
                                message.report.presentation.followUp
                              ]
                            }
                          </Button>
                        )}
                        <p className="companion-mode">
                          {message.report.presentation?.mode === "ollama"
                            ? "Response mode · Local Ollama presentation of verified ledger values"
                            : "Response mode · Deterministic ledger response"}
                        </p>
                        {suggestedQuestions(message.report).length > 0 &&
                          index === messages.length - 1 && (
                            <div
                              className="button-row"
                              role="group"
                              aria-label="Suggested follow-up questions"
                            >
                              {suggestedQuestions(message.report)
                                .filter(
                                  (item) =>
                                    message.report?.presentation?.followUp ===
                                      undefined ||
                                    item !==
                                      financialFollowUps[
                                        message.report.presentation.followUp
                                      ],
                                )
                                .map((item) => (
                                  <Button
                                    key={item}
                                    type="button"
                                    variant="outline"
                                    disabled={pending}
                                    onClick={() => void ask(item)}
                                  >
                                    {item}
                                  </Button>
                                ))}
                            </div>
                          )}
                        {Boolean(message.report.evidence?.length) && (
                          <details className="finance-panel">
                            <summary>Evidence details</summary>
                            <ul>
                              {message.report.evidence?.map((item) => (
                                <li key={item.id}>
                                  <strong>{item.metric}</strong>
                                  <p>Source · {item.source}</p>
                                  <p>Calculation · {item.calculation}</p>
                                  {item.period && (
                                    <p>
                                      {item.period.from} to {item.period.to}
                                    </p>
                                  )}
                                  {item.baselinePeriod && (
                                    <p>
                                      Baseline {item.baselinePeriod.from} to{" "}
                                      {item.baselinePeriod.to}
                                    </p>
                                  )}
                                  <p>
                                    Scope ·{" "}
                                    {item.filters.entity ??
                                      "All active accounts and categories"}
                                  </p>
                                  <p>
                                    {item.availability === "limited"
                                      ? "Limited recorded data"
                                      : "Recorded data"}{" "}
                                    · Retrieved{" "}
                                    <time dateTime={item.retrievedAt}>
                                      {item.retrievedAt
                                        .replace("T", " ")
                                        .slice(0, 19)}{" "}
                                      UTC
                                    </time>
                                  </p>
                                </li>
                              ))}
                            </ul>
                            <p>Limitations · {message.report.limitation}</p>
                            <nav
                              aria-label="Financial evidence sources"
                              className="button-row"
                            >
                              <Link href="/dashboard/accounts">Accounts</Link>
                              <Link href="/dashboard/transactions">
                                Transactions
                              </Link>
                              <Link href="/dashboard/analytics">Analytics</Link>
                            </nav>
                          </details>
                        )}
                        <p>{message.report.limitation}</p>
                        <p>
                          Source ·{" "}
                          <Link
                            href={
                              message.report.imports
                                ? "/dashboard/imports"
                                : "/dashboard/analytics"
                            }
                          >
                            {message.report.source}
                          </Link>
                        </p>
                      </>
                    ) : message.proposal ? (
                      <ProposalCard request={message.proposal} />
                    ) : (
                      <p>
                        {message.error ??
                          response?.answer ??
                          "This education workspace can explain concepts such as budgeting, net worth, credit utilization and compound interest. Use your dashboard reports to review your own recorded balances or transactions."}
                      </p>
                    )}
                    {message.topic && message.walkthrough && (
                      <p>{walkthroughs[message.topic]}</p>
                    )}
                    {message.provider && (
                      <small>
                        Presentation selected with{" "}
                        {message.provider === "gemini" ? "Gemini" : "Ollama"}
                      </small>
                    )}
                    {response?.source && (
                      <p>
                        <Link href={response.source.url}>
                          {response.source.title}
                        </Link>
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
            <form
              className="finance-form"
              onSubmit={(event) => {
                event.preventDefault();
                void ask(question);
              }}
            >
              <label className="field">
                Your question
                <textarea
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  maxLength={300}
                  required
                  rows={2}
                />
              </label>
              <div className="button-row">
                <Button disabled={pending || !question.trim()}>
                  Send question
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!messages.length && !pending}
                  onClick={() => {
                    const stoppedVersion = ++requestVersion.current;
                    setStopNotice(
                      pending ? "Cancelled. Stopping the response…" : "",
                    );
                    setOutcome("");
                    const active = pending ? activeRequest.current : undefined;
                    activeRequest.current = undefined;
                    if (active) {
                      active.controller.abort();
                      void fetch(`/api/companion?id=${active.id}`, {
                        method: "DELETE",
                        keepalive: true,
                      })
                        .then(async (response) => {
                          if (!response.ok) return;
                          const outcome: {
                            cancelled: boolean;
                            state?: "completed";
                          } = await response.json();
                          if (requestVersion.current !== stoppedVersion) return;
                          if (outcome.state === "completed")
                            setStopNotice(
                              "The response completed before Stop reached FINORA.",
                            );
                          else if (outcome.cancelled)
                            setStopNotice("Response stopped.");
                        })
                        .catch(() => undefined);
                    }
                    context.current = undefined;
                    earlierContext.current = undefined;
                    conversation.current = undefined;
                    setEditingTurn(undefined);
                    setHistoryOffset(null);
                    setPending(false);
                    setMessages([]);
                  }}
                >
                  {pending ? "Stop response" : "Clear conversation"}
                </Button>
              </div>
              {(pending || stopNotice || outcome) && (
                <p role="status" className="companion-progress">
                  {pending ? progress : stopNotice || outcome}
                </p>
              )}
            </form>
          </section>
        </PrivateRegion>
        <aside className="companion-preview">
          <h2>{personalized ? "Personalized mode" : "Education mode"}</h2>
          <p>
            Your questions clear when you leave this page.{" "}
            {personalized
              ? "FINORA uses your posted ledger for supported questions."
              : "Use Settings to review access to your recorded finances."}
          </p>
          {personalized && (
            <p>
              {access?.history
                ? "Saved conversations expire 30 days after creation."
                : "Temporary mode keeps context on this page without saving a conversation."}
            </p>
          )}
          {editingTurn && (
            <p role="status">
              Send a revised financial question to create a new attempt. The
              original response is kept.{" "}
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingTurn(undefined)}
              >
                Cancel edit
              </Button>
            </p>
          )}
          {access?.history && (
            <PrivateRegion>
              {/* Starting a saved conversation stays one tap away on phones;
                  only the saved list collapses into the drawer. */}
              <div className="companion-history-actions">
                {personalized && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      void manageHistory(async () => {
                        const record = await createCompanionHistory();
                        conversation.current = record.id;
                        context.current = undefined;
                        earlierContext.current = undefined;
                        setEditingTurn(undefined);
                        setHistoryOffset(null);
                        setMessages([]);
                        setHistory((items) => [record, ...items]);
                      })
                    }
                  >
                    New saved conversation
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className="companion-drawer-toggle"
                  aria-expanded={drawer}
                  aria-controls="companion-history"
                  onClick={() => setDrawer((open) => !open)}
                >
                  {drawer
                    ? "Hide saved conversations"
                    : "Show saved conversations"}
                </Button>
              </div>
              <div
                id="companion-history"
                className="companion-history"
                data-open={drawer}
              >
                <h3>Saved conversations</h3>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void manageHistory(async () =>
                      setHistory(await listCompanionHistory()),
                    )
                  }
                >
                  Load history
                </Button>
                {historyNotice && <p role="status">{historyNotice}</p>}
                <ul>
                  {history.map((record) => (
                    <li key={record.id}>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                          void manageHistory(async () => {
                            const saved = await openCompanionHistory(record.id);
                            conversation.current = record.id;
                            setEditingTurn(undefined);
                            setHistoryOffset(saved.nextOffset);
                            const last = saved.turns.at(-1);
                            earlierContext.current = undefined;
                            context.current = last
                              ? {
                                  ...savedContext(last),
                                  ...last.result.period,
                                  compareFrom:
                                    last.result.comparisonPeriod?.from,
                                  compareTo: last.result.comparisonPeriod?.to,
                                }
                              : undefined;
                            setMessages(
                              saved.turns.map((turn) => {
                                const context = savedContext(turn);
                                return {
                                  question:
                                    context.intent +
                                    " · " +
                                    (context.entity ?? context.period),
                                  report: {
                                    ...turn.result,
                                    turnId: turn.id,
                                    parentTurnId: turn.parentTurnId,
                                  },
                                };
                              }),
                            );
                          })
                        }
                      >
                        Open {record.title} · {record.updatedAt.slice(0, 10)}
                      </Button>
                      {rename?.id === record.id ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            void manageHistory(async () => {
                              const result = await renameCompanionHistory(
                                record.id,
                                rename.title,
                              );
                              setHistory((items) =>
                                items.map((item) =>
                                  item.id === result.id
                                    ? { ...item, title: result.title }
                                    : item,
                                ),
                              );
                              setRename(undefined);
                            });
                          }}
                        >
                          <label>
                            Conversation title{" "}
                            <input
                              value={rename.title}
                              required
                              maxLength={80}
                              onChange={(event) =>
                                setRename({
                                  id: record.id,
                                  title: event.target.value,
                                })
                              }
                            />
                          </label>
                          <Button type="submit">Save title</Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setRename(undefined)}
                          >
                            Cancel rename
                          </Button>
                        </form>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending}
                          onClick={() =>
                            setRename({ id: record.id, title: record.title })
                          }
                        >
                          Rename conversation
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                          void manageHistory(async () => {
                            await deleteCompanionHistory(record.id);
                            if (conversation.current === record.id) {
                              conversation.current = undefined;
                              context.current = undefined;
                              earlierContext.current = undefined;
                              setMessages([]);
                            }
                            setHistory((items) =>
                              items.filter((item) => item.id !== record.id),
                            );
                          })
                        }
                      >
                        Delete saved conversation
                      </Button>
                    </li>
                  ))}
                </ul>
                {historyOffset !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      const id = conversation.current;
                      if (!id) return;
                      void manageHistory(async () => {
                        const saved = await openCompanionHistory(
                          id,
                          historyOffset,
                        );
                        if (conversation.current !== id) return;
                        setHistoryOffset(saved.nextOffset);
                        const last = saved.turns.at(-1);
                        if (last)
                          context.current = {
                            ...savedContext(last),
                            ...last.result.period,
                          };
                        setMessages((previous) => [
                          ...previous,
                          ...saved.turns.map((turn) => ({
                            question: turn.intent + " · " + turn.period,
                            report: {
                              ...turn.result,
                              turnId: turn.id,
                              parentTurnId: turn.parentTurnId,
                            },
                          })),
                        ]);
                      });
                    }}
                  >
                    Load more messages
                  </Button>
                )}
              </div>
            </PrivateRegion>
          )}
          <div className="button-row">
            <Link href="/dashboard/analytics">View financial reports</Link>
            <Link href="/dashboard/settings#privacy-settings">
              Companion permissions
            </Link>
          </div>
        </aside>
      </div>
      <PrivateRegion>
        <section className="panel finance-panel">
          <h2>Interest illustration</h2>
          <form
            className="finance-form"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              setIllustration(
                interestIllustration(
                  String(values.get("principal")),
                  String(values.get("rate")),
                  String(values.get("years")),
                  values.get("method") === "compound",
                ),
              );
            }}
          >
            <div className="form-grid">
              <label className="field">
                Starting amount (₹)
                <input
                  name="principal"
                  inputMode="decimal"
                  required
                  defaultValue="10000"
                />
              </label>
              <label className="field">
                Annual rate (%)
                <input
                  name="rate"
                  inputMode="decimal"
                  required
                  defaultValue="5"
                />
              </label>
              <label className="field">
                Years
                <input
                  name="years"
                  inputMode="numeric"
                  required
                  defaultValue="3"
                />
              </label>
              <label className="field">
                Interest method
                <select name="method" defaultValue="compound">
                  <option value="compound">Annual compound interest</option>
                  <option value="simple">Simple interest</option>
                </select>
              </label>
            </div>
            <p className="muted">
              A constant annual rate with no deposits, withdrawals, fees, or
              taxes. Actual returns can differ.
            </p>
            <Button variant="outline">Calculate illustration</Button>
          </form>
          <div role="status">
            {illustration && (
              <p>
                Ending balance <strong>₹{illustration.balance}</strong> ·
                Interest ₹{illustration.interest}
              </p>
            )}
            {illustration === null && (
              <p>
                Enter an amount above zero, a rate from 0 to 100%, and 1 to 30
                years.
              </p>
            )}
          </div>
        </section>
      </PrivateRegion>
    </div>
  );
}
