import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { amount as amountField, id } from "../finance/domain";
import type { Tx } from "../finance/service";
import { asDate, IntelligenceStore, money, toMinor } from "./common";
import {
  add,
  addDays,
  amountChange,
  confidenceLabel,
  daysBetween,
  detectRecurrence,
  fixed,
  intervalRules,
  isoDay,
  nextDate,
  normalized,
  paise,
  RECURRING_METHODOLOGY,
  whole,
  type Detection,
  type Interval,
  type Payment,
} from "./math";

export const classifications = [
  "digital_subscription",
  "entertainment_subscription",
  "software_subscription",
  "membership",
  "utility",
  "rent",
  "insurance",
  "loan_repayment",
  "recurring_transfer",
  "other_expense",
  "unknown",
] as const;
export type Classification = (typeof classifications)[number];
const subscriptionKinds = new Set<string>(["digital_subscription", "entertainment_subscription", "software_subscription", "membership"]);
const billKinds = new Set<string>(["utility", "rent", "insurance", "other_expense", "unknown"]);
const intervalValues = ["weekly", "biweekly", "monthly", "quarterly", "semiannual", "annual", "custom"] as const;
const day = z.iso.date();

export const recurringCreate = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80),
    classification: z.enum(classifications),
    interval: z.enum(intervalValues),
    intervalDays: z.number().int().min(1).max(400).optional(),
    amount: amountField,
    nextEstimate: day.optional(),
    categoryId: id.optional(),
  })
  .refine((value) => (value.interval === "custom") === (value.intervalDays !== undefined), { message: "Custom intervals need a number of days." });
export const recurringUpdate = z.strictObject({
  expectedRevision: z.number().int().positive(),
  action: z.enum(["confirm", "dismiss", "pause", "resume", "cancel", "archive", "edit"]),
  displayName: z.string().trim().min(1).max(80).optional(),
  classification: z.enum(classifications).optional(),
  interval: z.enum(intervalValues).optional(),
  intervalDays: z.number().int().min(1).max(400).optional(),
  amount: amountField.optional(),
  nextEstimate: day.nullable().optional(),
  categoryId: id.nullable().optional(),
});
export const recurringSimulation = z.strictObject({ ids: z.array(id).min(1).max(50) });

const prefixes = /^(upi|pos|ach|nach|ecs|imps|neft|rtgs|card|debit|purchase|payment|autopay|si|mandate|billdesk|razorpay|paytm|payu)\b[\s\-\/:*#._]*/;
const noise = new Set(["pvt", "ltd", "private", "limited", "india", "inc", "llp", "co", "corp", "the", "payments", "payment", "online", "services", "service", "subscription", "autopay", "bill", "recurring", "mandate", "ref", "txn", "www", "com", "in", "net"]);

/** Stable merchant key: lowercase, payment-rail prefixes, reference numbers and corporate suffixes removed. */
export function normalizeMerchant(raw: string) {
  let value = raw.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").trim();
  for (let index = 0; index < 4; index++) {
    const next = value.replace(prefixes, "");
    if (next === value) break;
    value = next;
  }
  const tokens = value
    .replace(/\.(com|in|net|co|io)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token && !/\d/.test(token) && !noise.has(token) && token.length > 1);
  return tokens.slice(0, 3).join(" ");
}

const keywordRules: [RegExp, Classification][] = [
  [/\b(netflix|hotstar|disney|prime video|spotify|youtube|zee|sonyliv|jiocinema|wynk|gaana|apple music|audible|kindle unlimited|crunchyroll)\b/, "entertainment_subscription"],
  [/\b(google one|google storage|icloud|dropbox|microsoft|office|adobe|github|notion|openai|chatgpt|canva|figma|slack|zoom|grammarly|linkedin premium|1password|bitwarden|aws|vercel)\b/, "software_subscription"],
  [/\b(gym|cult|cultfit|fitness|club|membership|swiggy one|zomato gold|amazon prime|prime membership|flipkart plus)\b/, "membership"],
  [/\b(electricity|bescom|tneb|msedcl|tata power|adani electricity|water|gas|piped gas|igl|mgl|broadband|fibernet|fiber|airtel|jio|vodafone|vi postpaid|bsnl|act|hathway|tata play|dth|mobile bill|postpaid)\b/, "utility"],
  [/\b(rent|landlord|house rent|pg|hostel|nobroker)\b/, "rent"],
  [/\b(insurance|lic|policy|premium|health cover|term plan|hdfc ergo|icici lombard|star health|bajaj allianz|max life)\b/, "insurance"],
  [/\b(news|times|hindu|magazine|medium|substack)\b/, "digital_subscription"],
];
const categoryRules: [RegExp, Classification][] = [
  [/subscri|streaming|ott|entertainment/, "digital_subscription"],
  [/utilit|electric|internet|phone|mobile|bill/, "utility"],
  [/rent|housing/, "rent"],
  [/insur/, "insurance"],
  [/gym|fitness|membership/, "membership"],
];

export function classify(merchantKey: string, categoryName: string | null, flow: "expense" | "transfer" | "repayment"): Classification {
  if (flow === "repayment") return "loan_repayment";
  if (flow === "transfer") return "recurring_transfer";
  for (const [pattern, kind] of keywordRules) if (pattern.test(merchantKey)) return kind;
  const category = (categoryName ?? "").toLowerCase();
  for (const [pattern, kind] of categoryRules) if (pattern.test(category)) return kind;
  return "unknown";
}

type Eligible = Payment & { kind: string; raw: string; key: string; flow: "expense" | "transfer" | "repayment"; categoryId: string | null; categoryName: string | null };
type Record_ = Prisma.RecurringPaymentGetPayload<{ include: { occurrences: true } }>;
const SCAN_DAYS = 400;
const SCAN_LIMIT = 20_000;
const GROUP_LIMIT = 600;

@Injectable()
export class RecurringService {
  constructor(private readonly store: IntelligenceStore) {}

  /**
   * Posted payments eligible for recurrence detection. Excludes reversed and
   * replaced journals and reversals themselves (corrections), refunds,
   * opening balances, adjustments, income, loan disbursements and credit card
   * settlement. Unposted or duplicate statement rows never become journals,
   * so they are excluded by construction.
   */
  async eligible(tx: Tx, owner: string, today: string): Promise<Eligible[]> {
    const from = addDays(today, -SCAN_DAYS);
    const rows = await tx.$queryRaw<
      { id: string; kind: string; date: Date; merchant: string | null; description: string | null; expense: Prisma.Decimal | null; paid: Prisma.Decimal | null; categoryId: string | null; categoryName: string | null; destination: string | null }[]
    >`
      SELECT j.id::text, j.kind, j.effective_date AS date, j.merchant, j.description,
        x.expense, x.paid, x.category_id AS "categoryId", x.category_name AS "categoryName", x.destination
      FROM journal_transactions j
      CROSS JOIN LATERAL (
        SELECT
          sum(CASE WHEN a.classification = 'expense' THEN (CASE le.direction WHEN 'debit' THEN le.amount ELSE -le.amount END) ELSE 0 END) AS expense,
          sum(CASE WHEN a.classification = 'asset' AND le.direction = 'credit' THEN le.amount ELSE 0 END) AS paid,
          (array_agg(c.id::text ORDER BY le.amount DESC) FILTER (WHERE a.classification = 'expense' AND le.direction = 'debit'))[1] AS category_id,
          (array_agg(coalesce(c.name, a.name) ORDER BY le.amount DESC) FILTER (WHERE a.classification = 'expense' AND le.direction = 'debit'))[1] AS category_name,
          (array_agg(a.name ORDER BY le.amount DESC) FILTER (WHERE le.direction = 'debit' AND a.classification IN ('asset', 'liability')))[1] AS destination
        FROM ledger_entries le
        JOIN ledger_accounts a ON a.id = le.ledger_account_id AND a.user_id = le.user_id
        LEFT JOIN transaction_categories c ON c.user_id = a.user_id AND c.ledger_account_id = a.id
        WHERE le.journal_id = j.id AND le.user_id = j.user_id
      ) x
      WHERE j.user_id = ${owner}::uuid
        AND j.effective_date > ${from}::date AND j.effective_date <= ${today}::date
        AND j.kind IN ('expense', 'card_purchase', 'loan_repayment', 'transfer')
        AND j.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_transactions r WHERE r.user_id = j.user_id AND r.reversal_of_id = j.id)
        AND NOT EXISTS (SELECT 1 FROM journal_transactions r WHERE r.user_id = j.user_id AND r.replacement_of_id = j.id)
      ORDER BY j.effective_date DESC, j.id
      LIMIT ${SCAN_LIMIT}`;
    const result: Eligible[] = [];
    for (const row of rows) {
      const flow = row.kind === "loan_repayment" ? "repayment" : row.kind === "transfer" ? "transfer" : "expense";
      const value = flow === "expense" ? (row.expense ? toMinor(row.expense) : 0n) : row.paid ? toMinor(row.paid) : 0n;
      if (value <= 0n) continue;
      const raw = (row.merchant ?? row.description ?? (flow === "expense" ? "" : row.destination ?? "")).trim();
      const key = normalizeMerchant(raw);
      if (!key) continue;
      result.push({ id: row.id, date: isoDay(row.date), amount: value, kind: row.kind, raw, key, flow, categoryId: row.categoryId, categoryName: row.categoryName });
    }
    return result;
  }

  private signature(ids: string[]) {
    return createHash("sha256").update([...ids].sort().join(",")).digest("hex").slice(0, 24);
  }

  private snapshot(record: { status: string; displayName: string; classification: string; interval: string; intervalDays: number | null; amount: Prisma.Decimal | string; nextEstimate: Date | null; categoryId: string | null }) {
    return {
      status: record.status,
      displayName: record.displayName,
      classification: record.classification,
      interval: record.interval,
      intervalDays: record.intervalDays,
      amount: typeof record.amount === "string" ? record.amount : record.amount.toFixed(2),
      nextEstimate: record.nextEstimate ? isoDay(record.nextEstimate) : null,
      categoryId: record.categoryId,
    };
  }

  /**
   * Bounded, idempotent detection: skipped when the ledger has not changed
   * since the last scan. User decisions (confirmed, dismissed, paused,
   * cancelled, archived) are never overwritten; only observations refresh.
   * A dismissed candidate returns to review only when at least the rule's
   * minimum number of new payments has been observed since dismissal.
   */
  async detect(tx: Tx, owner: string, force = false) {
    const ledger = await this.store.ledgerRevision(tx, owner);
    const state = await this.store.scanState(tx, owner);
    if (!force && state.recurring === ledger) return { scanned: false, reason: "No new posted transactions since the last scan.", created: 0, updated: 0, reconsidered: 0 };
    const today = await this.store.today(tx, owner);
    const payments = await this.eligible(tx, owner, today);
    const manual = await tx.recurringPaymentOccurrence.findMany({ where: { userId: owner, recurring: { source: "manual" } }, select: { journalId: true } });
    const claimed = new Set(manual.map((item) => item.journalId));
    const groups = new Map<string, Eligible[]>();
    for (const payment of payments) {
      if (claimed.has(payment.id)) continue;
      const key = payment.flow + "|" + payment.key;
      const list = groups.get(key) ?? [];
      list.push(payment);
      groups.set(key, list);
    }
    const existing = await tx.recurringPayment.findMany({ where: { userId: owner, source: "detected" }, include: { occurrences: true } });
    const byKey = new Map(existing.map((record) => [record.flow + "|" + record.merchantKey, record]));
    let created = 0;
    let updated = 0;
    let reconsidered = 0;
    const candidates = [...groups.entries()].filter(([, list]) => list.length >= 2).slice(0, GROUP_LIMIT);
    for (const [groupKey, list] of candidates) {
      const raws = new Set(list.map((item) => item.raw.toLowerCase()));
      const detection = detectRecurrence(list, raws.size === 1);
      const record = byKey.get(groupKey);
      if (!detection || detection.confidence < 60) continue;
      const sample = list.find((item) => item.id === detection.occurrences.at(-1)!.id)!;
      if (!record) {
        await this.createDetected(tx, owner, sample, detection);
        created += 1;
      } else {
        const result = await this.refresh(tx, owner, record, detection);
        if (result === "reconsidered") reconsidered += 1;
        if (result !== "unchanged") updated += 1;
      }
    }
    await this.store.saveScanState(tx, owner, "recurring", ledger);
    return { scanned: true, payments: payments.length, merchants: groups.size, created, updated, reconsidered, bounded: payments.length >= SCAN_LIMIT || candidates.length >= GROUP_LIMIT };
  }

  private detail(detection: Detection) {
    return {
      factors: detection.factors,
      reasons: detection.reasons,
      label: confidenceLabel(detection.confidence),
      latestChange: detection.latestChange ? { previous: money(detection.latestChange.previous), latest: money(detection.latestChange.latest) } : null,
      methodology: RECURRING_METHODOLOGY,
    };
  }

  private async createDetected(tx: Tx, owner: string, sample: Eligible, detection: Detection) {
    const recordId = randomUUID();
    const display = sample.raw.replace(/\s+/g, " ").slice(0, 80) || sample.key;
    const inserted = await tx.recurringPayment.createMany({
      data: [
        {
          id: recordId,
          userId: owner,
          merchantKey: sample.key.slice(0, 120),
          displayName: display,
          classification: classify(sample.key, sample.categoryName, sample.flow),
          flow: sample.flow,
          source: "detected",
          status: detection.confidence >= 80 ? "detected" : "needs_review",
          interval: detection.interval,
          amount: money(detection.representative),
          amountKind: detection.amountKind,
          categoryId: sample.categoryId,
          monthEnd: detection.monthEnd,
          lastObserved: asDate(detection.lastObserved),
          nextEstimate: asDate(detection.nextEstimate),
          occurrenceCount: detection.occurrences.length,
          confidence: detection.confidence,
          confidenceDetail: this.detail(detection),
          methodology: RECURRING_METHODOLOGY,
          evidenceSignature: this.signature(detection.occurrences.map((item) => item.id)),
        },
      ],
      skipDuplicates: true,
    });
    if (!inserted.count) return;
    await tx.recurringPaymentOccurrence.createMany({
      data: detection.occurrences.map((item) => ({ userId: owner, recurringId: recordId, journalId: item.id, amount: money(item.amount), observedOn: asDate(item.date) })),
      skipDuplicates: true,
    });
    await tx.recurringPaymentEvent.create({ data: { userId: owner, recurringId: recordId, kind: "detected", next: { confidence: detection.confidence, interval: detection.interval }, revision: 1 } });
  }

  private async refresh(tx: Tx, owner: string, record: Record_, detection: Detection): Promise<"unchanged" | "updated" | "reconsidered"> {
    const signature = this.signature(detection.occurrences.map((item) => item.id));
    if (signature === record.evidenceSignature && record.confidence === detection.confidence) return "unchanged";
    const known = new Set(record.occurrences.map((item) => item.journalId));
    const fresh = detection.occurrences.filter((item) => !known.has(item.id));
    const decided = !["detected", "needs_review"].includes(record.status);
    let status = record.status;
    let reconsider = false;
    if (record.status === "dismissed") {
      const dismissedAt = (
        await tx.recurringPaymentEvent.findFirst({ where: { userId: owner, recurringId: record.id, kind: "dismissed" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
      )?.createdAt;
      const after = fresh.filter((item) => !dismissedAt || item.date >= isoDay(dismissedAt));
      if (after.length >= intervalRules[detection.interval].minimum) {
        status = "needs_review";
        reconsider = true;
      }
    } else if (!decided) status = detection.confidence >= 80 ? "detected" : "needs_review";
    const observations = {
      lastObserved: asDate(detection.lastObserved),
      occurrenceCount: detection.occurrences.length,
      confidence: detection.confidence,
      confidenceDetail: {
        ...this.detail(detection),
        ...(record.status === "cancelled" && fresh.some((item) => item.date > isoDay(record.updatedAt)) ? { paymentAfterCancellation: true } : {}),
      },
      evidenceSignature: signature,
      monthEnd: record.scheduleSource === "detected" ? detection.monthEnd : record.monthEnd,
      ...(record.scheduleSource === "detected" ? { nextEstimate: asDate(detection.nextEstimate) } : {}),
      // Unconfirmed candidates follow the evidence; confirmed values belong to the user.
      ...(!decided || reconsider ? { interval: detection.interval, amount: money(detection.representative), amountKind: detection.amountKind } : {}),
    };
    await tx.recurringPayment.update({
      where: { id: record.id },
      data: { ...observations, status, ...(reconsider ? { revision: { increment: 1 } } : {}) },
    });
    await tx.recurringPaymentOccurrence.deleteMany({ where: { userId: owner, recurringId: record.id, source: "detected", journalId: { notIn: detection.occurrences.map((item) => item.id) } } });
    await tx.recurringPaymentOccurrence.createMany({
      data: detection.occurrences.map((item) => ({ userId: owner, recurringId: record.id, journalId: item.id, amount: money(item.amount), observedOn: asDate(item.date) })),
      skipDuplicates: true,
    });
    if (reconsider)
      await tx.recurringPaymentEvent.create({
        data: { userId: owner, recurringId: record.id, kind: "reconsidered", previous: { status: "dismissed" }, next: { status, newPayments: fresh.length }, revision: record.revision + 1 },
      });
    return reconsider ? "reconsidered" : "updated";
  }

  view(record: Prisma.RecurringPaymentGetPayload<object>, today: string) {
    const amount = toMinor(record.amount);
    const interval = record.interval as Interval;
    const value = normalized(amount, interval, record.intervalDays);
    const detail = (record.confidenceDetail ?? {}) as { label?: string; reasons?: string[]; latestChange?: { previous: string; latest: string } | null; factors?: object; paymentAfterCancellation?: boolean };
    const change = detail.latestChange ? amountChange(toMinor(detail.latestChange.previous), toMinor(detail.latestChange.latest), interval, record.intervalDays) : null;
    const next = record.nextEstimate ? isoDay(record.nextEstimate) : null;
    return {
      id: record.id,
      displayName: record.displayName,
      merchantKey: record.merchantKey,
      classification: record.classification,
      group: subscriptionKinds.has(record.classification) ? "subscription" : record.flow === "transfer" ? "transfer" : record.flow === "repayment" ? "repayment" : billKinds.has(record.classification) ? "bill" : "other",
      flow: record.flow,
      source: record.source,
      status: record.status,
      interval: record.interval,
      intervalDays: record.intervalDays,
      amount: money(amount),
      amountKind: record.amountKind,
      monthlyEquivalent: paise(value.monthly),
      annualEquivalent: paise(value.annual),
      categoryId: record.categoryId,
      lastObserved: record.lastObserved ? isoDay(record.lastObserved) : null,
      nextEstimate: next,
      nextEstimateLabel: next ? (record.scheduleSource === "user" ? "Date you entered" : "Estimated from past payments — not a confirmed billing date") : null,
      overdue: next !== null && record.status === "confirmed" && daysBetween(next, today) > (interval === "custom" ? 5 : intervalRules[interval].tolerance),
      occurrenceCount: record.occurrenceCount,
      confidence: record.confidence,
      confidenceLabel: record.confidence === null ? "Added by you" : detail.label ?? confidenceLabel(record.confidence),
      reasons: detail.reasons ?? [],
      priceChange: change
        ? {
            previous: detail.latestChange!.previous,
            latest: detail.latestChange!.latest,
            difference: money(change.difference),
            percent: change.relative ? fixed(change.relative, 2) : null,
            annualImpact: paise(change.annualImpact),
            direction: change.difference > 0n ? "increase" : change.difference < 0n ? "decrease" : "none",
          }
        : null,
      paymentAfterCancellation: Boolean(detail.paymentAfterCancellation),
      revision: record.revision,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async list(tx: Tx, owner: string) {
    const today = await this.store.today(tx, owner);
    const records = await tx.recurringPayment.findMany({ where: { userId: owner }, orderBy: [{ status: "asc" }, { amount: "desc" }] });
    const items = records.map((record) => this.view(record, today));
    const active = items.filter((item) => item.status === "confirmed");
    const sum = (list: typeof items, key: "monthlyEquivalent" | "annualEquivalent") => list.reduce((total, item) => add(total, { n: toMinor(item[key]), d: 1n }), whole(0));
    const totals = (list: typeof items) => ({ count: list.length, monthly: paise(sum(list, "monthlyEquivalent")), annual: paise(sum(list, "annualEquivalent")) });
    const horizon = addDays(today, 30);
    return {
      asOf: today,
      methodology: RECURRING_METHODOLOGY,
      summary: {
        subscriptions: totals(active.filter((item) => item.group === "subscription")),
        bills: totals(active.filter((item) => item.group === "bill")),
        repayments: totals(active.filter((item) => item.group === "repayment")),
        transfers: totals(active.filter((item) => item.group === "transfer")),
        candidates: items.filter((item) => item.status === "detected" || item.status === "needs_review").length,
        priceChanges: active.filter((item) => item.priceChange && item.priceChange.direction === "increase").length,
        note: "Totals include only payments you confirmed. Transfers and loan repayments are shown separately and never counted as subscription spending. Normalized with 52 weeks, 12 months, 4 quarters or 1 year per year.",
      },
      renewals: active
        .filter((item) => item.nextEstimate && item.nextEstimate >= today && item.nextEstimate <= horizon)
        .sort((a, b) => a.nextEstimate!.localeCompare(b.nextEstimate!))
        .map((item) => ({ id: item.id, displayName: item.displayName, date: item.nextEstimate, amount: item.amount, amountKind: item.amountKind, label: item.nextEstimateLabel })),
      items,
    };
  }

  async detailOf(tx: Tx, owner: string, recordId: string) {
    const record = await tx.recurringPayment.findFirst({
      where: { userId: owner, id: recordId },
      include: { occurrences: { orderBy: { observedOn: "desc" }, take: 36 }, events: { orderBy: { createdAt: "desc" }, take: 30 } },
    });
    if (!record) throw new NotFoundException();
    const today = await this.store.today(tx, owner);
    return {
      ...this.view(record, today),
      occurrences: record.occurrences.map((item) => ({ transactionId: item.journalId, date: isoDay(item.observedOn), amount: item.amount.toFixed(2), source: item.source })),
      events: record.events.map((item) => ({ kind: item.kind, previous: item.previous, next: item.next, revision: item.revision, at: item.createdAt.toISOString() })),
      notice: "FINORA never cancels, pauses or changes subscriptions with providers. Status changes here only update your own records.",
    };
  }

  private async category(tx: Tx, owner: string, categoryId?: string | null) {
    if (!categoryId) return;
    const found = await tx.financeCategory.findFirst({ where: { userId: owner, id: categoryId, classification: "expense" }, select: { id: true } });
    if (!found) throw new BadRequestException("Choose one of your expense categories.");
  }

  async create(tx: Tx, owner: string, input: z.infer<typeof recurringCreate>) {
    await this.category(tx, owner, input.categoryId);
    const count = await tx.recurringPayment.count({ where: { userId: owner, source: "manual", status: { not: "archived" } } });
    if (count >= 200) throw new BadRequestException("You can keep up to 200 manual recurring payments.");
    const recordId = randomUUID();
    const flow = input.classification === "loan_repayment" ? "repayment" : input.classification === "recurring_transfer" ? "transfer" : "expense";
    const record = await tx.recurringPayment.create({
      data: {
        id: recordId,
        userId: owner,
        merchantKey: normalizeMerchant(input.displayName) || "manual",
        displayName: input.displayName,
        classification: input.classification,
        flow,
        source: "manual",
        status: "confirmed",
        interval: input.interval,
        intervalDays: input.interval === "custom" ? input.intervalDays : null,
        amount: input.amount,
        categoryId: input.categoryId ?? null,
        nextEstimate: input.nextEstimate ? asDate(input.nextEstimate) : null,
        scheduleSource: "user",
        methodology: RECURRING_METHODOLOGY,
        confirmedAt: new Date(),
      },
    });
    await tx.recurringPaymentEvent.create({ data: { userId: owner, recurringId: recordId, kind: "created", next: this.snapshot(record), revision: 1 } });
    return this.detailOf(tx, owner, recordId);
  }

  async update(tx: Tx, owner: string, recordId: string, input: z.infer<typeof recurringUpdate>) {
    const record = await tx.recurringPayment.findFirst({ where: { userId: owner, id: recordId } });
    if (!record) throw new NotFoundException();
    if (record.revision !== input.expectedRevision) throw new ConflictException("This recurring payment changed since you opened it. Review the latest details and try again.");
    const transitions: Record<string, string[]> = {
      confirm: ["detected", "needs_review", "dismissed", "paused", "archived"],
      dismiss: ["detected", "needs_review"],
      pause: ["confirmed"],
      resume: ["paused", "cancelled"],
      cancel: ["confirmed", "paused"],
      archive: ["confirmed", "paused", "cancelled", "dismissed", "detected", "needs_review"],
      edit: ["detected", "needs_review", "confirmed", "paused"],
    };
    if (!transitions[input.action].includes(record.status)) throw new ConflictException(`A ${record.status.replace("_", " ")} payment cannot be ${input.action === "edit" ? "edited" : input.action + "ed"}.`);
    await this.category(tx, owner, input.categoryId);
    const interval = input.interval ?? record.interval;
    if (interval === "custom" && !(input.intervalDays ?? record.intervalDays)) throw new BadRequestException("Custom intervals need a number of days.");
    const status =
      input.action === "confirm" || input.action === "resume" ? "confirmed"
      : input.action === "dismiss" ? "dismissed"
      : input.action === "pause" ? "paused"
      : input.action === "cancel" ? "cancelled"
      : input.action === "archive" ? "archived"
      : record.status;
    const data: Prisma.RecurringPaymentUpdateInput = {
      status,
      revision: { increment: 1 },
      ...(input.action === "confirm" ? { confirmedAt: new Date() } : {}),
      ...(input.displayName ? { displayName: input.displayName } : {}),
      ...(input.classification ? { classification: input.classification } : {}),
      ...(input.interval ? { interval: input.interval, intervalDays: input.interval === "custom" ? input.intervalDays ?? record.intervalDays : null } : {}),
      ...(input.amount ? { amount: input.amount } : {}),
      ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
      ...(input.nextEstimate !== undefined ? { nextEstimate: input.nextEstimate ? asDate(input.nextEstimate) : null, scheduleSource: input.nextEstimate ? "user" : "detected" } : {}),
    };
    // Moving a schedule forward after a confirmed payment keeps the cadence.
    if (input.action === "resume" && record.nextEstimate && record.scheduleSource === "detected" && isoDay(record.nextEstimate) < (await this.store.today(tx, owner)))
      data.nextEstimate = asDate(nextDate(isoDay(record.nextEstimate), interval as Interval, record.intervalDays, record.monthEnd));
    const next = await tx.recurringPayment.update({ where: { id: record.id }, data });
    await tx.recurringPaymentEvent.create({
      data: {
        userId: owner,
        recurringId: record.id,
        kind: input.action === "confirm" ? "confirmed" : input.action === "dismiss" ? "dismissed" : input.action === "pause" ? "paused" : input.action === "resume" ? "resumed" : input.action === "cancel" ? "cancelled" : input.action === "archive" ? "archived" : "edited",
        previous: this.snapshot(record),
        next: this.snapshot(next),
        revision: next.revision,
      },
    });
    return this.detailOf(tx, owner, record.id);
  }

  /** Hypothetical savings from stopping selected recurring payments. Nothing is cancelled. */
  async simulate(tx: Tx, owner: string, input: z.infer<typeof recurringSimulation>) {
    const ids = [...new Set(input.ids)];
    const records = await tx.recurringPayment.findMany({ where: { userId: owner, id: { in: ids } } });
    if (records.length !== ids.length) throw new NotFoundException();
    const excluded = records.filter((record) => record.flow !== "expense" || !["confirmed", "detected", "needs_review", "paused"].includes(record.status));
    const included = records.filter((record) => !excluded.includes(record));
    let monthly = whole(0);
    let annual = whole(0);
    const items = included.map((record) => {
      const value = normalized(toMinor(record.amount), record.interval as Interval, record.intervalDays);
      monthly = add(monthly, value.monthly);
      annual = add(annual, value.annual);
      return { id: record.id, displayName: record.displayName, interval: record.interval, amount: record.amount.toFixed(2), amountKind: record.amountKind, monthly: paise(value.monthly), annual: paise(value.annual), status: record.status };
    });
    return {
      hypothetical: true,
      items,
      excluded: excluded.map((record) => ({ id: record.id, displayName: record.displayName, reason: record.flow !== "expense" ? "Transfers and loan repayments are not subscription spending." : `Status is ${record.status}.` })),
      monthlyReduction: paise(monthly),
      annualReduction: paise(annual),
      variable: items.some((item) => item.amountKind === "variable"),
      note: "Estimated from representative amounts and normalized intervals. FINORA does not cancel anything; savings depend on cancelling with each provider and any notice periods or prepaid terms.",
    };
  }
}
