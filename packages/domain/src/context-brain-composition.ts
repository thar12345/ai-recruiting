import {
  contextBrainCompanySections,
  contextBrainItemsPerSectionMaximum,
  contextBrainWebPublisherMaximumCharacters,
  contextBrainWebTitleMaximumCharacters,
  normalizeContextBrainItemText,
  type ContextBrainCompanySection,
  type ContextBrainDraftEvidence,
  type ContextBrainEvidenceRow,
  type ContextBrainItemOrigin,
} from "./context-brain.ts";
import { normalizePublicSourceUrl } from "./public-source-url.ts";

/**
 * The build that composes a Company Brain version from what the client's own material says (the
 * checked facts of context extraction) and what public web research found (the current app's
 * Company Brain). A model proposes items that cite facts and web items by reference; these are the
 * rules code applies to that proposal. The database keeps the same vocabulary, limits and section
 * map (`scripts/database/context-brain-build-catalogue.test.ts` fails when they differ), and
 * `private.publish_context_brain_version` checks every payload again.
 */

export const contextBrainBuildReasons = Object.freeze([
  "extraction_finished",
  "research_published",
  "item_removed",
  "member_edit",
  "member_request",
] as const);
export type ContextBrainBuildReason = (typeof contextBrainBuildReasons)[number];

export const contextBrainBuildStatuses = Object.freeze([
  "queued",
  "composing",
  "published",
  "unchanged",
  "nothing_to_build",
  "superseded",
  "failed",
] as const);
export type ContextBrainBuildStatus =
  (typeof contextBrainBuildStatuses)[number];

/** Why a build ended `failed`. Nothing here carries text. */
export const contextBrainBuildErrorCodes = Object.freeze([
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
  "context_brain_composition_output_invalid",
  "prompt_unavailable",
  "input_too_large",
  "spend_ceiling_reached",
  "compose_attempts_exhausted",
  "no_grounded_items",
  "version_refused",
  "company_unavailable",
  "lease_expired",
  "automatic_retries_exhausted",
] as const);
export type ContextBrainBuildErrorCode =
  (typeof contextBrainBuildErrorCodes)[number];

export const contextBrainCompositionPaths = Object.freeze([
  "single",
  "by_section",
] as const);
export type ContextBrainCompositionPath =
  (typeof contextBrainCompositionPaths)[number];

/** Up to this many characters of facts, web text and earlier items go to the model in one call. */
export const contextBrainCompositionInputMaximumCharacters = 120_000;
/** Added for every entry of the input, so many short entries count for more than their text. */
export const contextBrainCompositionEntryOverheadCharacters = 100;
export const contextBrainBuildComposeAttemptsMaximum = 4;
export const contextBrainBuildClaimAttemptsMaximum = 20;
/** A build waits this long for items still being extracted, then goes on without them. */
export const contextBrainBuildExtractionWaitMinutes = 10;
export const contextBrainBuildRecheckSeconds = 60;
export const contextBrainBuildLeaseSeconds = 600;
/** The run that drives a queued build sleeps this long first, so triggers close together share it. */
export const contextBrainBuildDebounceSeconds = 30;
export const contextBrainCompositionDailyCallCeilingPerCompany = 40;
/** A build is superseded by a queued one unless this many before it were superseded in a row. */
export const contextBrainBuildSupersessionLimit = 3;
export const contextBrainBuildSweepBatchMaximum = 25;
export const contextBrainBuildRedispatchGraceMinutes = 15;
export const contextBrainBuildFailureCooldownMinutes = 60;
export const contextBrainCompositionConflictsMaximum = 50;
export const contextBrainCompositionItemsPerSectionMaximum =
  contextBrainItemsPerSectionMaximum;
export const contextBrainCompositionRefsPerItemMaximum = 10;

/**
 * The sections of the current app's Company Brain research as they are stored, mapped to the names
 * of the Context Brain. Six are the same; the stored names of two are singular. `talent_source` is
 * retired and absent, so its items are never read.
 */
export const contextBrainResearchSectionMap = Object.freeze({
  what_they_do: "what_they_do",
  customers_and_business_model: "customers_and_business_model",
  competitor: "competitors",
  technology_and_engineering: "technology_and_engineering",
  stage_and_funding: "stage_and_funding",
  growth_and_momentum: "growth_and_momentum",
  founders_and_team: "founders_and_team",
  selling_point: "selling_points",
} as const satisfies Record<string, ContextBrainCompanySection>);

export function contextBrainCompositionSectionFor(
  storedSection: string,
): ContextBrainCompanySection | null {
  return Object.hasOwn(contextBrainResearchSectionMap, storedSection)
    ? contextBrainResearchSectionMap[
        storedSection as keyof typeof contextBrainResearchSectionMap
      ]
    : null;
}

const factRefPattern = /^f[1-9][0-9]{0,3}$/u;
const webRefPattern = /^w[1-9][0-9]{0,3}$/u;
const previousRefPattern = /^p[1-9][0-9]{0,2}$/u;
const isoDayPattern = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/u;
const publisherPattern = /^[a-z0-9.-]+$/u;

export function isContextBrainFactRef(value: unknown): value is string {
  return typeof value === "string" && factRefPattern.test(value);
}

export function isContextBrainWebRef(value: unknown): value is string {
  return typeof value === "string" && webRefPattern.test(value);
}

export function isContextBrainPreviousRef(value: unknown): value is string {
  return typeof value === "string" && previousRefPattern.test(value);
}

/** A day as `YYYY-MM-DD`, or null for anything else, so a malformed date counts as no date. */
export function contextBrainCompositionDay(value: unknown): string | null {
  return typeof value === "string" && isoDayPattern.test(value) ? value : null;
}

export type ContextBrainConflictKind = "client" | "web";

export type ContextBrainConflictSide = Readonly<{
  kind: ContextBrainConflictKind;
  datedOn: string | null;
}>;

export type ContextBrainConflictOutcome = Readonly<{
  /** Which of the two statements stand: `a`, `b`, or both. */
  winners: readonly ("a" | "b")[];
  losers: readonly ("a" | "b")[];
  /** The rules could not settle it: two dated statements of one kind that tie, or one side undated, or the two rules clash. */
  unsettled: boolean;
}>;

/**
 * Two statements that disagree, settled by the preference rules:
 *
 * - the client's own material outranks the web;
 * - within one kind, newer material outranks older when both are dated;
 * - when client and web are both dated and the web is the newer, the two rules clash: the client's
 *   statement still stands and the conflict is counted as unsettled;
 * - two statements of one kind with no usable dates, or with the same date, cannot be settled and
 *   both stand, counted as unsettled.
 */
export function settleContextBrainConflict(
  a: ContextBrainConflictSide,
  b: ContextBrainConflictSide,
): ContextBrainConflictOutcome {
  const aDay = contextBrainCompositionDay(a.datedOn);
  const bDay = contextBrainCompositionDay(b.datedOn);
  if (a.kind !== b.kind) {
    const client = a.kind === "client" ? "a" : "b";
    const web = client === "a" ? "b" : "a";
    const clientDay = client === "a" ? aDay : bDay;
    const webDay = client === "a" ? bDay : aDay;
    return Object.freeze({
      winners: Object.freeze([client] as const),
      losers: Object.freeze([web] as const),
      unsettled: clientDay !== null && webDay !== null && webDay > clientDay,
    });
  }
  if (aDay !== null && bDay !== null && aDay !== bDay) {
    const newer = aDay > bDay ? "a" : "b";
    return Object.freeze({
      winners: Object.freeze([newer] as const),
      losers: Object.freeze([newer === "a" ? "b" : "a"] as const),
      unsettled: false,
    });
  }
  return Object.freeze({
    winners: Object.freeze(["a", "b"] as const),
    losers: Object.freeze([] as const),
    unsettled: true,
  });
}

/** What a model proposed for one item. Nothing here is trusted until it resolves. */
export type ContextBrainCompositionProposalItem = Readonly<{
  text: string;
  factRefs: readonly string[];
  webRefs: readonly string[];
  previousRef: string | null;
  contradictsPrevious: boolean;
}>;

export type ContextBrainCompositionProposal = Readonly<{
  sections: readonly Readonly<{
    section: ContextBrainCompanySection;
    coverage: "covered" | "not_covered";
    items: readonly ContextBrainCompositionProposalItem[];
  }>[];
  conflicts: readonly Readonly<{
    section: ContextBrainCompanySection;
    refs: readonly [string, string];
  }>[];
}>;

/** A checked fact of a client item, under the reference the model was given. */
export type ContextBrainCompositionFact = Readonly<{
  ref: string;
  sectionKey: ContextBrainCompanySection;
  /** The day the item says it was written, or null. */
  datedOn: string | null;
  quotes: readonly Readonly<{
    contextItemId: string;
    segmentPosition: number;
    quote: string;
  }>[];
}>;

export type ContextBrainCompositionWebSource = Readonly<{
  url: string;
  title: string;
  /** The host the research stored, or null. */
  publisher: string | null;
}>;

/** An item of the current research version, under the reference the model was given. */
export type ContextBrainCompositionWebItem = Readonly<{
  ref: string;
  sectionKey: ContextBrainCompanySection;
  /** The newest date among its sources, or null. */
  publishedOn: string | null;
  sources: readonly ContextBrainCompositionWebSource[];
}>;

/** An item of the previous version the model may keep, under its reference. */
export type ContextBrainCompositionPreviousItem = Readonly<{
  ref: string;
  sectionKey: ContextBrainCompanySection;
  text: string;
  stableKey: string;
}>;

/** A Member-authored or pinned item of the previous version, carried over as it is. */
export type CarriedContextBrainItem = Readonly<{
  sectionKey: ContextBrainCompanySection | string;
  text: string;
  origin: ContextBrainItemOrigin;
  stableKey: string;
  pinned: boolean;
  evidence: readonly ContextBrainEvidenceRow[];
}>;

/** What the draft hands to the grounding: an item with text, a key when it has one, and evidence. */
export type ContextBrainCompositionDraftItem = Readonly<{
  sectionKey: ContextBrainCompanySection;
  text: string;
  origin: ContextBrainItemOrigin;
  stableKey?: string;
  pinned: boolean;
  evidence: readonly ContextBrainDraftEvidence[];
}>;

/**
 * What one model call answered and what it was sent: the sections it was asked for and the
 * references of the facts, web items and earlier items in its input. Section by section, a call
 * sees only its own section, and nothing it says about another section or about a reference it was
 * never given can stand.
 */
export type ContextBrainCompositionCallOutput = Readonly<{
  output: ContextBrainCompositionProposal;
  sections: readonly ContextBrainCompanySection[];
  refs: readonly string[];
}>;

export type ContextBrainCompositionDraftCounts = Readonly<{
  /** Items the model proposed. */
  proposed: number;
  /**
   * Items dropped because a reference named nothing the call was given, or because the item names
   * a section the call was not asked for.
   */
  unresolved: number;
  /** Items dropped because every reference they cited lost a conflict. */
  conflictLost: number;
  /** Conflicts the rules could not settle. */
  conflicts: number;
}>;

export type ContextBrainCompositionDraft = Readonly<{
  items: readonly ContextBrainCompositionDraftItem[];
  counts: ContextBrainCompositionDraftCounts;
}>;

/** The Member-authored and pinned items of a version, in their order. */
export function carriedContextBrainItems(
  version: Readonly<{ items: readonly CarriedContextBrainItem[] }>,
): readonly CarriedContextBrainItem[] {
  return Object.freeze(
    version.items.filter((item) => item.origin === "member" || item.pinned),
  );
}

function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.length >= 1 &&
      host.length <= contextBrainWebPublisherMaximumCharacters &&
      publisherPattern.test(host)
      ? host
      : null;
  } catch {
    return null;
  }
}

function webEvidence(
  source: ContextBrainCompositionWebSource,
): ContextBrainDraftEvidence | null {
  const url = normalizePublicSourceUrl(source.url);
  if (url === null) return null;
  const host = hostOf(url);
  if (host === null) return null;
  const publisher =
    typeof source.publisher === "string" &&
    source.publisher.length >= 1 &&
    source.publisher.length <= contextBrainWebPublisherMaximumCharacters &&
    publisherPattern.test(source.publisher)
      ? source.publisher
      : host;
  const normalizedTitle = normalizeContextBrainItemText(source.title);
  const title =
    normalizedTitle === ""
      ? host
      : [...normalizedTitle]
          .slice(0, contextBrainWebTitleMaximumCharacters)
          .join("");
  return { kind: "web_source", url, title, publisher };
}

/**
 * Turns what the model proposed into items for the grounding, which still checks every quote and
 * address. For each proposed item, in order:
 *
 * - a reference that names no fact or web item the call was sent drops the item as unresolved, and
 *   so does an item in a section the call was not asked for;
 * - the conflicts the model reported are settled by `settleContextBrainConflict`; a reference that
 *   lost is taken off every item, and an item left with no reference is dropped as conflict-lost;
 *   a conflict that could not be settled is counted and takes nothing away, so the client's side
 *   stands whenever it is one of the two; a conflict names only references its call was sent;
 * - the evidence is built from the references that stand: each fact's quotes as context segments,
 *   then each web item's sources as web sources, with the address normalized and the publisher the
 *   stored host or the host of the address;
 * - a `previousRef` that names an item of the same section that the call was sent, used for the
 *   first time, gives the item that item's stable key and, unless the model says the new material contradicts it, its wording.
 *
 * Member-authored and pinned items of the previous version come first in their sections, with the
 * text, key, origin, pin and evidence they had, so they survive every build. The result carries
 * counts and nothing about what the text said.
 */
export function buildContextBrainCompositionDraft(
  input: Readonly<{
    calls: readonly ContextBrainCompositionCallOutput[];
    facts: readonly ContextBrainCompositionFact[];
    webItems: readonly ContextBrainCompositionWebItem[];
    previousItems: readonly ContextBrainCompositionPreviousItem[];
    carried: readonly CarriedContextBrainItem[];
  }>,
): ContextBrainCompositionDraft {
  const facts = new Map(input.facts.map((fact) => [fact.ref, fact]));
  const webItems = new Map(input.webItems.map((web) => [web.ref, web]));
  const previous = new Map(input.previousItems.map((item) => [item.ref, item]));
  const sidesFor =
    (sent: ReadonlySet<string>) =>
    (
      ref: string,
    ): { kind: ContextBrainConflictKind; datedOn: string | null } | null => {
      if (!sent.has(ref)) return null;
      const fact = facts.get(ref);
      if (fact !== undefined) return { kind: "client", datedOn: fact.datedOn };
      const web = webItems.get(ref);
      if (web !== undefined) return { kind: "web", datedOn: web.publishedOn };
      return null;
    };
  const callSides = input.calls.map((call) => sidesFor(new Set(call.refs)));

  const losers = new Set<string>();
  const unsettled = new Set<string>();
  for (const [index, call] of input.calls.entries()) {
    const sides = callSides[index]!;
    for (const conflict of call.output.conflicts) {
      const [first, second] = conflict.refs;
      if (first === second) continue;
      const a = sides(first);
      const b = sides(second);
      if (a === null || b === null) continue;
      const outcome = settleContextBrainConflict(a, b);
      for (const loser of outcome.losers)
        losers.add(loser === "a" ? first : second);
      if (outcome.unsettled)
        unsettled.add([first, second].sort().join("\u0000"));
    }
  }

  const carried: ContextBrainCompositionDraftItem[] = [];
  for (const item of input.carried) {
    if (
      !(contextBrainCompanySections as readonly string[]).includes(
        item.sectionKey,
      )
    )
      continue;
    carried.push({
      sectionKey: item.sectionKey as ContextBrainCompanySection,
      text: item.text,
      origin: item.origin,
      stableKey: item.stableKey,
      pinned: item.pinned,
      evidence: item.evidence.map(carriedEvidence),
    });
  }

  const usedPrevious = new Set<string>();
  const composed: ContextBrainCompositionDraftItem[] = [];
  let proposed = 0;
  let unresolved = 0;
  let conflictLost = 0;
  for (const [index, call] of input.calls.entries()) {
    const sides = callSides[index]!;
    const sentRefs = new Set(call.refs);
    for (const section of call.output.sections) {
      for (const item of section.items) {
        proposed += 1;
        const refs = [...item.factRefs, ...item.webRefs];
        if (
          !call.sections.includes(section.section) ||
          refs.length === 0 ||
          refs.some((ref) => sides(ref) === null)
        ) {
          unresolved += 1;
          continue;
        }
        const standing = refs.filter((ref) => !losers.has(ref));
        if (standing.length === 0) {
          conflictLost += 1;
          continue;
        }
        const evidence: ContextBrainDraftEvidence[] = [];
        for (const ref of standing) {
          const fact = facts.get(ref);
          if (fact === undefined) continue;
          for (const quote of fact.quotes)
            evidence.push({
              kind: "context_segment",
              contextItemId: quote.contextItemId,
              segmentPosition: quote.segmentPosition,
              quote: quote.quote,
            });
        }
        for (const ref of standing) {
          const web = webItems.get(ref);
          if (web === undefined) continue;
          for (const source of web.sources) {
            const row = webEvidence(source);
            if (row !== null) evidence.push(row);
          }
        }

        let text = item.text;
        let stableKey: string | undefined;
        const earlier =
          item.previousRef === null
            ? undefined
            : previous.get(item.previousRef);
        if (
          earlier !== undefined &&
          sentRefs.has(earlier.ref) &&
          earlier.sectionKey === section.section &&
          !usedPrevious.has(earlier.ref)
        ) {
          usedPrevious.add(earlier.ref);
          stableKey = earlier.stableKey;
          if (!item.contradictsPrevious) text = earlier.text;
        }
        composed.push({
          sectionKey: section.section,
          text,
          origin: "composed",
          ...(stableKey === undefined ? {} : { stableKey }),
          pinned: false,
          evidence,
        });
      }
    }
  }

  return Object.freeze({
    items: Object.freeze([...carried, ...composed]),
    counts: Object.freeze({
      proposed,
      unresolved,
      conflictLost,
      conflicts: unsettled.size,
    }),
  });
}

function carriedEvidence(
  row: ContextBrainEvidenceRow,
): ContextBrainDraftEvidence {
  if (row.kind === "context_segment")
    return {
      kind: "context_segment",
      contextItemId: row.contextItemId ?? "",
      segmentPosition: row.segmentPosition ?? 0,
      quote: row.quote ?? "",
    };
  if (row.kind === "web_source")
    return {
      kind: "web_source",
      url: row.webUrl ?? "",
      title: row.webTitle ?? "",
      publisher: row.webPublisher ?? "",
    };
  return { kind: "member_statement", memberId: row.memberId ?? "" };
}
