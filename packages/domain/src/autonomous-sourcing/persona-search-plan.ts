/**
 * The search plan of a Role in the role_personas mode. A persona describes a kind of person, a
 * search is a paid call, so the plan turns each active persona's current version into ordered query
 * variants per source company and for the wider market, and decides which of them a round sends,
 * inside the round's caps, before anything is paid for. Everything here is pure: no clock, no fetch,
 * no database. Numbers (caps, reserves, headroom) come in as parameters from the pinned policy.
 *
 * Every tuple here is also a literal in SQL, in the CHECKs of the plan's tables and the closed
 * outcomes and refusal codes of its doors.
 * `scripts/database/autonomous-sourcing-persona-search-catalogue.test.ts` fails when a literal
 * differs from its value.
 */

import {
  composeAutonomousSourcingSearchText,
  type AutonomousSourcingSearchTextEmployment,
} from "./search-query-text.ts";

export const autonomousSourcingPersonaSearchScopes = [
  "company",
  "market",
] as const;
export type AutonomousSourcingPersonaSearchScope =
  (typeof autonomousSourcingPersonaSearchScopes)[number];

/** All the titles together, one title alone with every place, or every title with one place. */
export const autonomousSourcingPersonaSearchVariantKinds = [
  "all_titles",
  "title",
  "place",
] as const;
export type AutonomousSourcingPersonaSearchVariantKind =
  (typeof autonomousSourcingPersonaSearchVariantKinds)[number];

export const autonomousSourcingPersonaSearchStatuses = [
  "planned",
  "dispatched",
  "persisted",
  "failed",
  "ambiguous",
  "not_sent",
] as const;
export type AutonomousSourcingPersonaSearchStatus =
  (typeof autonomousSourcingPersonaSearchStatuses)[number];

/**
 * Why a search did not go out or did not finish: the per-company search's codes in their order,
 * then `persona_retired`, the reason of a planned search whose persona a Member retired before it
 * was sent, and `company_dropped`, the reason of one whose company the stage rule or another rule
 * dropped after the plan was saved.
 */
export const autonomousSourcingPersonaSearchFailureReasons = [
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
  "search_interrupted",
  "search_outcome_unknown",
  "results_not_stored",
  "query_refused",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "not_enabled",
  "role_inactive",
  "not_reached",
  "configuration_unavailable",
  "target_removed",
  "company_excluded",
  "persona_retired",
  "company_dropped",
] as const;
export type AutonomousSourcingPersonaSearchFailureReason =
  (typeof autonomousSourcingPersonaSearchFailureReasons)[number];

/** Why a source company gets no search: the first rule that applies, in this order. */
export const autonomousSourcingPersonaSearchCompanySkipReasons = [
  "removed",
  "excluded",
  "client",
  "stage_dropped",
  "dropped",
  "not_searchable",
] as const;
export type AutonomousSourcingPersonaSearchCompanySkipReason =
  (typeof autonomousSourcingPersonaSearchCompanySkipReasons)[number];

/** What a persona came to in a plan. */
export const autonomousSourcingCycleRolePersonaPlanStatuses = [
  "planned",
  "exhausted",
  "not_reached",
] as const;
export type AutonomousSourcingCycleRolePersonaPlanStatus =
  (typeof autonomousSourcingCycleRolePersonaPlanStatuses)[number];

/** Why a plan stopped adding searches before every persona was served. */
export const autonomousSourcingPersonaSearchPlanStops = [
  "search_limit",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const;
export type AutonomousSourcingPersonaSearchPlanStop =
  (typeof autonomousSourcingPersonaSearchPlanStops)[number];

/** The rule a submitted plan broke, as the save door names it. */
export const autonomousSourcingPersonaSearchPlanRefusals = [
  "persona_not_current",
  "company_not_in_persona",
  "company_not_plannable",
  "fingerprint_exhausted",
  "fingerprint_duplicate",
  "pair_duplicate",
  "search_limit",
  "market_per_persona",
  "market_share",
  "market_before_company",
  "cycle_cap",
  "monthly_cap",
] as const;
export type AutonomousSourcingPersonaSearchPlanRefusal =
  (typeof autonomousSourcingPersonaSearchPlanRefusals)[number];

export const autonomousSourcingPersonaSearchPlanLoadOutcomes = [
  "loaded",
  "already_planned",
  "not_found",
  "invalid_request",
  "not_role_personas",
  "stale",
] as const;
export type AutonomousSourcingPersonaSearchPlanLoadOutcome =
  (typeof autonomousSourcingPersonaSearchPlanLoadOutcomes)[number];

export const autonomousSourcingPersonaSearchPlanSaveOutcomes = [
  "planned",
  "replayed",
  "refused",
  "not_found",
  "invalid_request",
  "not_role_personas",
  "stale",
] as const;
export type AutonomousSourcingPersonaSearchPlanSaveOutcome =
  (typeof autonomousSourcingPersonaSearchPlanSaveOutcomes)[number];

/** The most personas and search rows one plan may hold; the save door refuses more. */
export const autonomousSourcingPersonaSearchPlanLimits = Object.freeze({
  personasMaximum: 30,
  rowsMaximum: 5000,
});

// ---------------------------------------------------------------------------
// Variants
// ---------------------------------------------------------------------------

/** One way to word a persona's search, before it is fingerprinted. */
export type AutonomousSourcingPersonaSearchCandidate = Readonly<{
  variantKind: AutonomousSourcingPersonaSearchVariantKind;
  variantIndex: number;
  text: string;
  /** Sendable, or refused because the protected attribute screen flagged the text. */
  outcome: "sendable" | "refused";
}>;

export type AutonomousSourcingPersonaSearchVariant =
  AutonomousSourcingPersonaSearchCandidate & Readonly<{ fingerprint: string }>;

/** Case, compatibility forms and white space do not make a different search. */
export function normalizeAutonomousSourcingPersonaSearchText(
  text: string,
): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

/** SHA-256 in lower case hex of the normalised text, the key of a search across rounds. */
export async function fingerprintAutonomousSourcingPersonaSearchText(
  text: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(
    normalizeAutonomousSourcingPersonaSearchText(text),
  );
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * The ordered ways to search for one persona version at one company, or across the market when
 * the company is null: all titles together (index 0), then each title alone with every place, then
 * every title with one place. Experience, tenure, education and past employers are never inputs.
 * A variant whose normalised text equals an earlier one is dropped, and one the screen flags is
 * kept as refused so the plan can record it. A composition that is empty or too long is dropped:
 * a persona version's lists are bounded far below it.
 */
export function compileAutonomousSourcingPersonaSearchVariants(input: {
  titles: readonly string[];
  employment: AutonomousSourcingSearchTextEmployment;
  locations: readonly string[];
  company: Readonly<{ name: string; domain: string | null }> | null;
  mentionsProtectedAttribute: (text: string) => boolean;
}): readonly AutonomousSourcingPersonaSearchCandidate[] {
  const shapes: ReadonlyArray<
    Readonly<{
      variantKind: AutonomousSourcingPersonaSearchVariantKind;
      variantIndex: number;
      titles: readonly string[];
      locations: readonly string[];
    }>
  > = [
    {
      locations: input.locations,
      titles: input.titles,
      variantIndex: 0,
      variantKind: "all_titles",
    },
    ...input.titles.map((title, variantIndex) => ({
      locations: input.locations,
      titles: [title],
      variantIndex,
      variantKind: "title" as const,
    })),
    ...input.locations.map((location, variantIndex) => ({
      locations: [location],
      titles: input.titles,
      variantIndex,
      variantKind: "place" as const,
    })),
  ];
  const seen = new Set<string>();
  const candidates: AutonomousSourcingPersonaSearchCandidate[] = [];
  for (const shape of shapes) {
    const composed = composeAutonomousSourcingSearchText({
      company: input.company,
      employment: input.employment,
      locations: shape.locations,
      titles: shape.titles,
    });
    if (composed.outcome === "refused") continue;
    const key = normalizeAutonomousSourcingPersonaSearchText(composed.text);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(
      Object.freeze({
        outcome: input.mentionsProtectedAttribute(composed.text)
          ? ("refused" as const)
          : ("sendable" as const),
        text: composed.text,
        variantIndex: shape.variantIndex,
        variantKind: shape.variantKind,
      }),
    );
  }
  return Object.freeze(candidates);
}

// ---------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaSearchOrderInput = Readonly<{
  personaId: string;
  approvedCount: number;
  rejectedCount: number;
  /** A fixed width UTC timestamp, so that text order is time order. */
  createdAt: string;
}>;

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * The personas in the order they are searched: those no Member has judged yet first, oldest
 * first, so a new persona gets its searches before an old one repeats itself; then by approval
 * rate, highest first (compared by cross multiplication, no floats), the one with more decisions
 * first on a tie, then oldest, then by id.
 */
export function orderAutonomousSourcingPersonasForSearch<
  Persona extends AutonomousSourcingPersonaSearchOrderInput,
>(personas: readonly Persona[]): readonly Persona[] {
  const decisions = (persona: Persona) =>
    persona.approvedCount + persona.rejectedCount;
  return [...personas].sort((left, right) => {
    const leftNew = decisions(left) === 0;
    const rightNew = decisions(right) === 0;
    if (leftNew !== rightNew) return leftNew ? -1 : 1;
    if (!leftNew) {
      const rate =
        right.approvedCount * decisions(left) -
        left.approvedCount * decisions(right);
      if (rate !== 0) return rate;
      const more = decisions(right) - decisions(left);
      if (more !== 0) return more;
    }
    return (
      compareText(left.createdAt, right.createdAt) ||
      compareText(left.personaId, right.personaId)
    );
  });
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaSearchPlanCompany = Readonly<{
  targetCompanyId: string;
  listPosition: number;
  skipReason: AutonomousSourcingPersonaSearchCompanySkipReason | null;
  variants: readonly AutonomousSourcingPersonaSearchVariant[];
}>;

export type AutonomousSourcingPersonaSearchPlanPersona =
  AutonomousSourcingPersonaSearchOrderInput &
    Readonly<{
      versionId: string;
      /**
       * The persona upkeep found its last round at this version had nothing new to find. It is
       * given no search and no count, whatever its companies and variants hold.
       */
      exhausted: boolean;
      companies: readonly AutonomousSourcingPersonaSearchPlanCompany[];
      marketVariants: readonly AutonomousSourcingPersonaSearchVariant[];
    }>;

export type AutonomousSourcingPersonaSearchPlanInput = Readonly<{
  personas: readonly AutonomousSourcingPersonaSearchPlanPersona[];
  /** Fingerprints whose last send found too few new people and whose cool-down has not passed. */
  exhaustedFingerprints: readonly string[];
  limits: Readonly<{
    searchesMax: number;
    marketSearchesPerPersona: number;
    marketSpendShareMaxPercent: number;
  }>;
  /** What one search holds against the caps before its cost is known. */
  reserveMicroUsd: number;
  headroom: Readonly<{ cycleMicroUsd: number; monthMicroUsd: number }>;
}>;

export type AutonomousSourcingPersonaSearchPlanCounts = Readonly<{
  companySearchesPlanned: number;
  marketSearchesPlanned: number;
  queriesRefused: number;
  companiesSkipped: number;
  variantsSkippedLowYield: number;
  pairsExhausted: number;
  duplicatesSkipped: number;
}>;

export type AutonomousSourcingPersonaSearchPlanPersonaResult = Readonly<{
  personaId: string;
  versionId: string;
  rank: number;
  status: AutonomousSourcingCycleRolePersonaPlanStatus;
  counts: AutonomousSourcingPersonaSearchPlanCounts;
}>;

export type AutonomousSourcingPersonaSearchPlanRow = Readonly<{
  ordinal: number;
  personaId: string;
  versionId: string;
  scope: AutonomousSourcingPersonaSearchScope;
  targetCompanyId: string | null;
  variantKind: AutonomousSourcingPersonaSearchVariantKind;
  variantIndex: number;
  fingerprint: string;
  status: "planned" | "not_sent";
  /** Null for a refused query: the text is not kept. */
  queryText: string | null;
  failureReason: "query_refused" | null;
}>;

export type AutonomousSourcingPersonaSearchPlan = Readonly<{
  personas: readonly AutonomousSourcingPersonaSearchPlanPersonaResult[];
  searches: readonly AutonomousSourcingPersonaSearchPlanRow[];
  stopReason: AutonomousSourcingPersonaSearchPlanStop | null;
}>;

type PairState = "planned" | "exhausted" | "open";

type MutableCounts = {
  -readonly [Key in keyof AutonomousSourcingPersonaSearchPlanCounts]: number;
};

/**
 * Builds the plan. Company searches come first, persona by persona in search order and company by
 * company in target order, one search per pair: the first variant that is not exhausted, not
 * already in the plan and not refused. Then the market: per persona up to the policy number of
 * distinct market variants, each only while the market's share of the plan's reserve stays within
 * the policy share. The plan stops adding at the search limit or when the reserve would pass the
 * cycle or the month headroom, and from then on only works out which pairs are exhausted. A pair
 * is exhausted when every variant is exhausted or refused; a persona is exhausted when no search
 * was planned and every pair that was considered is. A persona the upkeep marked exhausted is
 * exhausted without a walk. A fingerprint appears once in a plan.
 */
export function buildAutonomousSourcingPersonaSearchPlan(
  input: AutonomousSourcingPersonaSearchPlanInput,
): AutonomousSourcingPersonaSearchPlan {
  const exhausted = new Set(input.exhaustedFingerprints);
  const usedFingerprints = new Set<string>();
  const searches: AutonomousSourcingPersonaSearchPlanRow[] = [];
  const ordered = orderAutonomousSourcingPersonasForSearch(input.personas);
  const counts = new Map<string, MutableCounts>();
  const pairStates = new Map<string, PairState[]>();
  for (const persona of ordered) {
    counts.set(persona.personaId, {
      companiesSkipped: 0,
      companySearchesPlanned: 0,
      duplicatesSkipped: 0,
      marketSearchesPlanned: 0,
      pairsExhausted: 0,
      queriesRefused: 0,
      variantsSkippedLowYield: 0,
    });
    pairStates.set(persona.personaId, []);
  }

  let stopReason: AutonomousSourcingPersonaSearchPlanStop | null = null;
  let marketEnded = false;
  let marketPlanned = 0;
  let plannedTotal = 0;

  const emit = (
    persona: AutonomousSourcingPersonaSearchPlanPersona,
    scope: AutonomousSourcingPersonaSearchScope,
    targetCompanyId: string | null,
    variant: AutonomousSourcingPersonaSearchVariant,
    refused: boolean,
  ) => {
    usedFingerprints.add(variant.fingerprint);
    searches.push(
      Object.freeze({
        failureReason: refused ? ("query_refused" as const) : null,
        fingerprint: variant.fingerprint,
        ordinal: searches.length,
        personaId: persona.personaId,
        queryText: refused ? null : variant.text,
        scope,
        status: refused ? ("not_sent" as const) : ("planned" as const),
        targetCompanyId,
        variantIndex: variant.variantIndex,
        variantKind: variant.variantKind,
        versionId: persona.versionId,
      }),
    );
  };

  /** The stop that adding one more search would hit, or null. */
  const nextStop = (): AutonomousSourcingPersonaSearchPlanStop | null => {
    if (plannedTotal >= input.limits.searchesMax) return "search_limit";
    const reserved = (plannedTotal + 1) * input.reserveMicroUsd;
    if (reserved > input.headroom.cycleMicroUsd) return "cycle_cap_reached";
    if (reserved > input.headroom.monthMicroUsd) return "monthly_cap_reached";
    return null;
  };

  /**
   * Walks one pair's variants and plans up to `plannedMaximum` searches. While nothing may be
   * emitted (a stop or the end of the market) it only works out whether the pair is exhausted.
   */
  const walk = (
    persona: AutonomousSourcingPersonaSearchPlanPersona,
    scope: AutonomousSourcingPersonaSearchScope,
    targetCompanyId: string | null,
    variants: readonly AutonomousSourcingPersonaSearchVariant[],
    plannedMaximum: number,
  ): PairState => {
    const personaCounts = counts.get(persona.personaId)!;
    let planned = 0;
    let allUnsendable = true;
    for (const variant of variants) {
      if (planned >= plannedMaximum) {
        allUnsendable = false;
        break;
      }
      const emitting = stopReason === null && !marketEnded;
      if (exhausted.has(variant.fingerprint)) {
        if (emitting) personaCounts.variantsSkippedLowYield += 1;
        continue;
      }
      if (usedFingerprints.has(variant.fingerprint)) {
        if (emitting) personaCounts.duplicatesSkipped += 1;
        allUnsendable = false;
        continue;
      }
      if (variant.outcome === "refused") {
        if (emitting) {
          emit(persona, scope, targetCompanyId, variant, true);
          personaCounts.queriesRefused += 1;
        }
        continue;
      }
      allUnsendable = false;
      if (!emitting) return "open";
      if (scope === "market") {
        const withinShare =
          (marketPlanned + 1) * 100 <=
          input.limits.marketSpendShareMaxPercent * (plannedTotal + 1);
        if (!withinShare) {
          marketEnded = true;
          return planned > 0 ? "planned" : "open";
        }
      }
      const stop = nextStop();
      if (stop !== null) {
        stopReason = stop;
        return planned > 0 ? "planned" : "open";
      }
      emit(persona, scope, targetCompanyId, variant, false);
      planned += 1;
      plannedTotal += 1;
      if (scope === "market") {
        marketPlanned += 1;
        personaCounts.marketSearchesPlanned += 1;
      } else {
        personaCounts.companySearchesPlanned += 1;
      }
    }
    if (planned > 0) return "planned";
    return allUnsendable ? "exhausted" : "open";
  };

  for (const persona of ordered) {
    if (persona.exhausted) continue;
    const personaCounts = counts.get(persona.personaId)!;
    const states = pairStates.get(persona.personaId)!;
    const companies = [...persona.companies].sort(
      (left, right) =>
        left.listPosition - right.listPosition ||
        compareText(left.targetCompanyId, right.targetCompanyId),
    );
    for (const company of companies) {
      if (company.skipReason !== null) {
        personaCounts.companiesSkipped += 1;
        continue;
      }
      const state = walk(
        persona,
        "company",
        company.targetCompanyId,
        company.variants,
        1,
      );
      states.push(state);
      if (state === "exhausted") personaCounts.pairsExhausted += 1;
    }
  }

  const marketEnabled =
    input.limits.marketSearchesPerPersona > 0 &&
    input.limits.marketSpendShareMaxPercent > 0;
  if (marketEnabled) {
    for (const persona of ordered) {
      if (persona.exhausted) continue;
      const state = walk(
        persona,
        "market",
        null,
        persona.marketVariants,
        input.limits.marketSearchesPerPersona,
      );
      pairStates.get(persona.personaId)!.push(state);
      if (state === "exhausted") {
        counts.get(persona.personaId)!.pairsExhausted += 1;
      }
    }
  }

  const results = ordered.map((persona, rank) => {
    const personaCounts = counts.get(persona.personaId)!;
    const states = pairStates.get(persona.personaId)!;
    const planned =
      personaCounts.companySearchesPlanned +
        personaCounts.marketSearchesPlanned >
      0;
    let status: AutonomousSourcingCycleRolePersonaPlanStatus = "not_reached";
    if (persona.exhausted) status = "exhausted";
    else if (planned) status = "planned";
    else if (states.every((state) => state === "exhausted")) {
      status = "exhausted";
    }
    return Object.freeze({
      counts: Object.freeze({ ...personaCounts }),
      personaId: persona.personaId,
      rank,
      status,
      versionId: persona.versionId,
    });
  });

  return Object.freeze({
    personas: Object.freeze(results),
    searches: Object.freeze(searches),
    stopReason,
  });
}
