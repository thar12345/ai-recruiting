import {
  contextBrainRoleSections,
  normalizeContextBrainItemText,
  type ContextBrainRoleSection,
} from "./context-brain.ts";
import {
  contextBrainCompositionDay,
  draftContextBrainItems,
  resolveContextBrainConflicts,
  type CarriedContextBrainItem,
  type ContextBrainCompositionCallOutput,
  type ContextBrainCompositionDraftItem,
  type ContextBrainCompositionFact,
  type ContextBrainCompositionPreviousItem,
  type ContextBrainCompositionProposal,
  type ContextBrainConflictOutcome,
} from "./context-brain-composition.ts";
import {
  isValidRoleBrainSeniorityBand,
  type RoleBrainSeniorityBand,
} from "./role-brain-seniority-band.ts";

/**
 * The build that composes a Role Brain version from the checked facts of the Role's own material:
 * a job description, intake or kickoff transcripts, notes and what a Member added. A model proposes
 * items that cite facts by reference and may propose a seniority band; these are the rules code
 * applies to that proposal. The database keeps the same section list and limits
 * (`scripts/database/context-brain-build-catalogue.test.ts` fails when they differ), and the Brain
 * store checks every payload again, including the band.
 */

/** Whose words a source holds: the hiring team in conversation, or written material about the Role. */
export const roleContextSourceRanks = Object.freeze([
  "conversation",
  "written",
] as const);
export type RoleContextSourceRank = (typeof roleContextSourceRanks)[number];

/**
 * The rank of each item kind. A transcript, a chat or email thread and a note are the hiring team
 * speaking, so they outrank a job description, a document or an org chart that was written for
 * another purpose.
 */
export const roleContextSourceRankByKind = Object.freeze({
  meeting_transcript: "conversation",
  chat_thread: "conversation",
  email_thread: "conversation",
  note: "conversation",
  job_description: "written",
  document: "written",
  org_chart: "written",
} as const satisfies Record<string, RoleContextSourceRank>);

/** The rank of an item kind; a kind this build does not know is read as written material. */
export function roleContextSourceRankFor(kind: string): RoleContextSourceRank {
  return Object.hasOwn(roleContextSourceRankByKind, kind)
    ? roleContextSourceRankByKind[
        kind as keyof typeof roleContextSourceRankByKind
      ]
    : "written";
}

export type RoleContextConflictSide = Readonly<{
  rank: RoleContextSourceRank;
  datedOn: string | null;
}>;

/**
 * Two statements about a Role that disagree, settled by the Role preference rule:
 *
 * - conversation outranks written material, whatever the dates; when both are dated and the written
 *   side is the newer, the two rules clash and the conflict is counted as unsettled;
 * - within one rank, newer outranks older when both are dated and differ;
 * - otherwise (an undated side, or the same day) the statements cannot be settled: both stand and
 *   the conflict is counted.
 */
export function settleRoleContextBrainConflict(
  a: RoleContextConflictSide,
  b: RoleContextConflictSide,
): ContextBrainConflictOutcome {
  const aDay = contextBrainCompositionDay(a.datedOn);
  const bDay = contextBrainCompositionDay(b.datedOn);
  if (a.rank !== b.rank) {
    const conversation = a.rank === "conversation" ? "a" : "b";
    const written = conversation === "a" ? "b" : "a";
    const conversationDay = conversation === "a" ? aDay : bDay;
    const writtenDay = conversation === "a" ? bDay : aDay;
    return Object.freeze({
      winners: Object.freeze([conversation] as const),
      losers: Object.freeze([written] as const),
      unsettled:
        conversationDay !== null &&
        writtenDay !== null &&
        writtenDay > conversationDay,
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

/**
 * Words and phrases that say a requirement is a preference. A `must_have` whose own text or whose
 * cited facts (statement or quote) hold one is demoted: later steps reject a candidate on a single
 * missed must-have, so a hedged requirement must never reach that section.
 */
export const roleContextMustHaveHedgePhrases = Object.freeze([
  "ideally",
  "nice if",
  "nice to have",
  "nice-to-have",
  "preferably",
  "preferred",
  "a plus",
  "bonus",
  "would be great",
  "desirable",
  "if possible",
] as const);

const hedgePattern = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${roleContextMustHaveHedgePhrases
    .map((phrase) =>
      phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+"),
    )
    .join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);

/** A checked fact of the Role as the Role rules read it. */
export type RoleContextBrainCompositionFact = ContextBrainCompositionFact &
  Readonly<{
    sectionKey: ContextBrainRoleSection;
    /** The kind of the item the fact came from, which gives its source rank. */
    itemKind: string;
    statement: string;
  }>;

function factSourceTexts(fact: RoleContextBrainCompositionFact): string[] {
  return [fact.statement, ...fact.quotes.map((quote) => quote.quote)];
}

/**
 * True when a `must_have` item may stay one: it cites at least one fact the extraction put in
 * `must_have`, cites no `nice_to_have` fact, and neither its text nor any cited fact's statement or
 * quote holds a hedge phrase.
 */
export function roleMustHaveStands(
  itemText: string,
  citedFacts: readonly RoleContextBrainCompositionFact[],
): boolean {
  if (!citedFacts.some((fact) => fact.sectionKey === "must_have")) return false;
  if (citedFacts.some((fact) => fact.sectionKey === "nice_to_have"))
    return false;
  return ![itemText, ...citedFacts.flatMap(factSourceTexts)].some((text) =>
    hedgePattern.test(text),
  );
}

const currencySymbols = "£$€¥";

/** The active ISO 4217 codes. A three-letter word that is not one of them (CTO, ETL) is not a currency. */
const currencyCodes: ReadonlySet<string> = new Set(
  (
    "AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN " +
    "BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS " +
    "GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW " +
    "KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD " +
    "NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD " +
    "SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND " +
    "VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL"
  ).split(" "),
);

const figurePattern =
  /(\d{1,3}(?:[ ,   ]\d{3})+|\d+)(\.\d+)?(?:\s?([kKmM])(?![\p{L}\p{N}]))?/gu;
const currencyCodePattern = /(?<![\p{L}\p{N}])[A-Z]{3}(?![\p{L}\p{N}])/gu;

/** Every figure of a text with its separators removed, its decimal part and a `k` or `m` suffix kept. */
function figuresOf(text: string): string[] {
  return [...text.matchAll(figurePattern)].map(
    (match) =>
      `${(match[1] ?? "").replace(/[ ,   ]/gu, "")}${match[2] ?? ""}${(
        match[3] ?? ""
      ).toLowerCase()}`,
  );
}

/** Every currency symbol and ISO code of a text. */
function currenciesOf(text: string): string[] {
  const symbols = [...text].filter((character) =>
    currencySymbols.includes(character),
  );
  const codes = (text.match(currencyCodePattern) ?? []).filter((code) =>
    currencyCodes.has(code),
  );
  return [...symbols, ...codes];
}

/**
 * True when a `salary_band` item states only what its sources state: every figure and every
 * currency marker of the item is in the cited facts' statements or quotes, and an item with a
 * figure names a currency when its sources do. "£95k" is not "£95,000" and a currency nobody wrote
 * is invented, so either drops the item.
 */
export function roleSalaryFiguresAreStated(
  itemText: string,
  sourceTexts: readonly string[],
): boolean {
  const sourceFigures = new Set(sourceTexts.flatMap(figuresOf));
  const sourceCurrencies = new Set(sourceTexts.flatMap(currenciesOf));
  const itemFigures = figuresOf(itemText);
  const itemCurrencies = currenciesOf(itemText);
  if (!itemFigures.every((figure) => sourceFigures.has(figure))) return false;
  if (!itemCurrencies.every((currency) => sourceCurrencies.has(currency)))
    return false;
  return !(
    itemFigures.length > 0 &&
    itemCurrencies.length === 0 &&
    sourceCurrencies.size > 0
  );
}

/** The band the model proposed with the facts it rests on. Nothing here is trusted until it resolves. */
export type RoleContextBrainBandProposal = Readonly<{
  levelMin: string;
  levelMax: string;
  yearsMin: number;
  yearsMax: number;
  factRefs: readonly string[];
}>;

/**
 * The band, or null when it must not be kept: no proposal, no reference, a reference that is not a
 * fact of this build or lost a conflict (`standingFactRefs` holds the ones that stand), or a band
 * that is not valid on the seniority ladder.
 */
export function resolveRoleSeniorityBand(
  proposal: RoleContextBrainBandProposal | null,
  standingFactRefs: ReadonlySet<string>,
): RoleBrainSeniorityBand | null {
  if (
    proposal === null ||
    proposal.factRefs.length === 0 ||
    !proposal.factRefs.every((ref) => standingFactRefs.has(ref))
  )
    return null;
  const band = {
    levelMax: proposal.levelMax,
    levelMin: proposal.levelMin,
    yearsMax: proposal.yearsMax,
    yearsMin: proposal.yearsMin,
  };
  return isValidRoleBrainSeniorityBand(band) ? band : null;
}

export type RoleContextBrainCompositionDraftCounts = Readonly<{
  /** Items the model proposed. */
  proposed: number;
  /** Items dropped because a reference named nothing the build was given. */
  unresolved: number;
  /** Items dropped because every reference they cited lost a conflict. */
  conflictLost: number;
  /** `must_have` items moved to `nice_to_have` because the sources do not state them as required. */
  demoted: number;
  /** `salary_band` items dropped because a figure or currency is not in their sources. */
  salaryUnstated: number;
  /** Items dropped because they repeat a selling point of the Company Brain. */
  copiedBackground: number;
  /** `seniority` items dropped because the sources did not earn a band. */
  bandUnsupportedItems: number;
  /** Conflicts the preference rules could not settle. */
  conflicts: number;
}>;

export type RoleContextBrainCompositionDraft = Readonly<{
  items: readonly ContextBrainCompositionDraftItem[];
  /** The band that was proposed, valid and cited facts that stand; null otherwise. */
  seniorityBand: RoleBrainSeniorityBand | null;
  counts: RoleContextBrainCompositionDraftCounts;
}>;

function comparable(text: string): string {
  return normalizeContextBrainItemText(text).toLowerCase();
}

/**
 * What one model call answered and what it was sent: the references of its input (facts and the
 * previous items it was shown) and the sections it was asked for. The answer stands only for those.
 */
export type RoleContextBrainCompositionCall = Readonly<{
  output: ContextBrainCompositionProposal;
  seniorityBand: RoleContextBrainBandProposal | null;
  sections: readonly ContextBrainRoleSection[];
  refs: readonly string[];
}>;

/**
 * Turns what the model proposed for a Role Brain into items for the grounding, which still checks
 * every quote. A call's answer is held to what it was sent: an item in a section it was not asked
 * for, or citing a reference outside its input, is dropped as unresolved. The seniority band is
 * taken only from a call asked for `seniority`, and only the facts that call was sent can earn it.
 * For each proposed item, in order:
 *
 * - a reference that names no fact the call was sent, or any web reference, drops it as unresolved;
 * - the conflicts the model reported are settled by `settleRoleContextBrainConflict`; a reference
 *   that lost comes off every item, and an item left with none is dropped as conflict-lost;
 * - a `must_have` that `roleMustHaveStands` refuses becomes a `nice_to_have`, so it can still guide
 *   the search but never rejects a candidate;
 * - a `salary_band` item that `roleSalaryFiguresAreStated` refuses is dropped;
 * - an item whose text is a selling point of the Company Brain is dropped: that text is background,
 *   never a Role finding;
 * - a `seniority` item is dropped when the band is not earned (`resolveRoleSeniorityBand`), so the
 *   section is not covered and the gap shows.
 *
 * Member-authored and pinned items come first, unchanged. The result carries counts and nothing
 * about what the text said.
 */
export function buildRoleContextBrainCompositionDraft(
  input: Readonly<{
    calls: readonly RoleContextBrainCompositionCall[];
    facts: readonly RoleContextBrainCompositionFact[];
    previousItems: readonly ContextBrainCompositionPreviousItem[];
    carried: readonly CarriedContextBrainItem[];
    sellingPoints: readonly string[];
  }>,
): RoleContextBrainCompositionDraft {
  const facts = new Map(input.facts.map((fact) => [fact.ref, fact]));
  const rankOf = (ref: string): RoleContextConflictSide | null => {
    const fact = facts.get(ref);
    return fact === undefined
      ? null
      : {
          rank: roleContextSourceRankFor(fact.itemKind),
          datedOn: fact.datedOn,
        };
  };
  const calls: readonly ContextBrainCompositionCallOutput[] = input.calls;
  const conflicts = resolveContextBrainConflicts(calls, (first, second) => {
    const a = rankOf(first);
    const b = rankOf(second);
    return a === null || b === null
      ? null
      : settleRoleContextBrainConflict(a, b);
  });
  const seniorityCall = input.calls.find((call) =>
    call.sections.includes("seniority"),
  );
  const seniorityBand =
    seniorityCall === undefined
      ? null
      : resolveRoleSeniorityBand(
          seniorityCall.seniorityBand,
          new Set(
            seniorityCall.refs.filter(
              (ref) => facts.has(ref) && !conflicts.losers.has(ref),
            ),
          ),
        );
  const sellingPoints = new Set(input.sellingPoints.map(comparable));

  const drafted = draftContextBrainItems({
    calls,
    sections: contextBrainRoleSections,
    facts,
    webItems: new Map(),
    conflicts,
    previousItems: input.previousItems,
    carried: input.carried,
    judge: ({ section, text, standingRefs }) => {
      if (sellingPoints.has(comparable(text)))
        return { drop: "copiedBackground" };
      const cited = standingRefs.flatMap((ref) => {
        const fact = facts.get(ref);
        return fact === undefined ? [] : [fact];
      });
      if (section === "must_have" && !roleMustHaveStands(text, cited))
        return { section: "nice_to_have", tally: "demoted" };
      if (
        section === "salary_band" &&
        !roleSalaryFiguresAreStated(text, cited.flatMap(factSourceTexts))
      )
        return { drop: "salaryUnstated" };
      if (section === "seniority" && seniorityBand === null)
        return { drop: "bandUnsupportedItems" };
      return { section };
    },
  });
  const tallied = (name: string): number => drafted.tallies.get(name) ?? 0;
  return Object.freeze({
    items: drafted.items,
    seniorityBand,
    counts: Object.freeze({
      proposed: drafted.proposed,
      unresolved: drafted.unresolved,
      conflictLost: drafted.conflictLost,
      demoted: tallied("demoted"),
      salaryUnstated: tallied("salaryUnstated"),
      copiedBackground: tallied("copiedBackground"),
      bandUnsupportedItems: tallied("bandUnsupportedItems"),
      conflicts: conflicts.unsettled,
    }),
  });
}
