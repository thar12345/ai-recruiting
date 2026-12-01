import {
  compensationBudgetSchema,
  sourcingCompensationPolicySchema,
  type CompensationBudgetInput,
  type SourcingCompensationPolicy,
  type SourcingBrief,
} from "@provena/contracts";

export type SourcingCompensationPolicyReadPort = Readonly<{
  loadSourcingCompensationPolicy: (
    query: Readonly<{
      actorMemberId: string;
      actorAuthUserId: string;
      roleId: string;
      runId: string | null;
    }>,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; policy: SourcingCompensationPolicy | null }>
    | Readonly<{ outcome: "actor_forbidden" | "not_found" }>
  >;
}>;

export function readSourcingCompensationPolicy(
  value: unknown,
): SourcingCompensationPolicy | null {
  const parsed = sourcingCompensationPolicySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function amount(text: string): number {
  const trimmed = text.trim();
  const suffix = trimmed.at(-1)?.toLowerCase();
  const multiplier = suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1;
  return Number(trimmed.replace(/[,km]/giu, "")) * multiplier;
}

/**
 * The currency and pay basis a text names, when it names exactly one of each
 * and says the pay is annual. Amounts are not read here.
 */
function readCompensationUnits(
  text: string,
): Readonly<{ basis: "base" | "total"; currency: string }> | null {
  const currencies = new Set(
    [
      ...text.matchAll(
        /\b(USD|CAD|EUR|GBP|AUD|NZD|CHF|SGD|JPY|INR|HKD|SEK|NOK|DKK|PLN|AED|BRL|MXN|ZAR)\b/gu,
      ),
    ].map((match) => match[1]),
  );
  const currency = currencies.size === 1 ? [...currencies][0] : undefined;
  const total = /\b(total(?:\s+(?:compensation|comp))?|TC)\b/iu.test(text);
  const base = /\bbase(?:\s+salary)?\b/iu.test(text);
  if (
    currency === undefined ||
    base === total ||
    !/\b(?:annual(?:ly)?|per\s+year|yearly)\b|\/\s*(?:yr|year)\b/iu.test(text)
  )
    return null;
  return { basis: total ? "total" : "base", currency };
}

/** Only explicit annual pay wording can become a filter without a Member clarification. */
export function readCompensationBudgetText(
  text: string,
): CompensationBudgetInput | null {
  const units = readCompensationUnits(text);
  if (units === null) return null;
  // Unsupported bounds stay unresolved instead of turning a starting amount into a cap.
  if (
    /\d[\d,]*(?:\.\d+)?\s*[km]?\s*\+|[<>≥≤]|\b(?:starting\s+at|or\s+more|greater\s+than|more\s+than)\b/iu.test(
      text,
    )
  )
    return null;
  const tokens = [...text.matchAll(/\d[\d,]*(?:\.\d+)?\s*[km]?\b/giu)].map(
    (match) => match[0],
  );
  const sharedSuffix =
    tokens.length >= 2 &&
    tokens[0] !== undefined &&
    amount(tokens[0]) < 1_000 &&
    !/[km]\s*$/iu.test(tokens[0])
      ? /[km]\s*$/iu.exec(tokens[1] ?? "")?.[0]
      : undefined;
  // A restated endpoint ("… cannot exceed CAD 195,000") repeats an amount
  // rather than adding a bound, so only distinct amounts count, in order.
  const numbers = [
    ...new Set(
      tokens.map((token, index) =>
        amount(
          index === 0 && sharedSuffix !== undefined
            ? `${token}${sharedSuffix}`
            : token,
        ),
      ),
    ),
  ];
  if (numbers.length < 1 || numbers.length > 2) return null;
  const minimumOnly =
    /\b(?:at least|minimum|min\.?|from)\b/iu.test(text) && numbers.length === 1;
  const { basis, currency } = units;
  const parsed = compensationBudgetSchema.safeParse({
    basis,
    currency,
    period: "annual",
    min: numbers.length === 2 || minimumOnly ? numbers[0] : null,
    max: minimumOnly ? null : numbers.at(-1),
  });
  return parsed.success ? parsed.data : null;
}

/**
 * A Member's answer already holds its bounds as numbers. The note supplies only
 * the currency, pay basis and annual period, so amounts it restates are never
 * read a second time. A note-only answer is read as pay wording.
 */
function readCompensationClarification(
  answer: NonNullable<SourcingBrief["items"]["compensation"]["answer"]>,
): CompensationBudgetInput | null {
  const { currency, min, max, note } = answer;
  if (note === null) return null;
  if (min === null && max === null) return readCompensationBudgetText(note);
  const units = readCompensationUnits(`${currency ?? ""} ${note}`);
  if (units === null) return null;
  const parsed = compensationBudgetSchema.safeParse({
    ...units,
    period: "annual",
    min,
    max,
  });
  return parsed.success ? parsed.data : null;
}

export function resolveRoleCompensationPolicy(
  roleBrainVersionId: string | null,
  salaryTexts: readonly string[],
): SourcingCompensationPolicy {
  const unresolved: SourcingCompensationPolicy = {
    budgets: [],
    source: "unresolved",
    roleBrainVersionId,
  };
  if (
    roleBrainVersionId === null ||
    salaryTexts.length === 0 ||
    salaryTexts.length > 2
  )
    return unresolved;
  const budgets: CompensationBudgetInput[] = [];
  for (const text of salaryTexts) {
    const budget = readCompensationBudgetText(text);
    if (budget === null) return unresolved;
    budgets.push(budget);
  }
  return (
    readSourcingCompensationPolicy({
      budgets,
      source: "role_brain",
      roleBrainVersionId,
    }) ?? unresolved
  );
}

export function resolveBriefCompensationClarification(
  roleBrainVersionId: string | null,
  item: SourcingBrief["items"]["compensation"],
): SourcingCompensationPolicy | null {
  if (
    roleBrainVersionId === null ||
    item.status !== "answered" ||
    item.source !== "member" ||
    item.answer === null
  )
    return null;
  const budget = readCompensationClarification(item.answer);
  return budget === null
    ? null
    : readSourcingCompensationPolicy({
        budgets: [budget],
        source: "role_clarification",
        roleBrainVersionId,
      });
}
