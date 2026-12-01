import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextQuoteAppearsInSegment,
  normalizeContextBrainItemText,
  normalizeContextQuoteText,
  type ContextBrainScope,
  type ContextBrainSection,
} from "./context-brain.ts";

/**
 * The first read of a context item: a model returns facts, each with word-for-word quotes, and
 * code keeps only the facts whose quotes are really in the stored text. These are the rules the
 * extraction keeps. The database checks the same vocabulary, limits and quote rule again in the
 * door that records a window (`private.record_context_extraction_window`), and
 * `scripts/database/context-item-extraction-catalogue.test.ts` fails when the two differ.
 */

export const contextExtractionStatuses = Object.freeze([
  "queued",
  "extracting",
  "extracted",
  "extraction_failed",
  "cancelled",
] as const);
export type ContextExtractionStatus =
  (typeof contextExtractionStatuses)[number];

export const contextExtractionWindowStatuses = Object.freeze([
  "pending",
  "running",
  "recorded",
] as const);
export type ContextExtractionWindowStatus =
  (typeof contextExtractionWindowStatuses)[number];

/** Why an extraction or one model call ended without facts. Nothing here carries text. */
export const contextExtractionErrorCodes = Object.freeze([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "context_extraction_output_invalid",
  "context_extraction_facts_invalid",
  "prompt_unavailable",
  "item_unavailable",
  "item_too_large",
  "spend_ceiling_reached",
  "window_attempts_exhausted",
  "automatic_retries_exhausted",
] as const);
export type ContextExtractionErrorCode =
  (typeof contextExtractionErrorCodes)[number];

/**
 * Whom a fact is about. The model labels it and code drops `private_individual`: a fact that is
 * only about a named person who is not company leadership, such as a candidate or a past
 * employee's performance. Only the first two are ever stored.
 */
export const contextFactSubjects = Object.freeze([
  "organisation",
  "leadership",
  "private_individual",
] as const);
export type ContextFactSubject = (typeof contextFactSubjects)[number];
export type StoredContextFactSubject = Exclude<
  ContextFactSubject,
  "private_individual"
>;

export const contextFactStatementMaximumCharacters = 400;
export const contextFactQuoteMinimumCharacters = 12;
export const contextFactQuoteMaximumCharacters = 600;
/** What the model may cite for one fact. */
export const contextFactQuotesPerFactMaximum = 3;
/** What a fact may hold once the same fact from several windows is merged. */
export const contextFactStoredQuotesPerFactMaximum = 5;
export const contextExtractionFactsPerWindowMaximum = 60;
export const contextExtractionWindowMaximumCharacters = 80_000;
export const contextExtractionWindowOverlapSegments = 2;
export const contextExtractionWindowsMaximum = 30;
export const contextExtractionRolesMaximum = 25;
export const contextExtractionDailyCallCeilingPerCompany = 250;
export const contextExtractionWindowAttemptsMaximum = 6;
export const contextExtractionLeaseSeconds = 300;
export const contextExtractionRequeueGraceMinutes = 15;
export const contextExtractionRequeueBatchMaximum = 100;

const controlCharacter = /[\u0000-\u001f\u007f-\u009f]/u;

function characterCount(text: string): number {
  return [...text].length;
}

/** A fact as the model returned it, after the contract parsed the shape. */
export type ContextExtractionDraftFact = Readonly<{
  scope: ContextBrainScope;
  roleRef: string | null;
  section: ContextBrainSection;
  subject: ContextFactSubject;
  statement: string;
  quotes: readonly Readonly<{ segment: number; text: string }>[];
}>;

export type GroundedContextFactQuote = Readonly<{
  segmentPosition: number;
  quote: string;
}>;

/** A fact that held up, as the record door takes it: always the same six keys. */
export type GroundedContextFact = Readonly<{
  scope: ContextBrainScope;
  roleId: string | null;
  sectionKey: ContextBrainSection;
  subject: StoredContextFactSubject;
  statement: string;
  quotes: readonly GroundedContextFactQuote[];
}>;

/**
 * Where every fact of one window went. `returned` is the facts the grounding was given;
 * `scope` also holds a fact with an unusable statement; `refused` is filled in by the caller that
 * applied the refused-content rule before grounding, which lives in the contracts package.
 * `returned` equals the kept facts plus every drop.
 */
export type ContextExtractionDropCounts = Readonly<{
  unquoted: number;
  scope: number;
  privateIndividual: number;
  duplicate: number;
}>;

export type GroundedContextExtractionWindow = Readonly<{
  facts: readonly GroundedContextFact[];
  counts: Readonly<{ returned: number }> & ContextExtractionDropCounts;
}>;

export type ContextExtractionWindowInput = Readonly<{
  itemScope: ContextBrainScope;
  /** The Role of a Role item, null for a Company item. */
  itemRoleId: string | null;
  /** Role references the model was given, to the Role each stands for. */
  roleRefs: ReadonlyMap<string, string>;
  /** Segment texts by position, null where the text was removed. */
  segments: ReadonlyMap<number, string | null>;
  firstPosition: number;
  lastPosition: number;
}>;

function isSection(
  scope: ContextBrainScope,
  section: ContextBrainSection,
): boolean {
  return (
    scope === "company" ? contextBrainCompanySections : contextBrainRoleSections
  ).includes(section as never);
}

function groundedQuotes(
  fact: ContextExtractionDraftFact,
  input: ContextExtractionWindowInput,
): readonly GroundedContextFactQuote[] {
  const kept: GroundedContextFactQuote[] = [];
  const seen = new Set<string>();
  for (const cited of Array.isArray(fact.quotes) ? fact.quotes : []) {
    if (
      typeof cited !== "object" ||
      cited === null ||
      !Number.isSafeInteger(cited.segment) ||
      cited.segment < input.firstPosition ||
      cited.segment > input.lastPosition ||
      typeof cited.text !== "string"
    )
      continue;
    const segmentText = input.segments.get(cited.segment);
    if (segmentText === undefined) continue;
    const quote = normalizeContextQuoteText(cited.text);
    const length = characterCount(quote);
    if (
      length < contextFactQuoteMinimumCharacters ||
      length > contextFactQuoteMaximumCharacters ||
      !contextQuoteAppearsInSegment(quote, segmentText)
    )
      continue;
    const identity = `${cited.segment}\u0000${quote}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    kept.push(Object.freeze({ segmentPosition: cited.segment, quote }));
    if (kept.length >= contextFactStoredQuotesPerFactMaximum) break;
  }
  return Object.freeze(kept);
}

function factKey(fact: GroundedContextFact): string {
  return [
    fact.scope,
    fact.roleId ?? "",
    fact.sectionKey,
    fact.statement.toLowerCase(),
  ].join("\u0000");
}

/**
 * One fact per scope, Role, section and lower-cased statement. The quotes of a repeat are added to
 * the first fact by segment and quote, up to the stored limit, and each repeat is counted.
 */
export function mergeContextExtractionFacts(
  facts: readonly GroundedContextFact[],
): Readonly<{ facts: readonly GroundedContextFact[]; duplicateCount: number }> {
  const merged = new Map<string, GroundedContextFact>();
  let duplicateCount = 0;
  for (const fact of facts) {
    const key = factKey(fact);
    const first = merged.get(key);
    if (first === undefined) {
      merged.set(key, fact);
      continue;
    }
    duplicateCount += 1;
    const quotes = [...first.quotes];
    const seen = new Set(
      quotes.map((quote) => `${quote.segmentPosition}\u0000${quote.quote}`),
    );
    for (const quote of fact.quotes) {
      if (quotes.length >= contextFactStoredQuotesPerFactMaximum) break;
      const identity = `${quote.segmentPosition}\u0000${quote.quote}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      quotes.push(quote);
    }
    merged.set(key, Object.freeze({ ...first, quotes: Object.freeze(quotes) }));
  }
  return Object.freeze({
    facts: Object.freeze([...merged.values()]),
    duplicateCount,
  });
}

/**
 * Keep what is grounded and drop the rest, so a fact is never stored without a quote that is
 * really in the item. For each fact, in order:
 *
 * - a fact about a private individual is dropped;
 * - a Company fact must name no Role and a section of the Company Brain; a Role fact must name a
 *   section of a Role Brain and a Role reference the model was given, and on a Role item that
 *   Role is the item's own; anything else is dropped as `scope`, as is a statement that is empty,
 *   over the limit or holds a control character after `normalizeContextBrainItemText`;
 * - a quote is kept only when its segment is inside the window the model saw, it is 12 to 600
 *   characters once normalized, and `contextQuoteAppearsInSegment` holds for the stored segment
 *   text; the quote is stored normalized, and a segment whose text was removed never matches;
 * - a fact with no quote left is dropped as `unquoted`.
 *
 * What is kept is merged by `mergeContextExtractionFacts`.
 */
export function groundContextExtractionWindow(
  facts: readonly ContextExtractionDraftFact[],
  input: ContextExtractionWindowInput,
): GroundedContextExtractionWindow {
  const kept: GroundedContextFact[] = [];
  let unquoted = 0;
  let scope = 0;
  let privateIndividual = 0;

  for (const fact of facts) {
    if (fact.subject === "private_individual") {
      privateIndividual += 1;
      continue;
    }
    const statement = normalizeContextBrainItemText(
      typeof fact.statement === "string" ? fact.statement : "",
    );
    const statementLength = characterCount(statement);
    let roleId: string | null = null;
    let legalScope =
      (fact.subject === "organisation" || fact.subject === "leadership") &&
      (fact.scope === "company" || fact.scope === "role") &&
      isSection(fact.scope, fact.section) &&
      statementLength >= 1 &&
      statementLength <= contextFactStatementMaximumCharacters &&
      !controlCharacter.test(statement);
    if (legalScope && fact.scope === "company") {
      legalScope = fact.roleRef === null;
    } else if (legalScope) {
      roleId =
        typeof fact.roleRef === "string"
          ? (input.roleRefs.get(fact.roleRef) ?? null)
          : null;
      legalScope =
        roleId !== null &&
        (input.itemScope === "company" ||
          (input.itemRoleId !== null && roleId === input.itemRoleId));
    }
    if (!legalScope) {
      scope += 1;
      continue;
    }
    const quotes = groundedQuotes(fact, input);
    if (quotes.length === 0) {
      unquoted += 1;
      continue;
    }
    kept.push(
      Object.freeze({
        scope: fact.scope,
        roleId,
        sectionKey: fact.section,
        subject: fact.subject as StoredContextFactSubject,
        statement,
        quotes,
      }),
    );
  }

  const merged = mergeContextExtractionFacts(kept);
  return Object.freeze({
    facts: merged.facts,
    counts: Object.freeze({
      returned: facts.length,
      unquoted,
      scope,
      privateIndividual,
      duplicate: merged.duplicateCount,
    }),
  });
}
