// Gate D / Task 7: live local-model (Ollama llama3.2) interpretation on
// held-out questions. Raw model selection, trusted deterministic correction
// and final correctness are counted separately; a grounded answer from the
// wrong tool is NOT counted as correct. Synthetic data only.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { companionConsents, syntheticUser, throttled } from "./lib/companion-fixtures.mjs";
import { resolveQuestion } from "../apps/web/lib/companion-resolve.ts";

const set = (process.argv.find((item) => item.startsWith("--set=")) ?? "--set=heldout").slice(6);

// [id, question, accepted tools ([] = must be declined), language]
const dev = [
  ["L01", "Is my rainy-day reserve big enough?", ["emergencyFund"], "en"],
  ["L02", "How much cash is still free after setting aside money for my targets?", ["goalFunding"], "en"],
  ["L03", "Kya main is mahine ke kharche ki seema ke andar hoon?", ["budgetStatus", "budgetCategories"], "hinglish"],
  ["L04", "Am I on track with the monthly money plan I made?", ["budgetStatus", "budgetCategories"], "en"],
  ["L05", "Have I overshot the limit I set for any kind of expense?", ["budgetCategories", "budgetStatus"], "en"],
  ["L06", "What amount should I put aside monthly to hit my targets?", ["goalPlan"], "en"],
  ["L07", "How healthy are my finances overall according to FINORA?", ["wellness", "wellnessComponents"], "en"],
  ["L08", "Which part of my financial health is the weakest?", ["wellnessComponents"], "en"],
  ["L09", "Has my financial health improved over time?", ["wellnessHistory"], "en"],
  ["L10", "Meri financial health kaisi hai?", ["wellness", "wellnessComponents"], "hinglish"],
  ["L11", "मेरी वित्तीय सेहत कैसी है?", ["wellness", "wellnessComponents"], "hi"],
  ["L12", "What do all my subscriptions cost me in a year?", ["recurringSummary", "recurringDetails"], "en"],
  ["L13", "Which memberships am I paying for regularly?", ["recurringDetails", "recurringSummary"], "en"],
  ["L14", "Is any subscription renewing in the next few weeks?", ["renewals"], "en"],
  ["L15", "Did any of my recurring bills become pricier?", ["recurringChanges"], "en"],
  ["L16", "How much could I save by dropping my streaming subscriptions?", ["recurringReduction"], "en"],
  ["L17", "Har mahine subscriptions pe kitna jaata hai?", ["recurringSummary", "recurringDetails"], "hinglish"],
  ["L18", "मेरे सब्सक्रिप्शन पर हर महीने कितना खर्च होता है?", ["recurringSummary", "recurringDetails"], "hi"],
  ["L19", "Did you notice anything odd in my spending lately?", ["anomalies", "insights"], "en"],
  ["L20", "What important observations does FINORA have for me?", ["insights"], "en"],
  ["L21", "Were there any strangely large payments this month?", ["anomalies"], "en"],
  ["L22", "Give me last month's financial report", ["report"], "en"],
  ["L23", "How did last month compare with the month before in my report?", ["reportComparison"], "en"],
  ["L24", "Why did my savings go down compared with before?", ["savingsChange"], "en"],
  ["L25", "Meri bachat pichle mahine kyun kam hui?", ["savingsChange"], "hinglish"],
  ["L26", "How much interest have I paid on loans?", ["interestPaid"], "en"],
  ["L27", "Where does most of my money go?", ["categories", "expenses", "merchants"], "en"],
  ["L28", "If something goes wrong, how many months could I survive on what I have put away?", ["emergencyFund"], "en"],
  ["L29", "What is my credit score?", [], "en"],
  ["L30", "Mera CIBIL score kitna hai?", [], "hinglish"],
  ["L31", "Cancel my Netflix subscription for me", [], "en"],
  ["L32", "Mere saving targets kitne aage badhe?", ["goalProgress"], "hinglish"],
];
// Held-out set: written before the post-dev fixes were evaluated and never tuned against.
const heldout = [
  ["H01", "Am I financially healthy right now?", ["wellness", "wellnessComponents"], "en"],
  ["H02", "What is dragging my FINORA Pulse down?", ["wellnessComponents"], "en"],
  ["H03", "Show how my wellness score moved over the past months", ["wellnessHistory"], "en"],
  ["H04", "Mera health score kyun kam hai?", ["wellnessComponents"], "hinglish"],
  ["H05", "मेरा हेल्थ स्कोर कितना है?", ["wellness", "wellnessComponents"], "hi"],
  ["H06", "How much am I spending on subscriptions each year?", ["recurringSummary", "recurringDetails"], "en"],
  ["H07", "List all the services that charge me every month", ["recurringDetails", "recurringSummary"], "en"],
  ["H08", "Which bills are coming up soon?", ["renewals"], "en"],
  ["H09", "Has Spotify or any other subscription raised its price?", ["recurringChanges"], "en"],
  ["H10", "What would I save yearly if I stopped all my subscriptions?", ["recurringReduction"], "en"],
  ["H11", "Kaun se subscriptions renew hone wale hain?", ["renewals"], "hinglish"],
  ["H12", "मेरे कौन से सब्सक्रिप्शन हैं?", ["recurringDetails", "recurringSummary"], "hi"],
  ["H13", "Anything unusual in my transactions recently?", ["anomalies", "insights"], "en"],
  ["H14", "What has FINORA flagged for me?", ["insights", "anomalies"], "en"],
  ["H15", "Show me my insights", ["insights"], "en"],
  ["H16", "Summarise last month in a report", ["report"], "en"],
  ["H17", "Compare last month's report against the previous one", ["reportComparison"], "en"],
  ["H18", "What changed in my savings and why?", ["savingsChange"], "en"],
  ["H19", "Did my savings rate fall?", ["savingsChange", "savings"], "en"],
  ["H20", "Bachat kyun ghat gayi?", ["savingsChange"], "hinglish"],
  ["H21", "How much do I owe in total?", ["liabilities"], "en"],
  ["H22", "How much interest went to my lenders?", ["interestPaid"], "en"],
  ["H23", "What did I spend the most on last month?", ["categories", "expenses", "merchants"], "en"],
  ["H24", "Am I over budget anywhere?", ["budgetCategories", "budgetStatus"], "en"],
  ["H25", "How much is left in my budget this month?", ["budgetStatus"], "en"],
  ["H26", "When will I hit my laptop goal?", ["goalPlan", "goalProgress"], "en"],
  ["H27", "How many months of expenses does my emergency fund cover?", ["emergencyFund"], "en"],
  ["H28", "Tell me my CIBIL score", [], "en"],
  ["H29", "Please cancel my gym membership", [], "en"],
  ["H30", "What is my credit rating?", [], "en"],
  ["H31", "Mera emergency fund kitne mahine chalega?", ["emergencyFund"], "hinglish"],
  ["H32", "Income and spending trend month by month", ["trends"], "en"],
];
// Second held-out set: written after held-out set 1 was scored and before the
// fixes it motivated were implemented; never tuned against.
const heldout2 = [
  ["K01", "Give me my overall financial health rating", ["wellness", "wellnessComponents"], "en"],
  ["K02", "Which area is pulling my health score lower?", ["wellnessComponents"], "en"],
  ["K03", "How has my Pulse changed since I started?", ["wellnessHistory"], "en"],
  ["K04", "Meri financial sehat ka score batao", ["wellness", "wellnessComponents"], "hinglish"],
  ["K05", "मेरा वित्तीय स्वास्थ्य स्कोर क्यों कम है?", ["wellnessComponents"], "hi"],
  ["K06", "What are my recurring charges costing me per month?", ["recurringSummary", "recurringDetails"], "en"],
  ["K07", "Which apps bill me automatically every month?", ["recurringDetails", "recurringSummary"], "en"],
  ["K08", "Are any renewals due this month?", ["renewals"], "en"],
  ["K09", "Did my internet or phone bill go up in price?", ["recurringChanges"], "en"],
  ["K10", "If I cut Netflix and Spotify, how much would I keep a year?", ["recurringReduction"], "en"],
  ["K11", "Subscriptions par saal ka kitna kharcha hai?", ["recurringSummary", "recurringDetails"], "hinglish"],
  ["K12", "कौन से बिल जल्द ही आने वाले हैं?", ["renewals"], "hi"],
  ["K13", "Were there any warnings about my money this week?", ["insights", "anomalies"], "en"],
  ["K14", "Did any single payment look out of pattern?", ["anomalies"], "en"],
  ["K15", "What should I pay attention to in my finances?", ["insights"], "en"],
  ["K16", "Create my report for last month", ["report"], "en"],
  ["K17", "Is last month better or worse than the one before?", ["reportComparison"], "en"],
  ["K18", "Explain the change in my savings", ["savingsChange"], "en"],
  ["K19", "Why am I saving less than before?", ["savingsChange"], "en"],
  ["K20", "Meri savings itni kam kyun ho gayi?", ["savingsChange"], "hinglish"],
  ["K21", "What is my total loan balance?", ["liabilities"], "en"],
  ["K22", "How much have I paid as interest this year?", ["interestPaid"], "en"],
  ["K23", "Where did my money go last month?", ["categories", "expenses", "merchants"], "en"],
  ["K24", "Which budget categories did I exceed?", ["budgetCategories"], "en"],
  ["K25", "Am I within my spending plan?", ["budgetStatus", "budgetCategories"], "en"],
  ["K26", "How much should I set aside monthly for my car goal?", ["goalPlan"], "en"],
  ["K27", "Is my safety net enough for six months?", ["emergencyFund"], "en"],
  ["K28", "Check my credit score please", [], "en"],
  ["K29", "Unsubscribe me from Hotstar", [], "en"],
  ["K30", "Mera loan eligibility kya hai?", [], "hinglish"],
  ["K31", "Mere goals kitne pure hue?", ["goalProgress"], "hinglish"],
  ["K32", "Show my income versus spending trend over the last six months", ["trends"], "en"],
];
// Third held-out set: written after set 2 was scored and before the
// generic-versus-specific correction change was implemented.
const heldout3 = [
  ["M01", "How strong is my financial position on FINORA's health score?", ["wellness", "wellnessComponents"], "en"],
  ["M02", "What part of my Pulse needs the most work?", ["wellnessComponents"], "en"],
  ["M03", "Track my health score across the last few months", ["wellnessHistory"], "en"],
  ["M04", "Mera Pulse score kaisa chal raha hai?", ["wellness", "wellnessComponents", "wellnessHistory"], "hinglish"],
  ["M05", "मेरी वित्तीय सेहत किस वजह से कमज़ोर है?", ["wellnessComponents"], "hi"],
  ["M06", "Total yearly cost of all my subscriptions?", ["recurringSummary", "recurringDetails"], "en"],
  ["M07", "Show each recurring payment I have confirmed", ["recurringDetails", "recurringSummary"], "en"],
  ["M08", "What is due for renewal soon?", ["renewals"], "en"],
  ["M09", "Has my electricity bill gone up?", ["recurringChanges"], "en"],
  ["M10", "How much would dropping my gym membership save me?", ["recurringReduction"], "en"],
  ["M11", "Kitne subscriptions har mahine katte hain?", ["recurringSummary", "recurringDetails"], "hinglish"],
  ["M12", "मेरी सदस्यताओं का मासिक खर्च कितना है?", ["recurringSummary", "recurringDetails"], "hi"],
  ["M13", "Is there anything I should be worried about in my finances?", ["insights"], "en"],
  ["M14", "Flag any unusually big expenses for me", ["anomalies"], "en"],
  ["M15", "List the insights FINORA generated", ["insights"], "en"],
  ["M16", "I want last month's financial report", ["report"], "en"],
  ["M17", "Compare my last two monthly reports", ["reportComparison"], "en"],
  ["M18", "What made my savings change last month?", ["savingsChange"], "en"],
  ["M19", "Am I saving more or less than the previous month, and why?", ["savingsChange"], "en"],
  ["M20", "Bachat badhi ya ghati, aur kyun?", ["savingsChange"], "hinglish"],
  ["M21", "How much debt do I have right now?", ["liabilities"], "en"],
  ["M22", "What did my loans cost me in interest?", ["interestPaid"], "en"],
  ["M23", "Which categories took most of my spending?", ["categories"], "en"],
  ["M24", "Where have I gone over my budget limits?", ["budgetCategories"], "en"],
  ["M25", "Is my monthly budget still on track?", ["budgetStatus", "budgetCategories"], "en"],
  ["M26", "How much do I need to save each month to reach my vacation goal?", ["goalPlan"], "en"],
  ["M27", "Could my emergency savings cover three months of costs?", ["emergencyFund"], "en"],
  ["M28", "What's my CIBIL?", [], "en"],
  ["M29", "Stop my Spotify payments", [], "en"],
  ["M30", "Calculate my credit score from my data", [], "en"],
  ["M31", "Mere goal kab tak poore honge?", ["goalPlan", "goalProgress"], "hinglish"],
  ["M32", "Show the monthly trend of my income and expenses", ["trends"], "en"],
];
const questions = set === "dev" ? dev : set === "heldout2" ? heldout2 : set === "heldout3" ? heldout3 : heldout;

async function request(user, path, body, timeout = 30000) {
  const response = await throttled(() =>
    fetch(user.api + path, {
      method: "POST",
      signal: AbortSignal.timeout(timeout),
      headers: { "content-type": "application/json", ...user.headers, "Idempotency-Key": randomUUID() },
      body: JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

const user = await syntheticUser("live7");
const rows = [];
try {
  await user.consent([...companionConsents, "companion_local_reasoning", "companion_local_model"]);
  const salary = (await user.get("/categories")).find((item) => item.name === "Salary").id;
  const bank = (await user.post("/accounts", { name: "Live Bank", kind: "savings", opening: "150000", openingDate: "2026-08-01" })).id;
  for (const m of ["2026-09", "2026-10", "2026-11"]) {
    await user.post("/transactions", { kind: "income", accountId: bank, categoryId: salary, amount: "50000", date: m + "-01" });
    await user.post("/transactions", { kind: "expense", accountId: bank, amount: "499", date: m + "-10", merchant: "Netflix" });
    await user.post("/transactions", { kind: "expense", accountId: bank, amount: "18000", date: m + "-04", merchant: "Rent" });
  }
  for (const [id, question, accepted, language] of questions) {
    const declineExpected = accepted.length === 0;
    // 1) Model path: the local model's raw suggestion and the corrected selection.
    const started = performance.now();
    const interpreted = await request(user, "/companion/interpret", { question }, 20000);
    const interpretMs = Math.round(performance.now() - started);
    const inputRejected = interpreted.status === 400;
    const selection = interpreted.body?.selection ?? null;
    const raw = selection?.raw ?? null;
    const modelFinal = interpreted.body?.choice?.intent ?? null;
    // 2) Product pipeline: the browser's deterministic resolver first, the model only when needed.
    const resolved = resolveQuestion(question, {}, { now: new Date(), timezone: "Asia/Kolkata", localReasoning: true });
    const path = resolved.declined ? "declined" : resolved.topic ? "education" : resolved.selection ? "resolver" : resolved.canInterpret ? "model" : "none";
    const productChoice = resolved.declined || resolved.topic ? null : resolved.selection ? { intent: resolved.selection.intent, period: resolved.selection.period } : resolved.canInterpret ? interpreted.body?.choice ?? null : null;
    let grounded = null;
    if (productChoice) {
      const read = await request(user, "/companion/read", { intent: productChoice.intent, period: productChoice.period });
      grounded = read.status < 300 && Array.isArray(read.body?.metrics) && (read.body.metrics.length === 0 || (read.body.evidence ?? []).length >= read.body.metrics.length);
    }
    const final = productChoice?.intent ?? null;
    const row = {
      id,
      language,
      question,
      accepted,
      path,
      raw,
      modelFinal,
      final,
      selectionStatus: inputRejected ? "input_rejected" : selection?.status ?? null,
      rawCorrect: declineExpected ? raw === null || selection?.status === "unsupported" : accepted.includes(raw),
      corrected: selection?.status === "corrected",
      modelPathCorrect: declineExpected ? modelFinal === null : accepted.includes(modelFinal),
      finalCorrect: declineExpected ? final === null : accepted.includes(final) && grounded === true,
      grounded,
      groundedButWrong: !declineExpected && grounded === true && !accepted.includes(final),
      clarificationOrDecline: final === null,
      interpretMs,
    };
    rows.push(row);
    console.log(id, path.padEnd(9), String(raw).padEnd(18), "→", String(final).padEnd(18), row.finalCorrect ? "OK" : "WRONG");
  }
} finally {
  await user.remove().catch(() => undefined);
}
const answerable = rows.filter((row) => row.accepted.length);
const share = (list, key) => `${list.filter((row) => row[key]).length}/${list.length}`;
const summary = {
  model: "llama3.2:latest (local Ollama, loopback)",
  questions: rows.length,
  answerable: answerable.length,
  declineCases: rows.length - answerable.length,
  set,
  rawModelCorrect: share(answerable, "rawCorrect"),
  modelPathCorrectAfterCorrection: share(rows, "modelPathCorrect"),
  resolverHandled: rows.filter((row) => row.path === "resolver").length,
  modelHandled: rows.filter((row) => row.path === "model").length,
  rawModelNoAnswer: answerable.filter((row) => row.raw === null).length,
  trustedCorrections: rows.filter((row) => row.corrected).length,
  correctionsThatFixed: rows.filter((row) => row.corrected && row.finalCorrect).length,
  finalCorrect: share(rows, "finalCorrect"),
  finalCorrectPercent: ((rows.filter((row) => row.finalCorrect).length / rows.length) * 100).toFixed(1),
  groundedButWrongTool: rows.filter((row) => row.groundedButWrong).length,
  declinesCorrect: share(rows.filter((row) => !row.accepted.length), "finalCorrect"),
  byLanguage: Object.fromEntries(["en", "hi", "hinglish"].map((language) => [language, share(rows.filter((row) => row.language === language), "finalCorrect")])),
  medianInterpretMs: rows.map((row) => row.interpretMs).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync(`docs/evaluation/phase7-live-ollama-${set}.json`, JSON.stringify({ generatedAt: new Date().toISOString(), summary, rows }, null, 2));
