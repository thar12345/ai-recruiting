/**
 * Which companies a Role should look at, in what order and why. Rules decide the order and no model ranks
 * anything. Each company's score is a sum of named parts (the brief names it, its share of the role study,
 * how open it is for the team, how people from it fared before, how many of its people joined early), each
 * part worth its policy weight times a value in basis points. A part is present or unavailable and is never
 * a stand-in zero: a company with no study data is scored on the parts it has, and the set lists which parts
 * were unavailable. A company is never listed without a reason, and a reason is a template key with the
 * figures stored beside it, which a screen renders.
 *
 * The stage rule and the exclusion rule are the sourcing engine's, read and not copied. The database
 * validates and stores a ranking, `scripts/database/talent-intelligence-role-target-catalogue.test.ts` holds
 * its vocabularies equal to this module's, and nothing here reads a clock or a table.
 */

import {
  autonomousSourcingStageVerdict,
  isAutonomousSourcingClientStageKnown,
  isAutonomousSourcingStageAbove,
  type AutonomousSourcingCompanyStage,
} from "../autonomous-sourcing/company-stage.ts";
import { calendarDayMonthsBefore } from "../partial-date-months.ts";
import {
  floorDivide,
  formatCalendarDay,
  parseCalendarDay,
} from "../market-signals/signal-days.ts";
import {
  companyAsOf,
  companyAsOfStages,
  companyGrowthWhileThere,
  companyStageOfRoundType,
  companyStageRank,
  type CompanyAsOfSettings,
  type CompanyAsOfStage,
  type MarketCompanyAsOfHistory,
} from "./company-as-of.ts";
import type { TalentIntelligencePolicyValues } from "./policy.ts";
import type { TalentRoleBriefClientStage } from "./role-brief.ts";
import type { TalentFunctionKey } from "./role-function.ts";
import {
  marketOpennessStates,
  type MarketOpennessForFunction,
  type MarketOpennessSentence,
  type MarketOpennessState,
} from "./role-openness.ts";
import type {
  OutcomeStatsKindBasis,
  OutcomeStatsScope,
} from "./outcome-stats.ts";

export const roleTargetParts = [
  "named",
  "study_share",
  "openness",
  "outcomes",
  "early_joiners",
] as const;
export type RoleTargetPart = (typeof roleTargetParts)[number];

export const roleTargetSources = ["named", "feeder", "industry"] as const;
export type RoleTargetSource = (typeof roleTargetSources)[number];

export const roleTargetReasonTemplates = [
  "named_in_brief",
  "study_share",
  "openness_signal",
  "outcomes_approved",
  "early_joiners",
] as const;
export type RoleTargetReasonTemplate =
  (typeof roleTargetReasonTemplates)[number];

export const roleTargetThinReasons = [
  "no_study",
  "thin_study",
  "study_outdated",
] as const;
export type RoleTargetThinReason = (typeof roleTargetThinReasons)[number];

export const roleTargetExclusionReasons = [
  "client",
  "role_exclusion",
  "above_client",
] as const;
export type RoleTargetExclusionReason =
  (typeof roleTargetExclusionReasons)[number];

/** The reasons a ranking is requested, in the order the sweep tries them, then the Member's own. */
export const roleTargetRequestReasons = [
  "first",
  "brief_changed",
  "study_completed",
  "feeders_tracked",
  "outcomes_changed",
  "openness_changed",
  "member",
] as const;
export type RoleTargetRequestReason = (typeof roleTargetRequestReasons)[number];

/** The reasons a job may give: every one but a Member's. */
export const roleTargetAutoRequestReasons = [
  "first",
  "brief_changed",
  "study_completed",
  "feeders_tracked",
  "outcomes_changed",
  "openness_changed",
] as const;
export type RoleTargetAutoRequestReason =
  (typeof roleTargetAutoRequestReasons)[number];

export const roleTargetRequestOutcomes = [
  "requested",
  "already_pending",
  "role_not_found",
  "idempotency_conflict",
  "invalid_request",
] as const;
export type RoleTargetRequestOutcome =
  (typeof roleTargetRequestOutcomes)[number];

export const roleTargetMemberRequestOutcomes = [
  ...roleTargetRequestOutcomes,
  "actor_forbidden",
] as const;
export type RoleTargetMemberRequestOutcome =
  (typeof roleTargetMemberRequestOutcomes)[number];

/** How a request ends: with a new set, with the current set unchanged, or without a set. */
export const roleTargetSettleOutcomes = [
  "stored",
  "unchanged",
  "brief_not_ready",
  "role_unavailable",
] as const;
export type RoleTargetSettleOutcome = (typeof roleTargetSettleOutcomes)[number];

/** What the publish door answers: the settle outcomes, a settle with no set, and its refusals. */
export const roleTargetPublishOutcomes = [
  "stored",
  "unchanged",
  "settled",
  "role_not_found",
  "invalid_request",
] as const;
export type RoleTargetPublishOutcome =
  (typeof roleTargetPublishOutcomes)[number];

/** What the publish door is told: a ranking, or why there is none. */
export const roleTargetPublishKinds = [
  "ranked",
  "brief_not_ready",
  "role_unavailable",
] as const;
export type RoleTargetPublishKind = (typeof roleTargetPublishKinds)[number];

export const roleTargetNamedResolutions = [
  "domain",
  "name",
  "ambiguous",
  "unmatched",
] as const;
export type RoleTargetNamedResolution =
  (typeof roleTargetNamedResolutions)[number];

export const roleTargetFeederUnresolvedKinds = [
  "untracked",
  "name_only",
] as const;
export type RoleTargetFeederUnresolvedKind =
  (typeof roleTargetFeederUnresolvedKinds)[number];

export const roleTargetIndustrySources = ["client", "named", "none"] as const;
export type RoleTargetIndustrySource =
  (typeof roleTargetIndustrySources)[number];

/** What an entry stores of the stage rule: the two verdicts that let a company through. */
export const roleTargetStageVerdicts = ["below", "stage_unknown"] as const;
export type RoleTargetStageVerdict = (typeof roleTargetStageVerdicts)[number];

export const roleTargetCandidatesOutcomes = [
  "read",
  "role_not_found",
  "invalid_request",
] as const;
export const roleTargetWatchOutcomes = [
  "listed",
  "busy",
  "invalid_request",
] as const;
/** `stale`: the cursor is no longer where the window was read from, so it was not moved. */
export const roleTargetWalkAdvanceOutcomes = [
  "advanced",
  "stale",
  "busy",
  "invalid_request",
] as const;
export type RoleTargetWalkAdvanceOutcome =
  (typeof roleTargetWalkAdvanceOutcomes)[number];
export const roleTargetStateOutcomes = ["loaded", "role_not_found"] as const;
export const roleTargetReadOutcomes = ["loaded", "role_not_found"] as const;
export const roleTargetMemberReadOutcomes = [
  "loaded",
  "role_not_found",
  "actor_forbidden",
] as const;

/** The counts a set keeps of the companies it met and did not list, in the order the set stores them. */
export const roleTargetExclusionCountKeys = [
  "client",
  "roleExclusion",
  "aboveClient",
  "unresolvedNamed",
  "namedOverflow",
  "untrackedFeeders",
  "nameOnlyFeeders",
  "withoutReason",
  "overLimit",
  "industryTruncated",
] as const;
export type RoleTargetExclusionCountKey =
  (typeof roleTargetExclusionCountKeys)[number];

/** The top-level keys of a set's hints. */
export const roleTargetHintKeys = [
  "schemaVersion",
  "studyId",
  "studyQuality",
  "earlyJoinRule",
  "titleVariants",
  "feeders",
  "usualTimeInRole",
] as const;

/** Texts of the brief that name a company, taken in order; the rest are counted. */
export const roleTargetNamedMaximum = 50;
/** Visible feeders of the study the candidates read resolves, in rank order. */
export const roleTargetFeederCandidateMaximum = 100;
/** Reasons one company's openness gives, in the order of the openness answer. */
export const roleTargetOpennessReasonMaximum = 2;
/** Sampled people of a feeder whose start was dated before its early-joiner share counts. */
export const roleTargetEarlyJoinerKnownMinimum = 3;
export const roleTargetTitleHintMaximum = 20;
/** Sampled people whose tenure was known before the usual time in the role is told. */
export const roleTargetTenureSampleMinimum = 10;
/** A pending request older than this no longer holds the next one back. */
export const roleTargetRequestStaleMinutes = 60;
export const roleTargetWatchPageSize = 100;
export const roleTargetWatchLimitMaximum = 200;
export const roleTargetWatchRoundsPerSweep = 10;
export const roleTargetEntryMaximum = 500;
export const roleTargetHintFeederMaximum = 25;
export const roleTargetCompanyNameMaximum = 300;
export const roleTargetRequestIdMaximum = 1000;
export const roleTargetReasonsPerEntryMaximum = 8;
export const roleTargetInputsVersion = 1;
export const roleTargetSearchHintsSchemaVersion = 1;

/** A value in basis points: 10000 is the whole part. */
export const roleTargetPartFull = 10_000;

export type RoleTargetSettings = Readonly<{
  listLimit: number;
  namedWeight: number;
  studyShareWeight: number;
  opennessWeight: number;
  outcomesWeight: number;
  earlyJoinerWeight: number;
  opennessFullPoints: number;
  opennessChangePoints: number;
  industryCandidateLimit: number;
  movePlaces: number;
  hintFeederCount: number;
}>;

const policyKeys = {
  listLimit: "role_target_list_limit",
  namedWeight: "role_target_named_weight",
  studyShareWeight: "role_target_study_share_weight",
  opennessWeight: "role_target_openness_weight",
  outcomesWeight: "role_target_outcomes_weight",
  earlyJoinerWeight: "role_target_early_joiner_weight",
  opennessFullPoints: "role_target_openness_full_points",
  opennessChangePoints: "role_target_openness_change_points",
  industryCandidateLimit: "role_target_industry_candidate_limit",
  movePlaces: "role_target_move_places",
  hintFeederCount: "role_target_hint_feeder_count",
} as const satisfies Record<keyof RoleTargetSettings, string>;

/** The eleven settings out of a policy version's values. A missing or non-integer one is a defect, not a default. */
export function roleTargetSettingsFromPolicy(
  values: TalentIntelligencePolicyValues,
): RoleTargetSettings {
  const read = (key: string): number => {
    const value = values[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new RangeError(`The policy setting ${key} is not an integer.`);
    }
    return value;
  };
  return Object.freeze({
    listLimit: read(policyKeys.listLimit),
    namedWeight: read(policyKeys.namedWeight),
    studyShareWeight: read(policyKeys.studyShareWeight),
    opennessWeight: read(policyKeys.opennessWeight),
    outcomesWeight: read(policyKeys.outcomesWeight),
    earlyJoinerWeight: read(policyKeys.earlyJoinerWeight),
    opennessFullPoints: read(policyKeys.opennessFullPoints),
    opennessChangePoints: read(policyKeys.opennessChangePoints),
    industryCandidateLimit: read(policyKeys.industryCandidateLimit),
    movePlaces: read(policyKeys.movePlaces),
    hintFeederCount: read(policyKeys.hintFeederCount),
  });
}

export const roleTargetPolicyKeys: readonly string[] = Object.freeze(
  Object.values(policyKeys),
);

/** The weight a part is worth when its value is the whole part. */
export function roleTargetPartWeight(
  part: RoleTargetPart,
  settings: RoleTargetSettings,
): number {
  switch (part) {
    case "named":
      return settings.namedWeight;
    case "study_share":
      return settings.studyShareWeight;
    case "openness":
      return settings.opennessWeight;
    case "outcomes":
      return settings.outcomesWeight;
    case "early_joiners":
      return settings.earlyJoinerWeight;
  }
}

function codePointOrder(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference =
      (a[index] as string).codePointAt(0)! -
      (b[index] as string).codePointAt(0)!;
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** A company name as the tie-break compares it: NFKC, lower case, trimmed, runs of spaces as one. */
export function roleTargetCompanyNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export type RoleTargetFeederFigures = Readonly<{
  rank: number;
  providerCompanyId: string | null;
  peopleCount: number;
  shareBp: number;
  earlyJoinerCount: number;
  earlyJoinerKnownCount: number;
}>;

export type RoleTargetCandidate = Readonly<{
  marketCompanyId: string;
  companyName: string;
  /** One to three sources, in the order of `roleTargetSources`. */
  sources: readonly RoleTargetSource[];
  /** The place of the brief's text that named it, from 1. */
  namedOrdinal: number | null;
  feeder: RoleTargetFeederFigures | null;
  exclusion: Exclude<RoleTargetExclusionReason, "above_client"> | null;
}>;

export type RoleTargetStudyInput = Readonly<{
  studyId: string;
  quality: "usable" | "thin";
  /** Whether the study was made for the brief as it is now. */
  currentForBrief: boolean;
  sampleSize: number;
  /** The share of the study's largest visible feeder: the basis a feeder's share is scored against. */
  maxVisibleShareBp: number;
  titles: readonly Readonly<{
    title: string;
    normalizedTitle: string | null;
    peopleCount: number;
  }>[];
  medianRoleTenureMonths: number | null;
  roleTenureSampleSize: number;
}>;

export type RoleTargetOutcomeFigures = Readonly<{
  reviewed: number;
  cplApproved: number;
  /** Null below the minimum sample: missing, not zero. */
  rateBasisPoints: number | null;
}>;

export type RoleTargetOutcomeInput = Readonly<{
  scope: OutcomeStatsScope;
  kindBasis: OutcomeStatsKindBasis;
  byCompany: ReadonlyMap<string, RoleTargetOutcomeFigures>;
}>;

export type RoleTargetRankingInputs = Readonly<{
  brief: Readonly<{
    fingerprint: string;
    functionKey: TalentFunctionKey;
    clientStage: TalentRoleBriefClientStage | null;
  }>;
  /** The latest usable study read, null when there is none. Used only when current for the brief and usable. */
  study: RoleTargetStudyInput | null;
  candidates: readonly RoleTargetCandidate[];
  openness: ReadonlyMap<string, MarketOpennessForFunction>;
  outcomes: RoleTargetOutcomeInput | null;
  histories: ReadonlyMap<string, MarketCompanyAsOfHistory>;
  asOfSettings: CompanyAsOfSettings;
  /** `YYYY-MM-DD`, the UTC day the ranking is made for. */
  today: string;
  settings: RoleTargetSettings;
  counts: Readonly<{
    unresolvedNamed: number;
    namedOverflow: number;
    untrackedFeeders: number;
    nameOnlyFeeders: number;
    /** 1 when more industry companies matched than the limit, else 0. */
    industryTruncated: number;
  }>;
  untrackedFeederProviderIds: readonly string[];
}>;

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export type RoleTargetReasonValue =
  number | string | null | MarketOpennessSentence;

export type RoleTargetReason = Readonly<{
  part: RoleTargetPart;
  template: RoleTargetReasonTemplate;
  values: Readonly<Record<string, RoleTargetReasonValue>>;
}>;

export type RoleTargetPartEntry = Readonly<{
  /** Basis points, 0 to 10000. */
  value: number;
  /** `floor(weight × value / 10000)` with the weight of the policy version. */
  points: number;
  /** The figures the value was worked out from, whole numbers. */
  figures: Readonly<Record<string, number>>;
}>;

export type RoleTargetEntry = Readonly<{
  rank: number;
  marketCompanyId: string;
  companyName: string;
  companyNameKey: string;
  score: number;
  sources: readonly RoleTargetSource[];
  parts: Readonly<Partial<Record<RoleTargetPart, RoleTargetPartEntry>>>;
  reasons: readonly RoleTargetReason[];
  unavailableParts: readonly RoleTargetPart[];
  opennessState: MarketOpennessState | null;
  opennessScore: number | null;
  stageVerdict: RoleTargetStageVerdict | null;
}>;

export type RoleTargetEarlyJoin =
  | Readonly<{ status: "known"; before: string; basis: "round" | "listing" }>
  | Readonly<{ status: "unknown" }>;

export type RoleTargetSearchHints = Readonly<{
  schemaVersion: typeof roleTargetSearchHintsSchemaVersion;
  studyId: string | null;
  studyQuality: "usable" | "thin" | null;
  earlyJoinRule: Readonly<{
    beforeStage: CompanyAsOfStage;
    headcountUnder: number;
  }>;
  titleVariants: readonly Readonly<{
    title: string;
    normalizedTitle: string | null;
    peopleCount: number;
  }>[];
  feeders: readonly Readonly<{
    marketCompanyId: string;
    companyName: string;
    providerCompanyId: string | null;
    peopleCount: number;
    shareBp: number;
    earlyJoin: RoleTargetEarlyJoin;
  }>[];
  usualTimeInRole: Readonly<{
    medianMonths: number;
    sampleSize: number;
  }> | null;
}>;

export type RoleTargetRanking = Readonly<{
  entries: readonly RoleTargetEntry[];
  thinInputs: boolean;
  thinReason: RoleTargetThinReason | null;
  studyUsed: boolean;
  stageChecked: boolean;
  outcomeScope: OutcomeStatsScope | null;
  outcomeKindBasis: OutcomeStatsKindBasis | null;
  /** The parts no listed entry has. With no entry, every part. */
  unavailableParts: readonly RoleTargetPart[];
  exclusions: Readonly<Record<RoleTargetExclusionCountKey, number>>;
  hints: RoleTargetSearchHints;
}>;

// ---------------------------------------------------------------------------
// Stage and early join
// ---------------------------------------------------------------------------

/** The two days the stage rule reads a company on: today and the same day a year before. */
export function roleTargetStageDays(today: string): Readonly<{
  today: string;
  twelveMonthsAgo: string;
}> {
  const day = parseCalendarDay(today);
  if (day === null) throw new RangeError(`${today} is not a calendar day.`);
  return Object.freeze({
    today,
    twelveMonthsAgo: formatCalendarDay(calendarDayMonthsBefore(day, 12)),
  });
}

const unknownStage: AutonomousSourcingCompanyStage = Object.freeze({
  fundingTotalUsd: null,
  growthBasisPoints: null,
  headcount: null,
  latestRound: null,
});

/**
 * What the sourcing engine's stage rule needs of a company, read from its stored history: the headcount
 * today, the change over the last twelve months in basis points (the ratio less 10000), the last round and
 * the total raised. A part the history cannot answer is null, and a company that is not tracked is unknown.
 */
export function roleTargetStageOf(
  history: MarketCompanyAsOfHistory | undefined,
  today: string,
  asOfSettings: CompanyAsOfSettings,
): AutonomousSourcingCompanyStage {
  if (history === undefined || history.trackingStatus === "untracked") {
    return unknownStage;
  }
  const days = roleTargetStageDays(today);
  const asOf = companyAsOf(history, days.today, null, asOfSettings);
  if (asOf.status !== "answered") return unknownStage;
  const growth = companyGrowthWhileThere(
    history,
    days.twelveMonthsAgo,
    days.today,
    asOfSettings,
  );
  return Object.freeze({
    fundingTotalUsd:
      asOf.totalRaised.status === "known" ? asOf.totalRaised.usd : null,
    growthBasisPoints:
      growth.status === "answered" && growth.growth.status === "known"
        ? growth.growth.ratioBp - roleTargetPartFull
        : null,
    headcount:
      asOf.headcount.status === "known" ? asOf.headcount.headcount : null,
    latestRound:
      asOf.lastRound.status === "known" ? asOf.lastRound.roundType : null,
  });
}

type StagedEvent = Readonly<{
  date: string;
  rank: number;
  source: "round" | "listing";
}>;

/**
 * The day before which joining a company counts as early by the round rule, the same rule
 * `companyEarlyJoiner` applies to a day-precision start: someone is early when the company had not yet
 * reached the policy's stage and a stage at or below it was still ahead. With E the earliest day of a stage
 * at or above the policy's and G the latest day of a stage at or below it, a start on `s` is early exactly
 * when `s < min(E, G)` (G alone when no stage reached the policy's yet). Without a G the rule can never say
 * yes, so there is no day to name. The headcount half of the rule cannot be dated from neighbouring points
 * and is not in the answer.
 */
export function roleTargetEarlyJoinCutoff(
  history: Pick<
    MarketCompanyAsOfHistory,
    "rounds" | "listedOn" | "trackingStatus"
  >,
  settings: Pick<CompanyAsOfSettings, "earlyJoinerBeforeStageRank">,
): RoleTargetEarlyJoin {
  if (history.trackingStatus === "untracked") {
    return Object.freeze({ status: "unknown" });
  }
  const rank = settings.earlyJoinerBeforeStageRank;
  const events: StagedEvent[] = [];
  for (const round of history.rounds) {
    const stage = companyStageOfRoundType(round.roundType);
    if (stage === null || stage === "neutral") continue;
    events.push({
      date: round.announcedOn,
      rank: companyStageRank(stage),
      source: "round",
    });
  }
  if (history.listedOn !== null) {
    events.push({
      date: history.listedOn,
      rank: companyStageRank("public"),
      source: "listing",
    });
  }
  events.sort((left, right) =>
    left.date !== right.date
      ? left.date < right.date
        ? -1
        : 1
      : left.rank - right.rank,
  );
  const reached = events.find((event) => event.rank >= rank);
  let latestAtOrBelow: StagedEvent | undefined;
  for (const event of events) {
    if (event.rank <= rank) latestAtOrBelow = event;
  }
  if (latestAtOrBelow === undefined)
    return Object.freeze({ status: "unknown" });
  const deciding =
    reached !== undefined && reached.date <= latestAtOrBelow.date
      ? reached
      : latestAtOrBelow;
  return Object.freeze({
    basis: deciding.source,
    before: deciding.date,
    status: "known" as const,
  });
}

// ---------------------------------------------------------------------------
// Parts and reasons
// ---------------------------------------------------------------------------

function pointsOf(weight: number, value: number): number {
  return floorDivide(weight * value, roleTargetPartFull);
}

type PartsOfCandidate = Readonly<{
  parts: Partial<Record<RoleTargetPart, RoleTargetPartEntry>>;
  reasons: readonly RoleTargetReason[];
  unavailable: readonly RoleTargetPart[];
}>;

function studyIsUsed(study: RoleTargetStudyInput | null): boolean {
  return study !== null && study.currentForBrief && study.quality === "usable";
}

/**
 * The parts one company has, the reasons they give and the parts it lacks. `named` is always present. A
 * study part needs a study that is usable and made for this brief, an outcomes part needs a rate (the
 * stats say none below their minimum sample) and an openness part needs a current score. A part that is
 * present with value zero stays present. Reasons are given only for a part that speaks for the company: a
 * score above zero, an approval, an early joiner.
 */
export function roleTargetPartsOf(
  candidate: RoleTargetCandidate,
  inputs: Pick<
    RoleTargetRankingInputs,
    "study" | "openness" | "outcomes" | "settings"
  >,
): PartsOfCandidate {
  const { settings } = inputs;
  const parts: Partial<Record<RoleTargetPart, RoleTargetPartEntry>> = {};
  const reasons: RoleTargetReason[] = [];
  const present = (
    part: RoleTargetPart,
    value: number,
    figures: Record<string, number>,
  ) => {
    parts[part] = Object.freeze({
      figures: Object.freeze(figures),
      points: pointsOf(roleTargetPartWeight(part, settings), value),
      value,
    });
  };

  const named = candidate.namedOrdinal !== null;
  present("named", named ? roleTargetPartFull : 0, {
    ordinal: candidate.namedOrdinal ?? 0,
  });
  if (named) {
    reasons.push(
      Object.freeze({
        part: "named",
        template: "named_in_brief",
        values: Object.freeze({}),
      }),
    );
  }

  const study = inputs.study;
  if (study !== null && studyIsUsed(study)) {
    const feeder = candidate.feeder;
    const top = study.maxVisibleShareBp;
    const value =
      feeder === null || top <= 0
        ? 0
        : Math.min(
            roleTargetPartFull,
            floorDivide(feeder.shareBp * roleTargetPartFull, top),
          );
    present("study_share", value, {
      people: feeder?.peopleCount ?? 0,
      sampleSize: study.sampleSize,
      shareBp: feeder?.shareBp ?? 0,
      topShareBp: top,
    });
    if (feeder !== null) {
      reasons.push(
        Object.freeze({
          part: "study_share",
          template: "study_share",
          values: Object.freeze({
            people: feeder.peopleCount,
            sampleSize: study.sampleSize,
          }),
        }),
      );
      if (feeder.earlyJoinerKnownCount >= roleTargetEarlyJoinerKnownMinimum) {
        present(
          "early_joiners",
          floorDivide(
            feeder.earlyJoinerCount * roleTargetPartFull,
            feeder.earlyJoinerKnownCount,
          ),
          {
            early: feeder.earlyJoinerCount,
            known: feeder.earlyJoinerKnownCount,
          },
        );
        if (feeder.earlyJoinerCount >= 1) {
          reasons.push(
            Object.freeze({
              part: "early_joiners",
              template: "early_joiners",
              values: Object.freeze({
                early: feeder.earlyJoinerCount,
                known: feeder.earlyJoinerKnownCount,
              }),
            }),
          );
        }
      }
    }
  }

  const openness = inputs.openness.get(candidate.marketCompanyId);
  if (openness !== undefined && openness.state === "current") {
    const full = settings.opennessFullPoints;
    present(
      "openness",
      floorDivide(Math.min(openness.score, full) * roleTargetPartFull, full),
      { full, score: openness.score },
    );
    if (openness.score > 0) {
      for (const reason of openness.reasons.slice(
        0,
        roleTargetOpennessReasonMaximum,
      )) {
        reasons.push(
          Object.freeze({
            part: "openness",
            template: "openness_signal",
            values: Object.freeze({
              functionKey: reason.functionKey,
              kind: reason.kind,
              scope: reason.scope,
              sentence: reason.sentence,
              strength: reason.strength,
            }),
          }),
        );
      }
    }
  }

  const outcome = inputs.outcomes?.byCompany.get(candidate.marketCompanyId);
  if (outcome !== undefined && outcome.rateBasisPoints !== null) {
    present("outcomes", outcome.rateBasisPoints, {
      approved: outcome.cplApproved,
      rateBasisPoints: outcome.rateBasisPoints,
      reviewed: outcome.reviewed,
    });
    if (outcome.cplApproved >= 1) {
      reasons.push(
        Object.freeze({
          part: "outcomes",
          template: "outcomes_approved",
          values: Object.freeze({
            approved: outcome.cplApproved,
            reviewed: outcome.reviewed,
          }),
        }),
      );
    }
  }

  return Object.freeze({
    parts,
    reasons: Object.freeze(reasons),
    unavailable: Object.freeze(
      roleTargetParts.filter((part) => parts[part] === undefined),
    ),
  });
}

/** Score descending, then the company name key by code point, then the id. */
export function compareRoleTargetEntries(
  left: Pick<RoleTargetEntry, "score" | "companyNameKey" | "marketCompanyId">,
  right: Pick<RoleTargetEntry, "score" | "companyNameKey" | "marketCompanyId">,
): number {
  if (left.score !== right.score) return right.score - left.score;
  return (
    codePointOrder(left.companyNameKey, right.companyNameKey) ||
    codePointOrder(left.marketCompanyId, right.marketCompanyId)
  );
}

// ---------------------------------------------------------------------------
// The ranking
// ---------------------------------------------------------------------------

export function roleTargetThinReasonOf(
  study: RoleTargetStudyInput | null,
): RoleTargetThinReason | null {
  if (study === null) return "no_study";
  if (!study.currentForBrief) return "study_outdated";
  if (study.quality === "thin") return "thin_study";
  return null;
}

/**
 * The sources a candidate counts for: a feeder counts only when the study is used, so a feeder of a thin
 * study feeds the hints and is not listed for it.
 */
function sourcesFor(
  candidate: RoleTargetCandidate,
  studyUsed: boolean,
): readonly RoleTargetSource[] {
  return candidate.sources.filter((source) => source !== "feeder" || studyUsed);
}

type Judged = Readonly<{
  candidate: RoleTargetCandidate;
  sources: readonly RoleTargetSource[];
  stageVerdict: RoleTargetStageVerdict | null;
}>;

/**
 * Ranks a Role's candidate companies. Excluded first: the client, a company the Role's exclusion list
 * covers, and (when the client's stage is known) a company the sourcing stage rule calls stronger than the
 * client. Then each remaining company is scored on the parts it has; one with no reason is left out and
 * counted, and the list is cut at the policy's limit. Pure: the same inputs give the same ranking.
 */
export function rankRoleTargets(
  inputs: RoleTargetRankingInputs,
): RoleTargetRanking {
  const { settings, study } = inputs;
  const studyUsed = studyIsUsed(study);
  const thinReason = roleTargetThinReasonOf(study);
  const clientStage: AutonomousSourcingCompanyStage =
    inputs.brief.clientStage ?? unknownStage;
  const stageChecked = isAutonomousSourcingClientStageKnown(clientStage);

  const exclusions: Record<RoleTargetExclusionCountKey, number> = {
    aboveClient: 0,
    client: 0,
    industryTruncated: inputs.counts.industryTruncated,
    nameOnlyFeeders: inputs.counts.nameOnlyFeeders,
    namedOverflow: inputs.counts.namedOverflow,
    overLimit: 0,
    roleExclusion: 0,
    unresolvedNamed: inputs.counts.unresolvedNamed,
    untrackedFeeders: inputs.counts.untrackedFeeders,
    withoutReason: 0,
  };

  const judged: Judged[] = [];
  const candidates = [...inputs.candidates].sort((left, right) =>
    codePointOrder(left.marketCompanyId, right.marketCompanyId),
  );
  for (const candidate of candidates) {
    const sources = sourcesFor(candidate, studyUsed);
    const counts = sources.length > 0;
    if (candidate.exclusion === "client") {
      if (counts) exclusions.client += 1;
      continue;
    }
    if (candidate.exclusion === "role_exclusion") {
      if (counts) exclusions.roleExclusion += 1;
      continue;
    }
    let stageVerdict: RoleTargetStageVerdict | null = null;
    if (stageChecked) {
      const verdict = autonomousSourcingStageVerdict(
        clientStage,
        roleTargetStageOf(
          inputs.histories.get(candidate.marketCompanyId),
          inputs.today,
          inputs.asOfSettings,
        ),
      );
      if (isAutonomousSourcingStageAbove(verdict)) {
        if (counts) exclusions.aboveClient += 1;
        continue;
      }
      stageVerdict = verdict === "below" ? "below" : "stage_unknown";
    }
    judged.push({ candidate, sources, stageVerdict });
  }

  const scored: RoleTargetEntry[] = [];
  for (const item of judged) {
    if (item.sources.length === 0) continue;
    const made = roleTargetPartsOf(item.candidate, inputs);
    if (made.reasons.length === 0) {
      exclusions.withoutReason += 1;
      continue;
    }
    const openness = inputs.openness.get(item.candidate.marketCompanyId);
    let score = 0;
    for (const part of roleTargetParts) score += made.parts[part]?.points ?? 0;
    scored.push({
      companyName: item.candidate.companyName,
      companyNameKey: roleTargetCompanyNameKey(item.candidate.companyName),
      marketCompanyId: item.candidate.marketCompanyId,
      opennessScore:
        openness !== undefined && openness.state === "current"
          ? openness.score
          : null,
      opennessState: openness?.state ?? null,
      parts: made.parts,
      rank: 0,
      reasons: made.reasons,
      score,
      sources: item.sources,
      stageVerdict: item.stageVerdict,
      unavailableParts: made.unavailable,
    });
  }
  scored.sort(compareRoleTargetEntries);
  const limit = Math.min(settings.listLimit, roleTargetEntryMaximum);
  exclusions.overLimit = Math.max(0, scored.length - limit);
  const entries = scored
    .slice(0, limit)
    .map((entry, index) => Object.freeze({ ...entry, rank: index + 1 }));

  const unavailableParts = roleTargetParts.filter((part) =>
    entries.every((entry) => entry.parts[part] === undefined),
  );
  return Object.freeze({
    entries: Object.freeze(entries),
    exclusions: Object.freeze(exclusions),
    hints: roleTargetSearchHints(
      inputs,
      judged.map((item) => item.candidate),
    ),
    outcomeKindBasis: inputs.outcomes?.kindBasis ?? null,
    outcomeScope: inputs.outcomes?.scope ?? null,
    stageChecked,
    studyUsed,
    thinInputs: thinReason !== null,
    thinReason,
    unavailableParts: Object.freeze(unavailableParts),
  });
}

/**
 * The hints the persona writer reads: the study's title variants (at most twenty, in the study's order),
 * its top feeders that are tracked and not excluded with the day before which joining counts as early, and
 * the usual time in the role when enough sampled people had a tenure. A study that is not made for this
 * brief gives no hint, and a thin one gives its hints flagged thin. `kept` are the candidates that survived
 * the exclusions.
 */
export function roleTargetSearchHints(
  inputs: RoleTargetRankingInputs,
  kept: readonly RoleTargetCandidate[],
): RoleTargetSearchHints {
  const { study, settings } = inputs;
  const current = study !== null && study.currentForBrief ? study : null;
  const beforeStage = companyAsOfStages[
    inputs.asOfSettings.earlyJoinerBeforeStageRank - 1
  ] as CompanyAsOfStage;
  const feeders =
    current === null
      ? []
      : kept
          .filter(
            (
              candidate,
            ): candidate is RoleTargetCandidate & {
              feeder: RoleTargetFeederFigures;
            } => candidate.feeder !== null,
          )
          .sort((left, right) => left.feeder.rank - right.feeder.rank)
          .slice(
            0,
            Math.min(settings.hintFeederCount, roleTargetHintFeederMaximum),
          )
          .map((candidate) => {
            const history = inputs.histories.get(candidate.marketCompanyId);
            return Object.freeze({
              companyName: candidate.companyName,
              earlyJoin:
                history === undefined
                  ? Object.freeze({ status: "unknown" as const })
                  : roleTargetEarlyJoinCutoff(history, inputs.asOfSettings),
              marketCompanyId: candidate.marketCompanyId,
              peopleCount: candidate.feeder.peopleCount,
              providerCompanyId: candidate.feeder.providerCompanyId,
              shareBp: candidate.feeder.shareBp,
            });
          });
  return Object.freeze({
    earlyJoinRule: Object.freeze({
      beforeStage,
      headcountUnder: inputs.asOfSettings.earlyJoinerHeadcountUnder,
    }),
    feeders: Object.freeze(feeders),
    schemaVersion: roleTargetSearchHintsSchemaVersion,
    studyId: current?.studyId ?? null,
    studyQuality: current?.quality ?? null,
    titleVariants: Object.freeze(
      (current?.titles ?? [])
        .slice(0, roleTargetTitleHintMaximum)
        .map((title) =>
          Object.freeze({
            normalizedTitle: title.normalizedTitle,
            peopleCount: title.peopleCount,
            title: title.title,
          }),
        ),
    ),
    usualTimeInRole:
      current !== null &&
      current.medianRoleTenureMonths !== null &&
      current.roleTenureSampleSize >= roleTargetTenureSampleMinimum
        ? Object.freeze({
            medianMonths: current.medianRoleTenureMonths,
            sampleSize: current.roleTenureSampleSize,
          })
        : null,
  });
}

// ---------------------------------------------------------------------------
// The inputs fingerprint
// ---------------------------------------------------------------------------

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => codePointOrder(left, right))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function stageTuple(stage: AutonomousSourcingCompanyStage) {
  return [
    stage.headcount,
    stage.growthBasisPoints,
    stage.latestRound,
    stage.fundingTotalUsd,
  ];
}

/**
 * SHA-256 over a canonical JSON array of everything a ranking reads, led by `roleTargetInputsVersion`: the
 * brief's fingerprint and function, the study read and whether it was used, the eleven settings' values (not
 * the version that holds them), the outcome basis, the client's stage, every candidate with its sources,
 * exclusion, stage, openness (the raw score and the reasons' figures), outcome counts, feeder figures and
 * early-join day, and the hint inputs and counts. The raw openness score is an input so that a material
 * change always makes a new set. A change to this list needs a new version.
 */
export async function roleTargetInputsFingerprint(
  inputs: RoleTargetRankingInputs,
): Promise<string> {
  const study = inputs.study;
  const clientStage: AutonomousSourcingCompanyStage =
    inputs.brief.clientStage ?? unknownStage;
  const candidates = [...inputs.candidates]
    .sort((left, right) =>
      codePointOrder(left.marketCompanyId, right.marketCompanyId),
    )
    .map((candidate) => {
      const history = inputs.histories.get(candidate.marketCompanyId);
      const openness = inputs.openness.get(candidate.marketCompanyId);
      const outcome = inputs.outcomes?.byCompany.get(candidate.marketCompanyId);
      return [
        candidate.marketCompanyId,
        candidate.companyName,
        candidate.sources,
        candidate.namedOrdinal,
        candidate.feeder === null
          ? null
          : [
              candidate.feeder.rank,
              candidate.feeder.providerCompanyId,
              candidate.feeder.peopleCount,
              candidate.feeder.shareBp,
              candidate.feeder.earlyJoinerCount,
              candidate.feeder.earlyJoinerKnownCount,
            ],
        candidate.exclusion,
        stageTuple(
          roleTargetStageOf(history, inputs.today, inputs.asOfSettings),
        ),
        openness === undefined ? null : openness.state,
        openness !== undefined && openness.state === "current"
          ? [
              openness.score,
              openness.reasons
                .slice(0, roleTargetOpennessReasonMaximum)
                .map((reason) => [
                  reason.kind,
                  reason.strength,
                  reason.scope,
                  reason.functionKey,
                  reason.sentence,
                ]),
            ]
          : null,
        outcome === undefined
          ? null
          : [outcome.reviewed, outcome.cplApproved, outcome.rateBasisPoints],
        history === undefined
          ? null
          : roleTargetEarlyJoinCutoff(history, inputs.asOfSettings),
      ];
    });
  return sha256Hex(
    JSON.stringify(
      canonical([
        roleTargetInputsVersion,
        inputs.brief.fingerprint,
        inputs.brief.functionKey,
        study === null ? null : study.studyId,
        study === null ? null : [study.quality, study.currentForBrief],
        roleTargetThinReasonOf(study),
        [
          inputs.settings.listLimit,
          inputs.settings.namedWeight,
          inputs.settings.studyShareWeight,
          inputs.settings.opennessWeight,
          inputs.settings.outcomesWeight,
          inputs.settings.earlyJoinerWeight,
          inputs.settings.opennessFullPoints,
          inputs.settings.opennessChangePoints,
          inputs.settings.industryCandidateLimit,
          inputs.settings.movePlaces,
          inputs.settings.hintFeederCount,
        ],
        inputs.asOfSettings.earlyJoinerBeforeStageRank,
        inputs.asOfSettings.earlyJoinerHeadcountUnder,
        inputs.outcomes === null
          ? null
          : [inputs.outcomes.scope, inputs.outcomes.kindBasis],
        isAutonomousSourcingClientStageKnown(clientStage),
        stageTuple(clientStage),
        study === null
          ? null
          : [
              study.sampleSize,
              study.maxVisibleShareBp,
              study.titles.map((title) => [
                title.title,
                title.normalizedTitle,
                title.peopleCount,
              ]),
              study.medianRoleTenureMonths,
              study.roleTenureSampleSize,
            ],
        candidates,
        [
          inputs.counts.unresolvedNamed,
          inputs.counts.namedOverflow,
          inputs.counts.untrackedFeeders,
          inputs.counts.nameOnlyFeeders,
          inputs.counts.industryTruncated,
        ],
        [...inputs.untrackedFeederProviderIds].sort(codePointOrder),
      ]),
    ),
  );
}

export { marketOpennessStates as roleTargetOpennessStates };
