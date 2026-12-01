/**
 * The vocabulary, the rules and the liveness of a market signal.
 *
 * A market signal is one dated fact about a market company that makes it more open to hiring
 * away its people: a layoff, a stalled funding round, a shrinking headcount. Whether a signal is
 * live, and what the company's openness score is, are worked out here and nowhere else. SQL
 * stores the event day (`occurred_on`), the day a data rule stopped holding (`ended_on`) and the
 * result of the last evaluation (`is_live`, `openness_score`), and never evaluates a fade or a
 * rule. The thresholds, strengths and fade months come from three places. The stored document,
 * `market_signal_rules_json` on the autonomous sourcing policy row, holds the fades of the first
 * ten kinds and every threshold of the three original data rules; the migration seeds it with
 * `defaultMarketSignalRulesDocument` and `parseMarketSignalRulesDocument` reads it. The fades of the
 * two news kinds talent intelligence added, and the thresholds of the three data rules it added
 * (`recentRaise`, `functionShrinking`, `hiringSlowdown`, and the `enrichment` freshness they share),
 * are settings of the talent intelligence policy. `private.market_signal_rules_in_force` in SQL
 * merges the three into the one document of fifteen fades and four more groups that
 * `parseMarketSignalRules` reads, and that every scoring path, the grounding of news and the apply
 * door's comparison use.
 *
 * Every tuple below, the ranges and the default rules document are also literals in
 * `supabase/migrations/*_market_signals.sql` and the migrations that widened them.
 * `scripts/database/market-signals-catalogue.test.ts` fails when a literal differs from here.
 */

import { wholeMonthsBetweenDays } from "../partial-date-months.ts";
import { talentIntelligencePolicyDefaults } from "../talent-intelligence/policy.ts";
import {
  talentFunctionKeys,
  type TalentFunctionKey,
} from "../talent-intelligence/role-function.ts";
import { formatCalendarDay, parseCalendarDay } from "./signal-days.ts";

/** Fifteen kinds of signal. The first ten are the kinds of the stored rules document. */
export const marketSignalKinds = Object.freeze([
  "layoffs",
  "stalled_funding",
  "headcount_shrinking",
  "hiring_freeze",
  "down_round",
  "leadership_exits",
  "acquired",
  "rto_mandate",
  "vesting_cohort",
  "strategy_change",
  "leadership_arrival",
  "tender_offer",
  "recent_raise",
  "function_shrinking",
  "hiring_slowdown",
] as const);
export type MarketSignalKind = (typeof marketSignalKinds)[number];

/** The kinds the stored rules document holds a fade for: the original ten. */
export const marketSignalRulesDocumentKinds = Object.freeze([
  "layoffs",
  "stalled_funding",
  "headcount_shrinking",
  "hiring_freeze",
  "down_round",
  "leadership_exits",
  "acquired",
  "rto_mandate",
  "vesting_cohort",
  "strategy_change",
] as const);
export type MarketSignalRulesDocumentKind =
  (typeof marketSignalRulesDocumentKinds)[number];

/**
 * The kinds whose fade is a talent intelligence policy setting and not a key of the stored
 * document. The setting of each is `market_<kind>_fade_months`, with `leadership_arrival` named
 * `market_leadership_arrival_fade_months`.
 */
export const marketSignalTalentIntelligenceFadeKinds = Object.freeze([
  "leadership_arrival",
  "tender_offer",
] as const);
export type MarketSignalTalentIntelligenceFadeKind =
  (typeof marketSignalTalentIntelligenceFadeKinds)[number];

/**
 * The functions a signal may name: the closed role-function list without `other`, which only a
 * Member may choose. The same twelve are the functions of a team signal and of a news arrival.
 */
export const marketSignalFunctionKeys: readonly Exclude<
  TalentFunctionKey,
  "other"
>[] = Object.freeze(
  talentFunctionKeys.filter(
    (key): key is Exclude<TalentFunctionKey, "other"> => key !== "other",
  ),
);
export type MarketSignalFunctionKey = (typeof marketSignalFunctionKeys)[number];

/**
 * The kinds a signal may carry a function for. Every other kind is company-wide. A signal with a
 * function never counts in the company's openness score, never puts the company first in the
 * queue and is never recorded on a search.
 */
export const marketSignalFunctionKinds = Object.freeze([
  "leadership_arrival",
  "function_shrinking",
] as const);

/** The kinds that always carry a function. */
export const marketSignalFunctionRequiredKinds = Object.freeze([
  "function_shrinking",
] as const);

/** The kinds that are company-wide only, the ones a search records when it is dispatched. */
export type MarketSignalSearchKind = Exclude<
  MarketSignalKind,
  (typeof marketSignalFunctionRequiredKinds)[number]
>;

/**
 * The kinds a search records in `market_signal_kinds`: every kind except those that always name a
 * team, because a team's signal says nothing about the search of a role on another team. The
 * search-kinds check in SQL lists the same fourteen.
 */
export const marketSignalSearchKinds: readonly MarketSignalSearchKind[] =
  Object.freeze(
    marketSignalKinds.filter(
      (kind): kind is MarketSignalSearchKind =>
        !(marketSignalFunctionRequiredKinds as readonly string[]).includes(
          kind,
        ),
    ),
  );

/** The kinds a rule over stored figures writes. The other nine are news research. */
export const marketSignalDataRuleKinds = Object.freeze([
  "stalled_funding",
  "headcount_shrinking",
  "vesting_cohort",
  "recent_raise",
  "function_shrinking",
  "hiring_slowdown",
] as const);
export type MarketSignalDataRuleKind =
  (typeof marketSignalDataRuleKinds)[number];

/**
 * The data rules whose thresholds are talent intelligence policy settings. Their `fadeMonths` are
 * null in the rules in force, like every data rule's, and are not keys of the stored document.
 */
export const marketSignalTalentIntelligenceDataRuleKinds = Object.freeze([
  "recent_raise",
  "function_shrinking",
  "hiring_slowdown",
] as const);
export type MarketSignalTalentIntelligenceDataRuleKind =
  (typeof marketSignalTalentIntelligenceDataRuleKinds)[number];

export const marketSignalOrigins = Object.freeze([
  "data_rule",
  "news_research",
] as const);
export type MarketSignalOrigin = (typeof marketSignalOrigins)[number];

export const marketSignalStrengths = Object.freeze([
  "low",
  "medium",
  "high",
] as const);
export type MarketSignalStrength = (typeof marketSignalStrengths)[number];

/** One row of the change log per change in whether a signal is live. */
export const marketSignalChangeKinds = Object.freeze([
  "gained",
  "lost",
] as const);
export type MarketSignalChangeKind = (typeof marketSignalChangeKinds)[number];

/**
 * Why a signal gained or lost its place. `rule_true`, `fade_extended` and `recorded` gain it:
 * a data rule held, a longer fade brought a faded signal back, a news signal was recorded.
 * `no_longer_true`, `data_stale`, `faded` and `company_dormant` lose it.
 */
export const marketSignalChangeReasons = Object.freeze([
  "rule_true",
  "no_longer_true",
  "data_stale",
  "faded",
  "fade_extended",
  "recorded",
  "company_dormant",
] as const);
export type MarketSignalChangeReason =
  (typeof marketSignalChangeReasons)[number];

export const marketSignalGainReasons = Object.freeze([
  "rule_true",
  "fade_extended",
  "recorded",
] as const);
export const marketSignalLossReasons = Object.freeze([
  "no_longer_true",
  "data_stale",
  "faded",
  "company_dormant",
] as const);

/** What a data rule found on a day. `stale` is `unknown` for longer than the grace days. */
export const marketSignalRuleStates = Object.freeze([
  "true",
  "false",
  "unknown",
  "stale",
] as const);
export type MarketSignalRuleState = (typeof marketSignalRuleStates)[number];

/** How the apply door answered. */
export const marketSignalApplyOutcomes = Object.freeze([
  "applied",
  "stale",
  "policy_changed",
  "expired",
  "not_found",
  "invalid_request",
] as const);
export type MarketSignalApplyOutcome =
  (typeof marketSignalApplyOutcomes)[number];

/** How the read door answered. */
export const marketSignalReadOutcomes = Object.freeze([
  "read",
  "empty",
  "not_found",
  "invalid_request",
] as const);
export type MarketSignalReadOutcome = (typeof marketSignalReadOutcomes)[number];

export const marketSignalRulesVersion = "market-signal-rules-v1";
export const marketSignalRuleVersionPattern = /^market-signal-rules-v[0-9]+$/u;

/** The version a derivation document states. */
export const marketSignalDerivationSchemaVersion = 2;

const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;

export const marketSignalRoundTokenPattern = roundTokenPattern;

type MarketSignalRulesBody = Readonly<{
  schemaVersion: 1;
  /** What a live signal adds to the score, by strength. */
  weights: Readonly<Record<MarketSignalStrength, number>>;
  acquired: Readonly<{ floorBp: number; peakMonth: number }>;
  /** How long an open data signal survives a rule that cannot be judged. */
  unknownGraceDays: number;
  headcount: Readonly<{
    crustToleranceDays: number;
    exaToleranceDays: number;
    freshDays: number;
    maximumPairs: number;
    maximumScaleBp: number;
    minimumBaseHeadcount: number;
    minimumScaleBp: number;
    pairToleranceDays: number;
  }>;
  headcountShrinking: Readonly<{
    highDeclineBp: number;
    longMonths: number;
    minimumDeclineBp: number;
    shortMonths: number;
  }>;
  stalledFunding: Readonly<{
    maximumMonths: number;
    minimumGrowthBp: number;
    minimumMonths: number;
    roundAnchorToleranceDays: number;
    roundTokens: readonly string[];
    snapshotFreshDays: number;
  }>;
  vestingCohort: Readonly<{
    mediumGrowthBp: number;
    minimumGrowthBp: number;
    surgeEndMonthsAgo: number;
    surgeStartMonthsAgo: number;
  }>;
}>;

/** The stored document: the fades of the original ten kinds, null while a data rule holds. */
export type MarketSignalRulesDocument = MarketSignalRulesBody &
  Readonly<{
    /** Whole months a signal stays live after `occurred_on`, null while it holds. */
    fadeMonths: Readonly<Record<MarketSignalRulesDocumentKind, number | null>>;
  }>;

/**
 * The rules in force: the stored document with the talent intelligence fades and the thresholds of
 * the talent intelligence data rules merged in.
 */
export type MarketSignalRules = MarketSignalRulesBody &
  Readonly<{
    /** Whole months a signal stays live after `occurred_on`, null while it holds. */
    fadeMonths: Readonly<Record<MarketSignalKind, number | null>>;
    recentRaise: Readonly<{ months: number; strength: MarketSignalStrength }>;
    functionShrinking: Readonly<{
      months: number;
      minimumDeclinePercent: number;
      highDeclinePercent: number;
      minimumTeamHeadcount: number;
      minimumGapPercent: number;
    }>;
    hiringSlowdown: Readonly<{
      averageMonths: number;
      minimumDropPercent: number;
      minimumAverageOpenJobs: number;
      strength: MarketSignalStrength;
    }>;
    /** How old a stored enrichment may be before a rule that reads it cannot be judged. */
    enrichment: Readonly<{ freshDays: number }>;
  }>;

/**
 * The inclusive integer range of every number in the rules, by group and key. The database
 * validator holds the same table.
 */
const range = (minimum: number, maximum: number) =>
  Object.freeze([minimum, maximum] as const);

export const marketSignalRuleRanges = Object.freeze({
  acquired: Object.freeze({
    floorBp: range(0, 10000),
    peakMonth: range(1, 119),
  }),
  headcount: Object.freeze({
    crustToleranceDays: range(0, 60),
    exaToleranceDays: range(0, 30),
    freshDays: range(0, 60),
    maximumPairs: range(1, 12),
    maximumScaleBp: range(10000, 100000),
    minimumBaseHeadcount: range(1, 10000),
    minimumScaleBp: range(1, 10000),
    pairToleranceDays: range(0, 60),
  }),
  headcountShrinking: Object.freeze({
    highDeclineBp: range(1, 10000),
    longMonths: range(1, 60),
    minimumDeclineBp: range(1, 10000),
    shortMonths: range(1, 60),
  }),
  stalledFunding: Object.freeze({
    maximumMonths: range(1, 60),
    minimumGrowthBp: range(0, 100000),
    minimumMonths: range(1, 60),
    roundAnchorToleranceDays: range(0, 60),
    snapshotFreshDays: range(1, 365),
  }),
  vestingCohort: Object.freeze({
    mediumGrowthBp: range(1, 100000),
    minimumGrowthBp: range(1, 100000),
    surgeEndMonthsAgo: range(1, 60),
    surgeStartMonthsAgo: range(1, 60),
  }),
});

/**
 * The limits of the talent intelligence data rule groups. They are the Member limits of the policy
 * settings each key is read from, and the catalogue test holds them equal.
 */
export const marketSignalTalentIntelligenceRuleRanges = Object.freeze({
  recentRaise: Object.freeze({ months: range(1, 36) }),
  functionShrinking: Object.freeze({
    months: range(3, 24),
    minimumDeclinePercent: range(1, 100),
    highDeclinePercent: range(1, 100),
    minimumTeamHeadcount: range(1, 10000),
    minimumGapPercent: range(1, 100),
  }),
  hiringSlowdown: Object.freeze({
    averageMonths: range(3, 12),
    minimumDropPercent: range(1, 100),
    minimumAverageOpenJobs: range(1, 100000),
  }),
  enrichment: Object.freeze({ freshDays: range(31, 365) }),
});

/** The strength a policy level names: 1 is low, 2 medium, 3 high. */
export function marketSignalStrengthForLevel(
  level: number,
): MarketSignalStrength {
  if (level === 1) return "low";
  if (level === 2) return "medium";
  if (level === 3) return "high";
  throw new Error("A strength level is 1, 2 or 3.");
}

export const marketSignalFadeMonthsRange = Object.freeze([1, 120] as const);
export const marketSignalWeightRange = Object.freeze([1, 1000] as const);
export const marketSignalUnknownGraceDaysRange = Object.freeze([
  0, 365,
] as const);
export const marketSignalRoundTokenCountRange = Object.freeze([1, 40] as const);

/**
 * The seeded document. The numbers are Phase 5 placeholders the project owner accepted: a 10%
 * shrink over six or twelve months from a base of at least 20 people, 24 to 60 months without a
 * round after growth of at least 20%, and at least 30% growth in the twelve months around four
 * years ago, which the headcount probe shows the Crustdata history reaches (54 and 42 months).
 */
export const defaultMarketSignalRulesDocument: MarketSignalRulesDocument =
  Object.freeze({
    acquired: Object.freeze({ floorBp: 5000, peakMonth: 12 }),
    fadeMonths: Object.freeze({
      acquired: 24,
      down_round: 12,
      headcount_shrinking: null,
      hiring_freeze: 6,
      layoffs: 9,
      leadership_exits: 6,
      rto_mandate: 9,
      stalled_funding: null,
      strategy_change: 6,
      vesting_cohort: null,
    }),
    headcount: Object.freeze({
      crustToleranceDays: 10,
      exaToleranceDays: 3,
      freshDays: 7,
      maximumPairs: 4,
      maximumScaleBp: 13333,
      minimumBaseHeadcount: 20,
      minimumScaleBp: 7500,
      pairToleranceDays: 7,
    }),
    headcountShrinking: Object.freeze({
      highDeclineBp: 2000,
      longMonths: 12,
      minimumDeclineBp: 1000,
      shortMonths: 6,
    }),
    schemaVersion: 1,
    stalledFunding: Object.freeze({
      maximumMonths: 60,
      minimumGrowthBp: 2000,
      minimumMonths: 24,
      roundAnchorToleranceDays: 10,
      roundTokens: Object.freeze([
        "pre_seed",
        "seed",
        "angel",
        "series_a",
        "series_b",
        "series_c",
        "series_d",
        "series_e",
        "series_f",
        "series_g",
        "series_h",
        "series_unknown",
        "venture_round",
      ]),
      snapshotFreshDays: 30,
    }),
    unknownGraceDays: 14,
    vestingCohort: Object.freeze({
      mediumGrowthBp: 6000,
      minimumGrowthBp: 3000,
      surgeEndMonthsAgo: 42,
      surgeStartMonthsAgo: 54,
    }),
    weights: Object.freeze({ high: 30, low: 10, medium: 20 }),
  });

function policyDefault(key: string): number {
  return Number(talentIntelligencePolicyDefaults[key]);
}

/**
 * The rules in force on a database that has never changed a talent intelligence setting: the
 * seeded document with the policy defaults merged in. Each default is the policy catalogue's own.
 */
export const defaultMarketSignalRules: MarketSignalRules = Object.freeze({
  ...defaultMarketSignalRulesDocument,
  enrichment: Object.freeze({
    freshDays: policyDefault("market_enrichment_fresh_days"),
  }),
  fadeMonths: Object.freeze({
    ...defaultMarketSignalRulesDocument.fadeMonths,
    function_shrinking: null,
    hiring_slowdown: null,
    leadership_arrival: policyDefault("market_leadership_arrival_fade_months"),
    recent_raise: null,
    tender_offer: policyDefault("market_tender_offer_fade_months"),
  }),
  functionShrinking: Object.freeze({
    highDeclinePercent: policyDefault(
      "market_function_shrinking_high_decline_percent",
    ),
    minimumDeclinePercent: policyDefault(
      "market_function_shrinking_min_decline_percent",
    ),
    minimumGapPercent: policyDefault(
      "market_function_shrinking_min_gap_percent",
    ),
    minimumTeamHeadcount: policyDefault(
      "market_function_shrinking_min_team_headcount",
    ),
    months: policyDefault("market_function_shrinking_months"),
  }),
  hiringSlowdown: Object.freeze({
    averageMonths: policyDefault("market_hiring_slowdown_average_months"),
    minimumAverageOpenJobs: policyDefault(
      "market_hiring_slowdown_min_average_open_jobs",
    ),
    minimumDropPercent: policyDefault(
      "market_hiring_slowdown_min_drop_percent",
    ),
    strength: marketSignalStrengthForLevel(
      policyDefault("market_hiring_slowdown_strength_level"),
    ),
  }),
  recentRaise: Object.freeze({
    months: policyDefault("market_recent_raise_months"),
    strength: marketSignalStrengthForLevel(
      policyDefault("market_recent_raise_strength_level"),
    ),
  }),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

function integerIn(
  value: unknown,
  range: readonly [number, number],
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= range[0] &&
    value <= range[1]
  );
}

type RangeTable = Readonly<Record<string, readonly [number, number]>>;

function readIntegerGroup(
  value: unknown,
  table: RangeTable,
): Record<string, number> | null {
  if (!isRecord(value) || !hasExactKeys(value, Object.keys(table))) {
    return null;
  }
  const read: Record<string, number> = {};
  for (const [key, range] of Object.entries(table)) {
    const item = value[key];
    if (!integerIn(item, range)) return null;
    read[key] = item;
  }
  return read;
}

/**
 * Reads the stored rules document, or null when anything is missing, unknown or out of its range.
 * The keys are closed: a key this reader does not know is refused rather than ignored, so a
 * setting nothing honours cannot sit in the policy. Its fades are the original ten kinds'.
 */
export function parseMarketSignalRulesDocument(
  value: unknown,
): MarketSignalRulesDocument | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "schemaVersion",
      "fadeMonths",
      "weights",
      "acquired",
      "unknownGraceDays",
      "headcount",
      "headcountShrinking",
      "stalledFunding",
      "vestingCohort",
    ]) ||
    value.schemaVersion !== 1 ||
    !integerIn(value.unknownGraceDays, marketSignalUnknownGraceDaysRange)
  ) {
    return null;
  }

  const fadeInput = value.fadeMonths;
  if (
    !isRecord(fadeInput) ||
    !hasExactKeys(fadeInput, marketSignalRulesDocumentKinds)
  ) {
    return null;
  }
  const fadeMonths: Partial<
    Record<MarketSignalRulesDocumentKind, number | null>
  > = {};
  for (const kind of marketSignalRulesDocumentKinds) {
    const months = fadeInput[kind];
    if ((marketSignalDataRuleKinds as readonly string[]).includes(kind)) {
      if (months !== null) return null;
    } else if (!integerIn(months, marketSignalFadeMonthsRange)) {
      return null;
    }
    fadeMonths[kind] = months as number | null;
  }

  const weightsInput = value.weights;
  if (
    !isRecord(weightsInput) ||
    !hasExactKeys(weightsInput, marketSignalStrengths) ||
    !marketSignalStrengths.every((strength) =>
      integerIn(weightsInput[strength], marketSignalWeightRange),
    )
  ) {
    return null;
  }

  const acquired = readIntegerGroup(
    value.acquired,
    marketSignalRuleRanges.acquired,
  );
  const headcount = readIntegerGroup(
    value.headcount,
    marketSignalRuleRanges.headcount,
  );
  const shrinking = readIntegerGroup(
    value.headcountShrinking,
    marketSignalRuleRanges.headcountShrinking,
  );
  const vesting = readIntegerGroup(
    value.vestingCohort,
    marketSignalRuleRanges.vestingCohort,
  );
  const stalledInput = value.stalledFunding;
  if (
    acquired === null ||
    headcount === null ||
    shrinking === null ||
    vesting === null ||
    !isRecord(stalledInput)
  ) {
    return null;
  }
  const { roundTokens, ...stalledNumbers } = stalledInput;
  const stalled = readIntegerGroup(
    stalledNumbers,
    marketSignalRuleRanges.stalledFunding,
  );
  if (
    stalled === null ||
    !hasExactKeys(stalledInput, [
      ...Object.keys(marketSignalRuleRanges.stalledFunding),
      "roundTokens",
    ]) ||
    !Array.isArray(roundTokens) ||
    !integerIn(roundTokens.length, marketSignalRoundTokenCountRange) ||
    !roundTokens.every(
      (token) => typeof token === "string" && roundTokenPattern.test(token),
    ) ||
    new Set(roundTokens).size !== roundTokens.length
  ) {
    return null;
  }

  const acquiredFade = fadeMonths.acquired;
  if (
    acquiredFade === null ||
    acquiredFade === undefined ||
    acquiredFade <= acquired.peakMonth! ||
    headcount.minimumScaleBp! > 10000 ||
    headcount.maximumScaleBp! < 10000 ||
    shrinking.shortMonths! >= shrinking.longMonths! ||
    shrinking.highDeclineBp! < shrinking.minimumDeclineBp! ||
    stalled.maximumMonths! < stalled.minimumMonths! ||
    vesting.surgeEndMonthsAgo! >= vesting.surgeStartMonthsAgo! ||
    vesting.mediumGrowthBp! < vesting.minimumGrowthBp!
  ) {
    return null;
  }

  return Object.freeze({
    acquired: Object.freeze({
      floorBp: acquired.floorBp!,
      peakMonth: acquired.peakMonth!,
    }),
    fadeMonths: Object.freeze(
      fadeMonths as Record<MarketSignalRulesDocumentKind, number | null>,
    ),
    headcount: Object.freeze({
      crustToleranceDays: headcount.crustToleranceDays!,
      exaToleranceDays: headcount.exaToleranceDays!,
      freshDays: headcount.freshDays!,
      maximumPairs: headcount.maximumPairs!,
      maximumScaleBp: headcount.maximumScaleBp!,
      minimumBaseHeadcount: headcount.minimumBaseHeadcount!,
      minimumScaleBp: headcount.minimumScaleBp!,
      pairToleranceDays: headcount.pairToleranceDays!,
    }),
    headcountShrinking: Object.freeze({
      highDeclineBp: shrinking.highDeclineBp!,
      longMonths: shrinking.longMonths!,
      minimumDeclineBp: shrinking.minimumDeclineBp!,
      shortMonths: shrinking.shortMonths!,
    }),
    schemaVersion: 1,
    stalledFunding: Object.freeze({
      maximumMonths: stalled.maximumMonths!,
      minimumGrowthBp: stalled.minimumGrowthBp!,
      minimumMonths: stalled.minimumMonths!,
      roundAnchorToleranceDays: stalled.roundAnchorToleranceDays!,
      roundTokens: Object.freeze([...(roundTokens as string[])]),
      snapshotFreshDays: stalled.snapshotFreshDays!,
    }),
    unknownGraceDays: value.unknownGraceDays,
    vestingCohort: Object.freeze({
      mediumGrowthBp: vesting.mediumGrowthBp!,
      minimumGrowthBp: vesting.minimumGrowthBp!,
      surgeEndMonthsAgo: vesting.surgeEndMonthsAgo!,
      surgeStartMonthsAgo: vesting.surgeStartMonthsAgo!,
    }),
    weights: Object.freeze({
      high: weightsInput.high as number,
      low: weightsInput.low as number,
      medium: weightsInput.medium as number,
    }),
  });
}

const rulesInForceGroupKeys = Object.freeze([
  "recentRaise",
  "functionShrinking",
  "hiringSlowdown",
  "enrichment",
] as const);

function isStrength(value: unknown): value is MarketSignalStrength {
  return (marketSignalStrengths as readonly unknown[]).includes(value);
}

/**
 * Reads the rules in force: the stored document's shape with a fade for every one of the fifteen
 * kinds and the four groups of the talent intelligence data rules. The two news fades must be whole
 * months in the fade range, like every other fade, and the three data rules' must be null. A
 * document of ten fades is refused, so a caller that was given the stored document and not the
 * merged one fails closed. A high threshold below the minimum is accepted: every signal is then high.
 */
export function parseMarketSignalRules(
  value: unknown,
): MarketSignalRules | null {
  if (
    !isRecord(value) ||
    !isRecord(value.fadeMonths) ||
    !rulesInForceGroupKeys.every((key) => key in value)
  ) {
    return null;
  }
  const fadeInput = value.fadeMonths;
  if (!hasExactKeys(fadeInput, marketSignalKinds)) return null;
  const arrival = fadeInput.leadership_arrival;
  const tender = fadeInput.tender_offer;
  if (
    !integerIn(arrival, marketSignalFadeMonthsRange) ||
    !integerIn(tender, marketSignalFadeMonthsRange) ||
    marketSignalTalentIntelligenceDataRuleKinds.some(
      (kind) => fadeInput[kind] !== null,
    )
  ) {
    return null;
  }

  const ranges = marketSignalTalentIntelligenceRuleRanges;
  const raiseInput = value.recentRaise;
  const slowdownInput = value.hiringSlowdown;
  if (
    !isRecord(raiseInput) ||
    !hasExactKeys(raiseInput, ["months", "strength"]) ||
    !isStrength(raiseInput.strength) ||
    !isRecord(slowdownInput) ||
    !hasExactKeys(slowdownInput, [
      ...Object.keys(ranges.hiringSlowdown),
      "strength",
    ]) ||
    !isStrength(slowdownInput.strength)
  ) {
    return null;
  }
  const raise = readIntegerGroup(
    { months: raiseInput.months },
    ranges.recentRaise,
  );
  const shrinking = readIntegerGroup(
    value.functionShrinking,
    ranges.functionShrinking,
  );
  const { strength: slowdownStrength, ...slowdownNumbers } = slowdownInput;
  const slowdown = readIntegerGroup(slowdownNumbers, ranges.hiringSlowdown);
  const enrichment = readIntegerGroup(value.enrichment, ranges.enrichment);
  if (
    raise === null ||
    shrinking === null ||
    slowdown === null ||
    enrichment === null
  ) {
    return null;
  }

  const documentFades = Object.fromEntries(
    marketSignalRulesDocumentKinds.map((kind) => [kind, fadeInput[kind]]),
  );
  const documentInput: Record<string, unknown> = { ...value };
  for (const key of rulesInForceGroupKeys) delete documentInput[key];
  const document = parseMarketSignalRulesDocument({
    ...documentInput,
    fadeMonths: documentFades,
  });
  if (document === null) return null;
  return Object.freeze({
    ...document,
    enrichment: Object.freeze({ freshDays: enrichment.freshDays! }),
    fadeMonths: Object.freeze({
      ...document.fadeMonths,
      function_shrinking: null,
      hiring_slowdown: null,
      leadership_arrival: arrival,
      recent_raise: null,
      tender_offer: tender,
    }),
    functionShrinking: Object.freeze({
      highDeclinePercent: shrinking.highDeclinePercent!,
      minimumDeclinePercent: shrinking.minimumDeclinePercent!,
      minimumGapPercent: shrinking.minimumGapPercent!,
      minimumTeamHeadcount: shrinking.minimumTeamHeadcount!,
      months: shrinking.months!,
    }),
    hiringSlowdown: Object.freeze({
      averageMonths: slowdown.averageMonths!,
      minimumAverageOpenJobs: slowdown.minimumAverageOpenJobs!,
      minimumDropPercent: slowdown.minimumDropPercent!,
      strength: slowdownStrength,
    }),
    recentRaise: Object.freeze({
      months: raise.months!,
      strength: raiseInput.strength,
    }),
  });
}

/** The part of a signal row that liveness reads. Days are `YYYY-MM-DD`. */
export type MarketSignalLiveness = Readonly<{
  kind: MarketSignalKind;
  occurredOn: string;
  endedOn: string | null;
}>;

/**
 * Whether a signal counts on `asOf`: its event is not in the future, no rule has ended it on
 * or before the day, and, for a kind that fades, fewer whole months have passed since the event
 * than the policy's fade for the kind. A malformed day is never live.
 */
export function isMarketSignalLive(
  signal: MarketSignalLiveness,
  rules: MarketSignalRules,
  asOf: string,
): boolean {
  const occurred = parseCalendarDay(signal.occurredOn);
  const today = parseCalendarDay(asOf);
  if (occurred === null || today === null || signal.occurredOn > asOf) {
    return false;
  }
  if (signal.endedOn !== null) {
    // Days are zero-padded, so text order is day order.
    if (parseCalendarDay(signal.endedOn) === null || signal.endedOn <= asOf) {
      return false;
    }
  }
  const fade = rules.fadeMonths[signal.kind];
  return fade === null || wholeMonthsBetweenDays(occurred, today) < fade;
}

/**
 * The first day the signal no longer counts: `isMarketSignalLive` is false from this day. It is
 * the same day number as the event, `fade` months later, or the first day of the next month when
 * that month has no such day (31 January with a fade of one month is 1 March, because 28 February
 * is still less than a whole month). Null for a kind that does not fade and for a malformed day.
 */
export function marketSignalFadesOn(
  signal: Pick<MarketSignalLiveness, "kind" | "occurredOn">,
  rules: MarketSignalRules,
): string | null {
  const fade = rules.fadeMonths[signal.kind];
  const occurred = parseCalendarDay(signal.occurredOn);
  if (fade === null || occurred === null) return null;
  const monthIndex = occurred.year * 12 + (occurred.month - 1) + fade;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fades =
    occurred.day <= lastDay
      ? { day: occurred.day, month, year }
      : month === 12
        ? { day: 1, month: 1, year: year + 1 }
        : { day: 1, month: month + 1, year };
  return formatCalendarDay(fades);
}
