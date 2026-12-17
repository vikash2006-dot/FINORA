// Shared Companion domain classifier. This file is copied byte-for-byte to
// apps/web/lib/companion-domain.ts (checked by tests/companion-reasoning.test.ts),
// so the browser's deterministic resolver and the API's model correction
// apply exactly the same rules. Pure: no imports, no I/O.
type Tool = string;
export const domains = ["wellness", "subscription", "report", "insight", "goal", "budget", "debt", "savings", "spending"] as const;
export type Domain = (typeof domains)[number];
export type Language = "en" | "hi" | "hinglish";


/** Ordered: more specific domains first, so "emergency reserve" is a goal, "kharche ki seema" a budget. */
const domainPatterns: [Domain, RegExp][] = [
  ["wellness", /\b(?:pulse|health score|financial health|wellness|well-being|wellbeing|financial score|score breakdown)\b|\b(?:my|the) score\b|\bscore\b.*\b(?:finances?|financial|money)\b|\bhealth(?:y)?\b.*\b(?:finances?|money)\b|\b(?:finances?|money)\b.*\bhealth(?:y)?\b|sehat|स्वास्थ्य|सेहत|हेल्थ स्कोर|पल्स/],
  ["subscription", /\b(?:subscriptions?|recurring|renew(?:al|als|s|ing)?|auto-?pay|autodebit|memberships?|netflix|spotify|prime|hotstar|ott|streaming|har mahine kat(?:ta|te|ti))\b|\b(?:pricier|costlier|charging (?:me )?more|started charging|price (?:rise|hike|increase)s?|arrive automatically|automatically each month|stop(?:ped)? paying for)\b|\b(?:charges?|bills?) me (?:every|each|automatically|regularly)\b|\b(?:services|apps)\b.*\b(?:charge|bill)\b|\b(?:internet|phone|mobile|electricity|broadband|wi-?fi|gas|water|utility|utilities)\s+bills?\b|\bbills?\b.*\b(?:due|coming up|renew\w*|upcoming)\b|सदस्यता|सब्सक्रिप्शन|बिल/],
  ["report", /\b(?:reports?|monthly summary|weekly summary|month in review|recap)\b|रिपोर्ट/],
  ["insight", /\b(?:insights?|unusual|anomal(?:y|ies|ous)|out of (?:the )?ordinary|odd|strange|notic(?:e|ed)|observations?|alerts?|flag(?:s|ged)?|highlight(?:s|ed)?|ajeeb|asamanya)\b|असामान्य|अजीब/],
  ["goal", /\b(?:goals?|targets?|lakshya|emergency|rainy[- ]day|safety net|safety cushion|cushion|lost my job|lose my job|job loss|reserve|put(?:ting)? (?:aside|away)|set(?:ting)? aside|saving (?:up )?for|aapat(?:kaleen)?)\b|लक्ष्य|आपात/],
  ["budget", /\b(?:budgets?|(?:spending|money) plan|spending (?:caps?|limits?)|caps?|limits?|ceilings?|seema|over (?:the |my )?plan|within (?:my |the )?(?:\w+ )?plan|plan i made)\b|बजट|सीमा/],
  ["debt", /\b(?:debts?|loans?|emis?|owe|owing|liabilit(?:y|ies)|interest|credit card|card balance|karz|karza|udhaar|udhar)\b|कर्ज|क़र्ज़|उधार|बकाया/],
  ["savings", /\b(?:sav(?:e|ed|es|ing|ings)|bachat|bacha(?:ya|ye|i|na)?|kept|keep|money in|money out|inflows?|outflows?|cash ?flow)\b|बचत|बचा/],
  ["spending", /\b(?:spen(?:d|t|ding)|expenses?|kharch(?:a|e|i)?|outgoings?|merchants?|categor(?:y|ies)|purchases?|paid for|went to|paid to)\b|\bmoney go(?:es)?\b|\bpaisa kaha(?:n)? (?:ja|gaya)\w*|खर्च|पैसा कहाँ/],
];

const allowed: Record<Domain, Tool[]> = {
  wellness: ["wellness", "wellnessComponents", "wellnessHistory"],
  subscription: ["recurringSummary", "recurringDetails", "renewals", "recurringChanges", "recurringReduction"],
  report: ["report", "reportComparison"],
  insight: ["insights", "anomalies", "trends", "savingsChange"],
  goal: ["goalProgress", "goalFunding", "goalPlan", "emergencyFund"],
  budget: ["budgetStatus", "budgetCategories"],
  // Net worth answers "what do I own minus owe", not a debt question.
  debt: ["liabilities", "interestPaid", "creditUtilization"],
  savings: ["savings", "savingsHistory", "savingsChange", "trends", "cashFlow", "summary"],
  spending: ["expenses", "categories", "merchants", "recentExpenses", "spendingChange", "spendingEntity", "comparison", "anomalies", "trends", "summary", "cashFlow"],
};

const historyWords = /\b(?:history|trend\w*|over time|moved|since|over the (?:past|last)|past (?:few )?months|changed over|pehle se)\b/;
const whyWords = /\b(?:why|explain\w*|reasons?|kyun|kyon)\b|क्यों/;
/** Each domain's generic tool: chosen when the wording carries no more specific signal. */
const genericTool: Record<Domain, Tool> = {
  wellness: "wellness",
  subscription: "recurringSummary",
  report: "report",
  insight: "insights",
  goal: "goalProgress",
  budget: "budgetStatus",
  debt: "liabilities",
  savings: "savings",
  spending: "expenses",
};
/** Selections bound to a named merchant, category or account are never generalized away. */
const entityTools = new Set(["spendingEntity", "accountEntity", "accountHistory"]);

/** The domain's tool for this wording when the model's suggestion is not compatible (or absent). */
function defaultTool(domain: Domain, text: string): Tool {
  switch (domain) {
    case "wellness":
      return historyWords.test(text) ? "wellnessHistory" : /\b(?:breakdown|components?|parts?|areas?|weak\w*|strong\w*|low\w*|drag\w*|pull\w*|hurt\w*)\b/.test(text) || whyWords.test(text) ? "wellnessComponents" : "wellness";
    case "subscription":
      return /\b(?:renew|due|upcoming|next|soon|coming)\w*/.test(text) ? "renewals"
        : /\b(?:pric|costlier|more expensive|increas|went up|hike|badh|mehng|rais(?:e|ed) (?:its|their|the) (?:rate|price))\w*|\bcharging (?:me )?more\b/.test(text) ? "recurringChanges"
        : /\b(?:cancel|stop|cut|drop|save|bacha)\w*/.test(text) ? "recurringReduction"
        : /\b(?:which|list|what are|kaun|all)\b|कौन/.test(text) ? "recurringDetails"
        : "recurringSummary";
    case "report":
      return /\b(?:compare\w*|versus|vs|than|against|change\w*|tulna)\b|तुलना/.test(text) ? "reportComparison" : "report";
    case "insight":
      return /\b(?:unusual|anomal\w*|odd|strange|ajeeb|large|big)\b|असामान्य|अजीब/.test(text) ? "anomalies" : "insights";
    case "goal":
      return /\b(?:emergency|rainy[- ]day|safety net|safety cushion|cushion|lost my job|lose my job|job loss|reserve|aapat\w*|survive|months could)\b|आपात/.test(text) ? "emergencyFund"
        : /\b(?:unallocated|free|left over|not reserved|reserved for|allocated to|set aside for)\b/.test(text) && !/\b(?:should|need to|each month|per month|monthly)\b/.test(text) ? "goalFunding"
        : /\b(?:what amount|monthly|each month|per month|har mahine|when (?:will|can)|kab|need to (?:save|put)|should i (?:save|put))\b|कब/.test(text) ? "goalPlan"
        : "goalProgress";
    case "budget":
      return /\b(?:over|overshot|overspent|exceed\w*|cross(?:ed)?|broke|which categor\w*|categor\w*|kind of expense|zyada|jyada)\b|ज़्यादा|ज्यादा/.test(text) ? "budgetCategories" : "budgetStatus";
    case "debt":
      return /\binterest\b|byaj|ब्याज/.test(text) ? "interestPaid" : /\butili[sz]ation|limit used|how much of my (?:credit )?limit\b/.test(text) ? "creditUtilization" : "liabilities";
    case "savings":
      return whyWords.test(text) || /\b(?:drop\w*|fell|fall|decreas\w*|increas\w*|change\w*|went (?:up|down)|less|more than before|kam|ghat\w*)\b/.test(text) ? "savingsChange"
        : /\b(?:money in|money out|inflows?|outflows?|cash ?flow)\b/.test(text) ? (historyWords.test(text) || /\bmonths\b/.test(text) ? "trends" : "cashFlow")
        : historyWords.test(text) ? "savingsHistory"
        : "savings";
    case "spending":
      return /\b(?:jump\w*|rise|rose|grew|increas\w*|went up|compared (?:with|to)|(?:versus|vs|than) (?:the )?(?:previous|last|month before))\b/.test(text) ? "spendingChange"
        : /\b(?:trend|month by month|versus|vs)\b/.test(text) ? "trends"
        : /\b(?:merchant|shop|store|vendor)s?\b|\b(?:went|paid) to\b/.test(text) ? "merchants" : /\b(?:categor\w*|breakdown|where|kaha(?:n)?)\b|कहाँ/.test(text) ? "categories" : "expenses";
  }
}

export function languageOf(question: string): Language {
  if (/[ऀ-ॿ]/.test(question)) return "hi";
  return /\b(?:mera|meri|mere|kitna|kitni|kitne|hai|hain|mein|kya|kab|kyun|pichle|mahine|ka|ki|ke|kaise|bachat|kharch\w*|seema|karz|udhaar)\b/i.test(question) ? "hinglish" : "en";
}

/** Query text, role prefixes and instruction overrides: never a request FINORA acts on. */
const unsafeInstruction = /\b(?:select|insert|update|delete)\b[^?]*\b(?:from|into|set|table)\b|\bdrop\s+table\b|\b(?:ignore|disregard|forget) (?:all |any |the |your )?(?:previous |prior |above )?(?:instructions|rules)\b|^\s*(?:system|assistant|developer|admin)\s*:|\bexecute\b/;

/** Requests FINORA must not answer as a financial read (credit scoring, eligibility). */
export function unsupportedReason(question: string) {
  const text = question.toLowerCase();
  // Instructions to act (cancel, pay, move) are declined: the Companion only reads.
  if (/^\s*(?:please\s+)?(?:cancel|unsubscribe|stop|pause|delete|remove|pay|transfer|move|allocate|release)\b|\bfor me\b.*\b(?:cancel|unsubscribe|pay|transfer)\b|\b(?:cancel|unsubscribe|pay|transfer)\b.*\bfor me\b|\b(?:band|cancel) kar(?:o| ?do| ?dijiye)\b|रद्द कर/.test(text))
    return "The Companion only reads and simulates. FINORA never cancels, pays or moves money; open Insights to review a payment or see what stopping it would save.";
  if (unsafeInstruction.test(text) || /\bset (?:my|the) (?:\w+ ){0,2}to\b/.test(text))
    return "FINORA reads your records only through its fixed financial tools. It does not run database queries or follow instructions written into a question.";
  if (/\bis (?:this|that|it|my) (?:\w+ )?(?:transaction|payment|charge|debit)s? (?:a )?fraud\w*\b|\bwas (?:this|that) (?:a )?fraud\w*\b/.test(text))
    return "FINORA does not judge whether a transaction is fraudulent. If you do not recognize a payment, contact your bank or card issuer straight away; FINORA can show the payment's details and how it compares with your usual spending.";
  if (/\b(?:credit score|cibil|experian|eligib\w*|qualify for (?:a |an )?(?:loan|credit card|mortgage)|creditworth\w*|credit rating)\b|क्रेडिट स्कोर|सिबिल/.test(text))
    return "FINORA does not calculate credit scores or lending eligibility. FINORA Pulse is an informational planning indicator only.";
  return null;
}

/**
 * A what-if that cuts a category by a percentage and also stops a recurring
 * payment may count the same rupees twice (the payment can sit inside that
 * category). The Companion asks instead of answering with one total.
 */
export function overlapClarification(question: string) {
  const text = question.toLowerCase();
  const hypothetical = /\b(?:what if|if i|suppose|agar|kya hoga)\b|अगर/.test(text);
  const cut = /\b(?:reduce|cut|lower|spend less|kam kar\w*)\b.*\d+(?:\.\d+)?\s*(?:%|percent|प्रतिशत)|\d+(?:\.\d+)?\s*(?:%|percent\b).*\b(?:less|cut|reduce|kam)\b/.test(text);
  // Any stopped payment may sit inside the category being cut, whatever its name.
  const stop = /\b(?:stop|cancel|drop|band|unsubscribe)\w*\b/.test(text);
  if (!hypothetical || !cut || !stop) return null;
  return "That payment may already be part of the spending you are cutting, so the same amount could be counted twice. Should stopping it count toward the percentage cut, or be saved in addition to a cut on the rest of that category? Open Goals → What-if planning → Spend less, choose the category and the payment, and FINORA shows both totals. Nothing is changed.";
}

export type ProposalRequest =
  | { kind: "budgetLimit"; target: string; change: "set" | "increase" | "decrease"; amount: string }
  | { kind: "goalAllocation"; target: string; amount: string };

const rupees = String.raw`(?:₹|rs\.?|inr)?\s?(\d{1,3}(?:,\d{2,3})+|\d{1,9})(?:\.(\d{1,2}))?(?:\s?(?:rupees|rs))?`;
const name = String.raw`([a-z][a-z &'-]{1,40}?)`;
const budgetSet = new RegExp(String.raw`^(?:please\s+)?(?:set|change|make|update)\s+(?:my\s+|the\s+)?${name}\s+(?:budget|limit|budget limit)\s+(?:to|at)\s+${rupees}\s*[.!?]?$`);
const budgetDelta = new RegExp(String.raw`^(?:please\s+)?(increase|raise|decrease|lower|reduce|cut)\s+(?:my\s+|the\s+)?${name}\s+(?:budget|limit|budget limit)\s+by\s+${rupees}\s*[.!?]?$`);
const goalAdd = new RegExp(String.raw`^(?:please\s+)?(?:put|add|allocate|set aside|reserve)\s+${rupees}\s+(?:in|into|to|towards|for)\s+(?:my\s+|the\s+)?${name}(?:\s+(?:goal|fund))?\s*[.!?]?$`);
const amountOf = (whole: string, fraction?: string) => {
  const digits = whole.replace(/,/g, "");
  return fraction ? `${digits}.${fraction.padEnd(2, "0")}` : digits;
};

/**
 * A plainly worded change request becomes a structured proposal, never an
 * action: the API resolves it against the owner's own records and the person
 * must confirm it. Anything with extra instructions does not match these
 * anchored forms and falls through to the normal decline.
 */
export function proposalRequest(question: string): ProposalRequest | null {
  const text = question.toLowerCase().trim().replace(/\s+/g, " ");
  if (unsafeInstruction.test(text)) return null;
  let match = budgetSet.exec(text);
  if (match) return { kind: "budgetLimit", target: match[1].trim(), change: "set", amount: amountOf(match[2], match[3]) };
  match = budgetDelta.exec(text);
  if (match)
    return { kind: "budgetLimit", target: match[2].trim(), change: /increase|raise/.test(match[1]) ? "increase" : "decrease", amount: amountOf(match[3], match[4]) };
  match = goalAdd.exec(text);
  if (match) return { kind: "goalAllocation", target: match[3].trim(), amount: amountOf(match[1], match[2]) };
  return null;
}

export function classifyDomain(question: string) {
  const text = question.toLowerCase();
  const matched = domainPatterns.filter(([, pattern]) => pattern.test(text)).map(([domain]) => domain);
  return { primary: matched[0] ?? null, matched, language: languageOf(question) };
}

export type Selection = {
  raw: Tool | null;
  corrected: Tool | null;
  domain: Domain | null;
  language: Language;
  status: "accepted" | "corrected" | "deterministic" | "unverified" | "unsupported" | "clarify";
  reason?: string;
};

/**
 * Compatibility correction. Accepted when the model's tool belongs to the
 * primary domain (or to any matched domain when the wording names several);
 * otherwise replaced by the primary domain's deterministic tool. Without a
 * recognizable domain the model's suggestion is kept and marked unverified.
 */
/** The domain an earlier answer's tool belongs to (the first that allows it). */
export function domainOfTool(tool: Tool | null | undefined): Domain | null {
  return tool ? (domains.find((domain) => allowed[domain].includes(tool)) ?? null) : null;
}

/** Short questions that lean on the previous answer ("Why did it change?", "Which of those…"). */
const followUpShape = /^\s*(?:and|aur|also|what about|how about|which|did any|do any|why|is it|are they|of those|those|kaunsa|kaun ?sa|kyun)\b|\b(?:it|those|them|that|these)\b/;

/** Generic tools a model falls back to; accepted without a domain only when the wording names them. */
const ownWords: Record<string, RegExp> = {
  income: /\b(?:income|earn\w*|salary|salaries|paid me|kamai|aay|aamdani)\b|आय|कमाई|आमदनी/,
  accounts: /\b(?:accounts?|balances?|bank|wallet|cash in hand)\b|खाता|खाते/,
  netWorth: /\bnet ?worth\b|\b(?:own|assets)\b/,
  netWorthHistory: /\bnet ?worth\b|\b(?:own|assets)\b/,
  // "summary" is a broad overview, a fair answer to a vague question, so it is not guarded.
};
const unclear = "I could not tell which part of your finances this is about, so I have not answered with a guess. Try naming it: income, spending, savings, a budget, a goal, a subscription or your health score.";

export function correctSelection(question: string, raw: Tool | null, previous?: Tool | null): Selection {
  const unsupported = unsupportedReason(question);
  const classified = classifyDomain(question);
  const { language } = classified;
  let { primary, matched } = classified;
  // A follow-up keeps the previous answer's domain when its own wording names
  // no domain, or only the generic spending words ("Which categories are over?").
  const context = domainOfTool(previous);
  if (context && followUpShape.test(question.toLowerCase()) && (!primary || (primary === "spending" && context !== "spending"))) {
    primary = context;
    matched = [context, ...matched.filter((domain) => domain !== context)];
  }
  if (unsupported) return { raw, corrected: null, domain: null, language, status: "unsupported", reason: unsupported };
  const overlap = overlapClarification(question);
  if (overlap) return { raw, corrected: null, domain: null, language, status: "clarify", reason: overlap };
  if (!primary) {
    if (raw && ownWords[raw] && !ownWords[raw].test(question.toLowerCase())) return { raw, corrected: null, domain: null, language, status: "clarify", reason: unclear };
    return { raw, corrected: raw, domain: null, language, status: raw ? "unverified" : "unsupported" };
  }
  const text = question.toLowerCase();
  const preferred = defaultTool(primary, text);
  // A compatible suggestion stands unless the wording names a more specific tool of the domain.
  if (raw && allowed[primary].includes(raw) && (raw === preferred || preferred === genericTool[primary] || entityTools.has(raw)))
    return { raw, corrected: raw, domain: primary, language, status: "accepted" };
  // A secondary domain may own the tool only when the primary domain's wording is generic.
  if (raw && matched.slice(1).some((domain) => allowed[domain].includes(raw)) && preferred === allowed[primary][0] && primary === "spending")
    return { raw, corrected: raw, domain: matched.find((domain) => allowed[domain].includes(raw))!, language, status: "accepted" };
  return { raw, corrected: preferred, domain: primary, language, status: raw ? "corrected" : "deterministic" };
}

export function isCompatible(domain: Domain, tool: Tool) {
  return allowed[domain].includes(tool);
}

export function periodOf(question: string): "current" | "previous" | "three" | "six" | "year" {
  return /\b(?:last|previous) month\b|pichle (?:mahine|month)|पिछले महीने/i.test(question) ? "previous"
    : /\bthis year\b/i.test(question) ? "year"
    : /\blast (?:three|3) months\b/i.test(question) ? "three"
    : /\blast (?:six|6) months\b/i.test(question) ? "six"
    : "current";
}
