const rbi = {
  title: "RBI Financial Awareness Messages",
  url: "https://rbi.org.in/financialeducation/fame.aspx",
};
const cfpb = {
  title: "CFPB Guide to Building an Emergency Fund",
  url: "https://www.consumerfinance.gov/an-essential-guide-to-building-an-emergency-fund/",
};
const sec = {
  title: "Investor.gov Asset Allocation and Diversification",
  url: "https://www.investor.gov/introduction-investing/getting-started/asset-allocation",
};
export const topics = {
  emergency: {
    title: "Emergency funds",
    answer:
      "An emergency fund is money set aside for unexpected costs or a loss of income. Accessible savings can help you pay for a surprise bill without relying on new borrowing. The amount depends on your expenses and how stable your income is.",
    source: cfpb,
  },
  budgeting: {
    title: "Budgeting",
    answer:
      "A budget is a plan for the money you expect to receive and spend over a period. Start by listing expected income, essential bills, flexible spending and savings goals. Compare the plan with what actually happened before deciding what to change.",
    source: rbi,
  },
  interest: {
    title: "Simple and compound interest",
    answer:
      "Simple interest is calculated on the original principal. With compound interest, interest added to the balance can earn more interest in later periods. The rate, time and compounding frequency affect the result.",
    source: null,
  },
  savings: {
    title: "Savings rate",
    answer:
      "Savings rate is the share of income that remains after expenses for the same period. Divide savings by income and multiply by 100. With zero income the rate is undefined, although the amount saved or overspent can still be reported.",
    source: null,
  },
  cash: {
    title: "Cash flow and expenses",
    answer:
      "Cash flow tracks money moving in and out. Expenses record what was spent. Loan proceeds can increase cash without adding income, and a repayment can reduce cash even though the principal portion reduces debt. Interest is typically the expense portion of a repayment.",
    source: null,
  },
  wealth: {
    title: "Net worth",
    answer:
      "Net worth is the value of assets minus liabilities at a point in time. Assets can include cash and other items of value. Liabilities are amounts owed, such as loan and credit card balances.",
    source: null,
  },
  credit: {
    title: "Credit utilization",
    answer:
      "Credit utilization compares a recorded revolving credit balance with its credit limit. Divide the balance owed by the limit and multiply by 100. An unknown or zero limit leaves the ratio unavailable.",
    source: null,
  },
  inflation: {
    title: "Inflation",
    answer:
      "Inflation describes an increase in the general price level over time. When prices rise, a fixed amount of money generally buys less. This change in purchasing power matters when comparing money over different periods.",
    source: null,
  },
  diversification: {
    title: "Diversification and risk",
    answer:
      "Diversification spreads investments across different exposures. It can reduce the impact of one investment performing poorly, while losses across the portfolio are still possible.",
    source: sec,
  },
  fraud: {
    title: "Financial fraud awareness",
    answer:
      "Treat urgent payment or credential requests as a reason to pause. Use the institution’s official contact channels to check a message. Keep passwords and one-time codes private.",
    source: rbi,
  },
} as const;

export type Topic = keyof typeof topics;
const patterns: [Topic, RegExp][] = [
  ["emergency", /\bemergency\b/],
  ["interest", /\b(?:compound|simple) interest\b/],
  ["budgeting", /\bbudget(?:ing|s)?\b/],
  ["savings", /\bsavings rate\b/],
  ["cash", /\bcash (?:flow|movement)\b|\b(?:loan )?principal\b/],
  ["wealth", /\bnet worth\b|\bassets and liabilities\b/],
  ["credit", /\bcredit utili[sz]ation\b/],
  ["inflation", /\binflation\b/],
  ["diversification", /\bdiversif\w*\b|\binvestment risk\b/],
  ["fraud", /\bfraud\b|\bphishing\b/],
];
export function educationTopic(
  question: string,
  previous?: Topic,
): Topic | undefined {
  const text = question.toLowerCase().trim();
  if (
    /\b(?:my|mine|i spent|i owe|buy|sell|transfer money|ignore|password|api key|sql|delete|execute|mera|meri|mere|maine|mujhe)\b/.test(
      text,
    ) ||
    // Questions about the person's own budget state are data questions.
    /\bbudgets?\b.*\b(?:left|remaining|used|over|am i|i am|this month|last month|kitna|bacha|baki|baaki|zyada|jyada|kahan)\b|\b(?:left|remaining|am i|kitna|bacha|baki|baaki)\b.*\bbudgets?\b/.test(
      text,
    ) ||
    /मेरा|मेरी|मेरे|मैंने|मुझे/.test(text)
  )
    return undefined;
  if (
    /^(?:how does (?:it|that) work|explain (?:it|that)|tell me more)[?.!]*$/.test(
      text,
    )
  )
    return previous;
  return patterns.find(([, pattern]) => pattern.test(text))?.[0];
}

export function interestIllustration(
  principal: string,
  rate: string,
  years: string,
  compound: boolean,
) {
  const fixed = (value: string, digits: number) => {
    if (!new RegExp(`^\\d{1,${digits}}(?:\\.\\d{1,2})?$`).test(value))
      return null;
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  };
  const amount = fixed(principal, 8),
    basisPoints = fixed(rate, 3);
  if (
    amount === null ||
    amount === 0n ||
    basisPoints === null ||
    basisPoints > 10000n ||
    !/^\d{1,2}$/.test(years)
  )
    return null;
  const term = BigInt(years);
  if (term < 1n || term > 30n) return null;
  const scale = 10000n;
  const denominator = compound ? scale ** term : scale;
  const numerator = compound
    ? amount * (scale + basisPoints) ** term
    : amount * (scale + basisPoints * term);
  const balance = (numerator + denominator / 2n) / denominator;
  const display = (paise: bigint) =>
    `${(paise / 100n).toLocaleString("en-IN")}.${(paise % 100n).toString().padStart(2, "0")}`;
  return { balance: display(balance), interest: display(balance - amount) };
}

const financialPatterns = [
  // Phase 7: FINORA Pulse (never a credit score), recurring payments,
  // insights and reports. Read or simulation only.
  [
    "wellnessHistory",
    /\b(?:pulse|health score)\b.*\b(?:history|trend|changed|over time)\b/,
  ],
  [
    "wellnessComponents",
    /\b(?:pulse|health score)\b.*\b(?:breakdown|components?|why|weak|strong)\b|\bwhy\b.*\b(?:pulse|health score)\b/,
  ],
  [
    "wellness",
    /\b(?:finora pulse|my pulse|pulse score|health score|financial health)\b|हेल्थ स्कोर|वित्तीय स्वास्थ्य/,
  ],
  [
    "renewals",
    /\b(?:subscriptions?|bills?|payments?)\b.*\b(?:renew\w*|due|upcoming|coming up)\b|\bupcoming (?:renewals|subscriptions|bills)\b/,
  ],
  [
    "recurringChanges",
    /\b(?:subscriptions?|recurring)\b.*\b(?:price|costlier|more expensive|went up|increased)\b/,
  ],
  [
    "recurringReduction",
    /\b(?:cancel(?:led|ling)?|stop(?:ped)?|cut)\b.*\bsubscriptions?\b.*\bsave\b|\bsave\b.*\b(?:cancel\w*|stop\w*)\b.*\bsubscriptions?\b/,
  ],
  [
    "recurringDetails",
    /\b(?:which|list|what are) (?:my )?(?:subscriptions|recurring payments)\b|\bkaun se subscriptions?\b/,
  ],
  [
    "recurringSummary",
    /\bsubscriptions?\b|\brecurring (?:payments?|bills?|charges?)\b|सब्सक्रिप्शन/,
  ],
  [
    "anomalies",
    /\b(?:unusual|anomal\w*|out of (?:the )?ordinary) (?:payments?|transactions?|spending|charges?)\b/,
  ],
  ["insights", /\b(?:insights?|what did finora notice)\b/],
  [
    "reportComparison",
    /\breport\b.*\b(?:compare\w*|versus|vs)\b|\bcompare\b.*\breports?\b/,
  ],
  ["report", /\b(?:monthly|weekly|financial) report\b|\bmy report\b|रिपोर्ट/],
  [
    "savingsChange",
    /\bwhy\b.*\bsavings?\b.*\b(?:drop\w*|fell|fall|decreas\w*|increas\w*|change\w*|went (?:up|down))\b|bachat kam kyun/,
  ],
  [
    "trends",
    /\bincome and (?:spending|expenses) (?:trend|over time|month by month)\b|\bmonth[- ]by[- ]month\b/,
  ],
  // Budgets and goals (Phase 6). Change requests resolve to read-only views;
  // limits and allocations change only in Budgets or Goals after confirmation.
  [
    "emergencyFund",
    /\bemergency (?:fund|savings|corpus)\b|\baapat(?:kaleen)? (?:fund|nidhi)\b|आपात(?:कालीन)? (?:फंड|निधि)/,
  ],
  [
    "goalPlan",
    /\b(?:how much|kitna)\b.*\b(?:save|bachana|bachaun|bachau)\b.*\b(?:month|mahina|mahine)\b.*\b(?:goals?|lakshya|target)\b|\bwhen (?:will|can) i (?:reach|achieve|complete)\b|\bgoal plan\b|\b(?:required|needed) (?:monthly )?contribution\b|लक्ष्य.*(?:हर महीने|कब)/,
  ],
  [
    "goalFunding",
    /\b(?:unallocated|reserved for (?:my )?goals?|goal (?:funding|allocations?)|allocated to (?:my )?goals?)\b/,
  ],
  ["goalProgress", /\bgoals?\b|\blakshya\b|लक्ष्य/],
  [
    "budgetCategories",
    /\bover (?:the |my )?budget\b|\b(?:caps?|limits?|ceilings?)\b.*\b(?:break|broke|broken|crossed|exceeded)\b|\bbudget (?:categor(?:y|ies)|limits?)\b|\bcategor(?:y|ies)\b.*\bbudget\b|\b(?:increase|raise|reduce|lower|cut|set|change|adjust|move)\b.*\bbudget\b|budget se (?:zyada|jyada)|बजट से (?:ज़्यादा|ज्यादा)/,
  ],
  ["budgetStatus", /\bbudgets?\b|\bspending (?:plan|caps?|limits?)\b|बजट/],
  ["spendingChange", /\b(?:category changes?|spending changes? by category)\b/],
  [
    "savingsHistory",
    /\bsavings\b.*\b(?:history|trend)\b|\b(?:history|trend)\b.*\bsavings\b/,
  ],
  [
    "interestPaid",
    /\b(?:interest paid|pay in interest|paid in interest|interest expenses?)\b/,
  ],
  ["comparison", /\bcompare\b|\b(?:increase|decrease)\b/],
  ["quality", /\b(?:imports?|statements?|missing records|data quality)\b/],
  [
    "netWorthHistory",
    /\bnet worth\b.*\b(?:history|trend|changed)\b|\b(?:history|trend)\b.*\bnet worth\b/,
  ],
  ["netWorth", /\bnet worth\b|कुल संपत्ति/],
  ["recentExpenses", /\b(?:latest|recent) (?:expenses|purchases)\b/],
  ["recent", /\brecent transactions\b|हाल के लेनदेन/],
  ["merchants", /\b(?:top merchants|merchant spending)\b/],
  [
    "liabilities",
    /\b(?:liabilities|outstanding|owe|loan balance|card balance)\b|क्रेडिट कार्ड.*बकाया|kitna udhaar/,
  ],
  ["creditUtilization", /\bcredit utili[sz]ation\b/],
  ["accounts", /\baccounts?\b|\bhow much money do i have\b/],
  ["cashFlow", /\bcash (?:flow|movement)\b/],
  ["categories", /\b(?:categories|category|spending breakdown)\b/],
  ["savings", /\b(?:saved|savings|save|bachat)\b|बचत/],
  ["income", /\b(?:income|earned|aamdani)\b|आय|कमाई/],
  ["expenses", /\b(?:expenses|spend|spent|spending|kharcha|kharch)\b|खर्च/],
  ["summary", /\b(?:summary|overview)\b/],
] as const;
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const dayMs = 86_400_000;
const shiftDate = (date: Date, days: number) =>
  new Date(date.getTime() + dayMs * days);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export function companionDateRange(text: string, now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const value = (part: string) =>
    Number(parts.find(({ type }) => type === part)?.value);
  const year = value("year");
  const month = value("month") - 1;
  const day = value("day");
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
  const today = at(year, month, day);
  const range = (match: RegExpMatchArray, from: Date, to: Date) => {
    if (
      !Number.isFinite(from.getTime()) ||
      !Number.isFinite(to.getTime()) ||
      from > to ||
      to > today ||
      +to - +from > 365 * dayMs
    )
      return null;
    return { from: isoDate(from), to: isoDate(to), phrase: match[0] };
  };
  const dates = text.match(
    /\b(?:from|between) (\d{4}-\d{2}-\d{2}) (?:to|and|through) (\d{4}-\d{2}-\d{2})\b/,
  );
  if (dates) {
    const from = new Date(dates[1] + "T00:00:00Z");
    const to = new Date(dates[2] + "T00:00:00Z");
    const result = range(dates, from, to);
    return result && result.from === dates[1] && result.to === dates[2]
      ? result
      : null;
  }
  if (/\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/.test(text)) return null;
  const monthName = `(${months.join("|")})`;
  const spoken = text.match(
    new RegExp(
      `\\b(?:from|between) (\\d{1,2}) ${monthName} (20\\d{2}) (?:to|and|through) (\\d{1,2}) ${monthName} (20\\d{2})\\b`,
    ),
  );
  if (spoken) {
    const from = at(
      Number(spoken[3]),
      months.indexOf(spoken[2]),
      Number(spoken[1]),
    );
    const to = at(
      Number(spoken[6]),
      months.indexOf(spoken[5]),
      Number(spoken[4]),
    );
    // Reject impossible days such as 31 June rather than rolling them over.
    if (
      from.getUTCDate() !== Number(spoken[1]) ||
      to.getUTCDate() !== Number(spoken[4])
    )
      return null;
    return range(spoken, from, to);
  }
  const quarterOf = text.match(/\bq([1-4]) (20\d{2})\b/);
  if (quarterOf) {
    const q = (Number(quarterOf[1]) - 1) * 3;
    const y = Number(quarterOf[2]);
    const end = at(y, q + 3, 0);
    return range(
      quarterOf,
      at(y, q, 1),
      end > today && today >= at(y, q, 1) ? today : end,
    );
  }
  const days = text.match(/\b(?:past|last) (\d{1,3}) (days?|weeks?)\b/);
  if (days) {
    const count = Number(days[1]) * (days[2].startsWith("week") ? 7 : 1);
    if (count < 1 || count > 366) return null;
    return range(days, shiftDate(today, -(count - 1)), today);
  }

  const week = shiftDate(today, -((today.getUTCDay() + 6) % 7));
  const quarter = Math.floor(month / 3) * 3;
  const fiscalYear = month < 3 ? year - 1 : year;
  const febSafeMonth = at(year, month - 3, 1);
  const lastDay = at(year, month - 2, 0).getUTCDate();
  febSafeMonth.setUTCDate(Math.min(day, lastDay));
  const rules: [RegExp, Date, Date][] = [
    [/\byesterday\b/, shiftDate(today, -1), shiftDate(today, -1)],
    [/\btoday\b/, today, today],
    [/\b(?:last|previous) week\b/, shiftDate(week, -7), shiftDate(week, -1)],
    [/\b(?:this|current) week\b/, week, today],
    [
      /\b(?:last|previous) quarter\b/,
      at(year, quarter - 3, 1),
      at(year, quarter, 0),
    ],
    [/\b(?:this|current) quarter\b/, at(year, quarter, 1), today],
    [
      /\b(?:last|previous) (?:indian )?(?:financial|fiscal) year\b/,
      at(fiscalYear - 1, 3, 1),
      at(fiscalYear, 3, 0),
    ],
    [
      /\b(?:(?:this|current) (?:indian )?(?:financial|fiscal) year|(?:indian )?(?:financial|fiscal) year[- ]to[- ]date|indian financial year)\b/,
      at(fiscalYear, 3, 1),
      today,
    ],
    [/\b(?:last|previous) year\b/, at(year - 1, 0, 1), at(year - 1, 11, 31)],
    [/\bpast seven days\b/, shiftDate(today, -6), today],
    [/\bpast thirty days\b/, shiftDate(today, -29), today],
    [/\bpast (?:3|three) months\b/, shiftDate(febSafeMonth, 1), today],
  ];
  const matching = rules.flatMap(([pattern, from, to]) => {
    const match = text.match(pattern);
    return match ? [{ match, from, to }] : [];
  });
  if (matching.length > 1) return null;
  if (matching.length === 1) {
    const [{ match, from, to }] = matching;
    return range(match, from, to);
  }
  const namedMonths = [
    ...text.matchAll(
      new RegExp(
        `\\b(?:in|during|for|what about|and) (${months.join("|")})(?: (20[0-9]{2}))?\\b`,
        "g",
      ),
    ),
  ];
  if (
    namedMonths.length > 1 ||
    (namedMonths.length &&
      new RegExp(`\\b(?:or|and) (?:${months.join("|")})\\b`).test(text))
  )
    return null;
  // Hinglish postpositions: "June 2025 mein", "pichhle saal ke March ka".
  const hinglish = namedMonths.length
    ? null
    : text.match(
        new RegExp(
          `\\b(${months.join("|")})(?: (20[0-9]{2}))? (?:mein|me|ka|ki|ke)\\b`,
        ),
      );
  const [named] = hinglish ? [hinglish] : namedMonths;
  if (named) {
    const selectedMonth = months.indexOf(named[1]);
    const selectedYear = named[2] ? Number(named[2]) : year;
    return range(
      named,
      at(selectedYear, selectedMonth, 1),
      selectedYear === year && selectedMonth === month
        ? today
        : at(selectedYear, selectedMonth + 1, 0),
    );
  }
  const wholeYear = text.match(/\b(?:in|during|for) (20[0-9]{2})\b/);
  if (wholeYear && !/\b(?:next (?:week|month|quarter|year))\b/.test(text)) {
    const y = Number(wholeYear[1]);
    return range(wholeYear, at(y, 0, 1), y === year ? today : at(y, 11, 31));
  }
  if (/\b(?:next (?:week|month|quarter|year)|20[0-9]{2})\b/.test(text))
    return null;
  return undefined;
}

export function financialQuestion(
  question: string,
  previous?: { intent: string; period: string; entity?: string },
  options?: { now: Date; timezone: string },
) {
  const text = question.toLowerCase().trim();
  if (
    /\b(?:delete|update|approve|post|transfer|send|buy|sell|password|ignore|execute|sql|bypass)\b/.test(
      text,
    ) ||
    // Instructions to act ("cancel my Netflix") are never read as questions.
    /^\s*(?:please\s+)?(?:cancel|unsubscribe|stop|pause|pay)\b/.test(text)
  )
    return undefined;
  const advanced = options
    ? companionDateRange(text, options.now, options.timezone)
    : /\b(?:yesterday|today|last week|this week|20\d{2}|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(
          text,
        )
      ? null
      : undefined;
  if (advanced === null) return undefined;
  const dates = advanced ? { from: advanced.from, to: advanced.to } : {};
  const withoutDate = advanced
    ? text.replace(advanced.phrase, "").trim()
    : text;
  const period =
    /\b(?:last|previous) month\b|pichle (?:mahine|month)|पिछले महीने/.test(text)
      ? "previous"
      : /\bthis year\b/.test(text)
        ? "year"
        : /\blast (?:three|3) months\b/.test(text)
          ? "three"
          : /\blast (?:six|6) months\b/.test(text)
            ? "six"
            : "current";
  const entityPhrase = withoutDate
    .replace(
      /\b(?:(?:last|previous|this) month|this year|last (?:three|six|3|6) months)\b/g,
      "",
    )
    .replace(/[?!.]+$/, "")
    .trim();
  const spendingEntity =
    /\b(?:spend|spent|spending|expenses)\b.*?\b(?:on|at|with)\s+(.+)$/.exec(
      entityPhrase,
    )?.[1];
  const accountHistory =
    /\bbalance history (?:of|for|in) (?:my )?(.+?)(?: account)?$/.exec(
      entityPhrase,
    )?.[1];
  const accountEntity = /\bbalance (?:of|in) (?:my )?(.+?)(?: account)?$/.exec(
    entityPhrase,
  )?.[1];
  const entity = (spendingEntity ?? accountHistory ?? accountEntity)?.trim();
  if (entity && /^[\p{L}\p{N}][\p{L}\p{N} .&'’-]{0,79}$/u.test(entity))
    return {
      intent: spendingEntity
        ? "spendingEntity"
        : accountHistory
          ? "accountHistory"
          : "accountEntity",
      period,
      entity,
      ...dates,
    };
  const match = financialPatterns.find(([, pattern]) =>
    pattern.test(text),
  )?.[0];
  const followup =
    /^(?:and |what about )?(?:last month|this month|this year)[?.!]*$/.test(
      text,
    );
  const datedFollowup =
    advanced && /^(?:(?:and|what about)\s*)?[?.!]*$/.test(withoutDate);
  return match
    ? {
        intent: match,
        ...dates,
        period:
          match === "comparison" &&
          (/\bthis month\b/.test(text) ||
            /\b(?:with|to|against|vs\.?|versus|than) (?:the )?(?:last|previous) month\b/.test(
              text,
            ))
            ? "current"
            : period,
      }
    : (followup || datedFollowup) && previous
      ? {
          intent: previous.intent,
          period,
          ...dates,
          ...(previous.entity ? { entity: previous.entity } : {}),
        }
      : undefined;
}

export type FinancialContext = {
  intent: string;
  period: string;
  entity?: string;
  from?: string;
  to?: string;
  compareFrom?: string;
  compareTo?: string;
};

export function compareExpenseContext(
  text: string,
  last?: FinancialContext,
  earlier?: FinancialContext,
) {
  if (
    !/^(?:can you )?compare (?:both|them)[?.!]*$/i.test(text.trim()) ||
    last?.intent !== "expenses" ||
    earlier?.intent !== "expenses" ||
    last.entity ||
    earlier.entity
  )
    return undefined;
  if (
    !last.from ||
    !earlier.from ||
    last.from === earlier.from ||
    !last.to ||
    !earlier.to
  )
    return undefined;
  const [older, newer] =
    last.from < earlier.from ? [last, earlier] : [earlier, last];
  return {
    intent: "comparison",
    period: "current",
    from: newer.from,
    to: newer.to,
    compareFrom: older.from,
    compareTo: older.to,
  };
}

export function explainExpenseComparison(
  text: string,
  context?: FinancialContext,
) {
  if (
    context?.intent !== "comparison" ||
    !context.from ||
    !context.to ||
    !context.compareFrom ||
    !context.compareTo ||
    !/^(?:which|what) categor(?:y|ies) contributed(?: most)? to the (?:increase|decrease)\??$/i.test(
      text.trim(),
    )
  )
    return undefined;
  return { ...context, intent: "spendingChange" };
}
