/**
 * PRO-760. A role study samples the people who hold a Role's kind of job today at companies like the
 * client's and keeps only counts: which employers they came from, which titles they use, how long they
 * have held the job. It never keeps a person. The sample is the provider's current holders, not the people
 * Provena sourced, so it is a fairer picture than our own stints.
 *
 * SQL selects and stores; this module decides. It holds the vocabularies the database and the workflow
 * share, the rule that picks the companies to sample, the rule that decides who counts, and the counting.
 * The provider filters `current.company`, `current.function` and `current.seniority` do not correlate
 * across a person's current jobs, so eligibility is checked again here on one job. The money, the days, the
 * sample size and every minimum are talent intelligence policy settings read from the version a study
 * pinned and are never written here.
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_talent_intelligence_role_talent_studies.sql`.
 * `scripts/database/talent-intelligence-role-talent-study-catalogue.test.ts` fails when a literal differs
 * from the values here.
 */

import {
  partialDateDayBounds,
  type PartialCalendarDate,
} from "../partial-date-months.ts";
import {
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityLevels,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import {
  companyAsOfEarliestDay,
  companyAsOfQuestionMaximum,
  type CompanyEarlyJoiner,
} from "./company-as-of.ts";
import type { TalentIntelligencePolicyValues } from "./policy.ts";
import { talentFunctionKeyForCrustdataLabel } from "./role-function.ts";

export const roleTalentStudyStatuses = Object.freeze([
  "queued",
  "sampling",
  "completed",
  "thin",
  "failed",
] as const);
export type RoleTalentStudyStatus = (typeof roleTalentStudyStatuses)[number];

/** Why a study was requested. `member` is a Member's own request; the others are the sweep's. */
export const roleTalentStudyRequestReasons = Object.freeze([
  "first",
  "brief_changed",
  "aged",
  "member",
] as const);
export type RoleTalentStudyRequestReason =
  (typeof roleTalentStudyRequestReasons)[number];

export const roleTalentStudyRequestOutcomes = Object.freeze([
  "requested",
  "already_active",
  "already_current",
  "recently_failed",
  "role_not_found",
  "idempotency_conflict",
  "invalid_request",
] as const);
export type RoleTalentStudyRequestOutcome =
  (typeof roleTalentStudyRequestOutcomes)[number];

/** A Member's request is never held back by a recent failure, and an actor can be refused. */
export const roleTalentStudyMemberRequestOutcomes = Object.freeze([
  "requested",
  "already_active",
  "already_current",
  "role_not_found",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const);
export type RoleTalentStudyMemberRequestOutcome =
  (typeof roleTalentStudyMemberRequestOutcomes)[number];

export const roleTalentStudyWalkOutcomes = Object.freeze([
  "listed",
  "busy",
  "invalid_request",
] as const);
export type RoleTalentStudyWalkOutcome =
  (typeof roleTalentStudyWalkOutcomes)[number];

export const roleTalentStudyClaimOutcomes = Object.freeze([
  "claimed",
  "empty",
  "busy",
  "not_due",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyClaimOutcome =
  (typeof roleTalentStudyClaimOutcomes)[number];

export const roleTalentStudyCompaniesOutcomes = Object.freeze([
  "read",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyCompaniesOutcome =
  (typeof roleTalentStudyCompaniesOutcomes)[number];

export const roleTalentStudyBeginOutcomes = Object.freeze([
  "admitted",
  "waiting",
  "daily_limit_reached",
  "cap_reached",
  "not_eligible",
  "brief_changed",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyBeginOutcome =
  (typeof roleTalentStudyBeginOutcomes)[number];

export const roleTalentStudyEndOutcomes = Object.freeze([
  "ended",
  "unchanged",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyEndOutcome =
  (typeof roleTalentStudyEndOutcomes)[number];

export const roleTalentStudyCompleteOutcomes = Object.freeze([
  "recorded",
  "released",
  "unchanged",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyCompleteOutcome =
  (typeof roleTalentStudyCompleteOutcomes)[number];

export const roleTalentStudyPeersOutcomes = Object.freeze([
  "read",
  "not_ready",
  "not_found",
  "invalid_request",
] as const);
export type RoleTalentStudyPeersOutcome =
  (typeof roleTalentStudyPeersOutcomes)[number];

export const roleTalentStudyLoadOutcomes = Object.freeze([
  "loaded",
  "role_not_found",
] as const);
export type RoleTalentStudyLoadOutcome =
  (typeof roleTalentStudyLoadOutcomes)[number];

export const roleTalentStudyMemberLoadOutcomes = Object.freeze([
  "loaded",
  "role_not_found",
  "actor_forbidden",
] as const);
export type RoleTalentStudyMemberLoadOutcome =
  (typeof roleTalentStudyMemberLoadOutcomes)[number];

/** Why a study ended `failed`. */
export const roleTalentStudyResultCodes = Object.freeze([
  "brief_not_ready",
  "role_unavailable",
  "brief_changed",
  "function_not_sampleable",
  "no_comparison_companies",
  "companies_unreadable",
  "provider_failed",
  "payload_refused",
  "provider_ambiguous",
  "interrupted",
  "retries_exhausted",
] as const);
export type RoleTalentStudyResultCode =
  (typeof roleTalentStudyResultCodes)[number];

/** The codes a study can be ended with before a paid call was made. */
export const roleTalentStudyEndCodes = Object.freeze([
  "brief_not_ready",
  "role_unavailable",
  "brief_changed",
  "function_not_sampleable",
  "no_comparison_companies",
  "companies_unreadable",
] as const);
export type RoleTalentStudyEndCode = (typeof roleTalentStudyEndCodes)[number];

/** What the provider call came to, as the complete door reads it. */
export const roleTalentStudyAnswers = Object.freeze([
  "sampled",
  "failed",
  "ambiguous",
  "refused",
  "not_sent",
] as const);
export type RoleTalentStudyAnswer = (typeof roleTalentStudyAnswers)[number];

export const roleTalentStudySizeBases = Object.freeze([
  "client_stage",
  "client_market",
  "unknown",
] as const);
export type RoleTalentStudySizeBasis =
  (typeof roleTalentStudySizeBases)[number];

export const roleTalentStudyIndustrySources = Object.freeze([
  "client",
  "named",
  "none",
] as const);
export type RoleTalentStudyIndustrySource =
  (typeof roleTalentStudyIndustrySources)[number];

export const roleTalentStudyQualities = Object.freeze([
  "usable",
  "thin",
] as const);
export type RoleTalentStudyQuality = (typeof roleTalentStudyQualities)[number];

export const roleTalentEarlyJoinerVerdicts = Object.freeze([
  "yes",
  "no",
  "unknown",
] as const);
export type RoleTalentEarlyJoinerVerdict =
  (typeof roleTalentEarlyJoinerVerdicts)[number];

/** What the provider's search can answer with when it does not answer. The adapter's own list is held equal by a test. */
export const roleTalentSampleErrorCodes = Object.freeze([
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
] as const);
export type RoleTalentSampleErrorCode =
  (typeof roleTalentSampleErrorCodes)[number];

/** Codes after which no later study would fare differently, so a run ends. */
export const roleTalentStudyAccountStopCodes = Object.freeze([
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
] as const);

/** Why a run stops claiming: the cap, the daily share, or an account-level provider failure. */
export const roleTalentStudyStopReasons = Object.freeze([
  "cap_reached",
  "daily_limit_reached",
  ...roleTalentStudyAccountStopCodes,
] as const);
export type RoleTalentStudyStopReason =
  (typeof roleTalentStudyStopReasons)[number];

/** The most companies one search names; the provider filter's own bound. */
export const roleTalentStudyComparisonMaximum = 50;
/** The size range doubles once when too few companies qualify. */
export const roleTalentStudyWidenMultiplier = 2;
export const roleTalentStudyFeederMaximum = 500;
export const roleTalentStudyTitleMaximum = 200;
export const roleTalentStudyJobsMaximum = 20;
/** A study that has been sampling this long was left behind by a crash and is settled, never resent. */
export const roleTalentStudyInterruptMinutes = 15;
export const roleTalentStudyAttemptMaximum = 3;
/** The Crustdata pacing endpoint a study's search is admitted through, and its requests a minute. */
export const roleTalentStudyPacingEndpoint = "search";
export const roleTalentStudyPacingPerMinute = 30;
/** A figure that points at fewer people than this is never returned, whatever the setting says. */
export const roleTalentStudyFeederFloor = 3;
export const roleTalentStudyCompanyNameMaximum = 300;
/** A figure of months above this is a date the provider got wrong, and is left out rather than stored. */
export const roleTalentStudyMonthsMaximum = 1200;
export const roleTalentStudyTitleLengthMaximum = 200;
export const roleTalentStudyReservationKeyPrefix = "role-talent-study:";
export const roleTalentStudyPeerKeyPrefix = "role-study:";
export const roleTalentStudyCompaniesCandidateMaximum = 2000;
/** The industry keys of one company the companies read returns, and the longest key. */
export const roleTalentStudyIndustryKeysMaximum = 100;
export const roleTalentStudyIndustryKeyLengthMaximum = 200;
export const roleTalentStudyNamedMaximum = 50;
export const roleTalentStudySampleMaximum = 500;
export const roleTalentStudyWalkLimitMaximum = 200;

/**
 * Crustdata's `seniority_level` labels each Role seniority counts as. A label may serve two levels: the
 * provider has ten, the ladder seven. `Strategic` is read as no level.
 */
export const talentSeniorityCrustdataLabels: Readonly<
  Record<RoleBrainSeniorityLevel, readonly string[]>
> = Object.freeze({
  junior: Object.freeze(["In Training", "Entry Level"]),
  mid: Object.freeze(["Entry Level", "Senior"]),
  senior: Object.freeze(["Senior"]),
  lead: Object.freeze(["Senior", "Entry Level Manager"]),
  manager: Object.freeze(["Entry Level Manager", "Experienced Manager"]),
  director: Object.freeze(["Director"]),
  executive: Object.freeze(["Vice President", "CXO", "Owner / Partner"]),
});

/**
 * Code point order, which is the byte order of UTF-8 text and so the order the database's `C` collation
 * gives the same strings. The complete door checks the order of the feeders it is given with that collation.
 */
function codePointOrder(left: string, right: string): number {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const shared = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < shared; index += 1) {
    const difference =
      (leftPoints[index] as string).codePointAt(0)! -
      (rightPoints[index] as string).codePointAt(0)!;
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return Math.sign(leftPoints.length - rightPoints.length);
}

/** The labels of every level from `min` to `max`, once each, in the provider vocabulary's order. */
export function roleTalentStudySeniorityLabels(
  min: RoleBrainSeniorityLevel,
  max: RoleBrainSeniorityLevel,
): readonly string[] {
  const first = roleBrainSeniorityLevelRank(min);
  const last = roleBrainSeniorityLevelRank(max);
  const labels = new Set<string>();
  for (const level of roleBrainSeniorityLevels) {
    const rank = roleBrainSeniorityLevelRank(level);
    if (rank < first || rank > last) continue;
    for (const label of talentSeniorityCrustdataLabels[level]) {
      labels.add(label);
    }
  }
  return Object.freeze([...labels].sort(codePointOrder));
}

export type RoleTalentStudySettings = Readonly<{
  maxAgeDays: number;
  sampleLimit: number;
  minimumSample: number;
  feederMinimumPeople: number;
  titleMinimumPeople: number;
  minimumCompanies: number;
  sizeRangePercent: number;
  reserveMicroUsdPerResult: number;
  dailyLimitMicroUsd: number;
  peerTrackingCount: number;
}>;

const policyKeys = {
  maxAgeDays: "role_study_max_age_days",
  sampleLimit: "role_study_sample_limit",
  minimumSample: "role_study_minimum_sample",
  feederMinimumPeople: "role_study_feeder_minimum_people",
  titleMinimumPeople: "role_study_title_minimum_people",
  minimumCompanies: "role_study_minimum_companies",
  sizeRangePercent: "role_study_size_range_percent",
  reserveMicroUsdPerResult: "role_study_reserve_micro_usd_per_result",
  dailyLimitMicroUsd: "role_study_daily_limit_micro_usd",
  peerTrackingCount: "role_study_peer_tracking_count",
} as const;

/** The ten settings out of a policy version's values. A missing or non-integer one is a defect, not a default. */
export function roleTalentStudySettingsFromPolicy(
  values: TalentIntelligencePolicyValues,
): RoleTalentStudySettings {
  const read = (key: string): number => {
    const value = values[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new RangeError(`The policy setting ${key} is not an integer.`);
    }
    return value;
  };
  return Object.freeze({
    maxAgeDays: read(policyKeys.maxAgeDays),
    sampleLimit: read(policyKeys.sampleLimit),
    minimumSample: read(policyKeys.minimumSample),
    feederMinimumPeople: read(policyKeys.feederMinimumPeople),
    titleMinimumPeople: read(policyKeys.titleMinimumPeople),
    minimumCompanies: read(policyKeys.minimumCompanies),
    sizeRangePercent: read(policyKeys.sizeRangePercent),
    reserveMicroUsdPerResult: read(policyKeys.reserveMicroUsdPerResult),
    dailyLimitMicroUsd: read(policyKeys.dailyLimitMicroUsd),
    peerTrackingCount: read(policyKeys.peerTrackingCount),
  });
}

/** An industry label as the tracker compares it: trimmed and lower-cased, never a taxonomy. Null when empty. */
export function roleTalentIndustryKey(label: string): string | null {
  const key = label.trim().toLowerCase();
  return key === "" ? null : key;
}

/** A Crustdata company id the provider filter can carry: a positive safe integer written without a sign. */
export function isRoleTalentCrustCompanyId(
  value: string | null,
): value is string {
  return (
    value !== null &&
    /^[1-9][0-9]{0,18}$/u.test(value) &&
    Number.isSafeInteger(Number(value))
  );
}

export type RoleTalentCompanyCandidate = Readonly<{
  marketCompanyId: string;
  crustCompanyId: string | null;
  headcount: number | null;
  industryKeys: readonly string[];
  trackingStatus: "tracked" | "dormant";
}>;

export type RoleTalentCompaniesRead = Readonly<{
  client: RoleTalentCompanyCandidate | null;
  /** The companies the brief names, in the brief's order, that resolved to one market company. */
  named: readonly RoleTalentCompanyCandidate[];
  unresolvedNamedCount: number;
  candidates: readonly RoleTalentCompanyCandidate[];
  candidatesTruncated: boolean;
}>;

export type RoleTalentComparisonSet = Readonly<{
  companies: readonly Readonly<{
    marketCompanyId: string;
    crustCompanyId: string;
  }>[];
  widened: boolean;
  /** True when the read cut the candidates at its bound, so the set was chosen from a part of them. */
  candidatesTruncated: boolean;
  sizeBasis: RoleTalentStudySizeBasis;
  clientHeadcount: number | null;
  industrySource: RoleTalentStudyIndustrySource;
  excludedWithoutCrustId: number;
  namedCount: number;
}>;

type UsableCandidate = Readonly<{
  marketCompanyId: string;
  crustCompanyId: string;
  headcount: number | null;
}>;

function keysOf(company: RoleTalentCompanyCandidate | null): readonly string[] {
  if (company === null) return [];
  return company.industryKeys.flatMap((label) => {
    const key = roleTalentIndustryKey(label);
    return key === null ? [] : [key];
  });
}

function sizeRange(
  headcount: number,
  percent: number,
): Readonly<{ minimum: number; maximum: number }> {
  return Object.freeze({
    minimum: Math.ceil((headcount * 100) / percent),
    maximum: Math.floor((headcount * percent) / 100),
  });
}

/** Whether `left` is closer to `reference` in size than `right`: the ratio of larger to smaller, cross-multiplied. */
function closerInSize(left: number, right: number, reference: number): number {
  const leftHigh = Math.max(left, reference);
  const leftLow = Math.min(left, reference);
  const rightHigh = Math.max(right, reference);
  const rightLow = Math.min(right, reference);
  const difference = leftHigh * rightLow - rightHigh * leftLow;
  return difference < 0 ? -1 : difference > 0 ? 1 : 0;
}

/**
 * The companies a study samples. The client's size is the brief's client stage headcount, else the
 * client's own market row, else unknown. Its industries are its own market row's, else those of the named
 * companies. The named companies come first in the brief's order, then the tracked companies that share an
 * industry and fall within the size range, closest in size first; an unknown size means no range and no
 * widening. When fewer companies than the setting's minimum qualify and the size is known, the range
 * widens once by doubling. The set is cut at the provider filter's bound. A company without a usable
 * Crustdata id is counted and never named, and the client itself is never in the set.
 */
export function decideRoleTalentComparisonSet(
  brief: Readonly<{ clientHeadcount: number | null }>,
  read: RoleTalentCompaniesRead,
  settings: Pick<
    RoleTalentStudySettings,
    "minimumCompanies" | "sizeRangePercent"
  >,
): RoleTalentComparisonSet {
  const clientId = read.client?.marketCompanyId ?? null;
  let sizeBasis: RoleTalentStudySizeBasis = "unknown";
  let clientHeadcount: number | null = null;
  if (brief.clientHeadcount !== null) {
    sizeBasis = "client_stage";
    clientHeadcount = brief.clientHeadcount;
  } else if (read.client?.headcount != null) {
    sizeBasis = "client_market";
    clientHeadcount = read.client.headcount;
  }

  const seen = new Set<string>(clientId === null ? [] : [clientId]);
  let excludedWithoutCrustId = 0;
  const named: UsableCandidate[] = [];
  for (const company of read.named) {
    if (seen.has(company.marketCompanyId)) continue;
    seen.add(company.marketCompanyId);
    if (!isRoleTalentCrustCompanyId(company.crustCompanyId)) {
      excludedWithoutCrustId += 1;
      continue;
    }
    named.push({
      marketCompanyId: company.marketCompanyId,
      crustCompanyId: company.crustCompanyId,
      headcount: company.headcount,
    });
  }

  let industrySource: RoleTalentStudyIndustrySource = "none";
  let industryKeys = keysOf(read.client);
  if (industryKeys.length > 0) {
    industrySource = "client";
  } else {
    industryKeys = read.named.flatMap(keysOf);
    if (industryKeys.length > 0) industrySource = "named";
  }
  const industries = new Set(industryKeys);

  const sharing = read.candidates.filter(
    (company) =>
      company.trackingStatus === "tracked" &&
      company.headcount !== null &&
      !seen.has(company.marketCompanyId) &&
      keysOf(company).some((key) => industries.has(key)),
  );
  const pick = (
    percent: number,
  ): Readonly<{ usable: UsableCandidate[]; excluded: number }> => {
    const range =
      clientHeadcount === null ? null : sizeRange(clientHeadcount, percent);
    const usable: UsableCandidate[] = [];
    let excluded = 0;
    for (const company of sharing) {
      const headcount = company.headcount as number;
      if (
        range !== null &&
        (headcount < range.minimum || headcount > range.maximum)
      ) {
        continue;
      }
      if (!isRoleTalentCrustCompanyId(company.crustCompanyId)) {
        excluded += 1;
        continue;
      }
      usable.push({
        marketCompanyId: company.marketCompanyId,
        crustCompanyId: company.crustCompanyId,
        headcount,
      });
    }
    return Object.freeze({ usable, excluded });
  };

  let widened = false;
  let picked = pick(settings.sizeRangePercent);
  if (
    named.length + picked.usable.length < settings.minimumCompanies &&
    clientHeadcount !== null
  ) {
    widened = true;
    picked = pick(settings.sizeRangePercent * roleTalentStudyWidenMultiplier);
  }
  excludedWithoutCrustId += picked.excluded;
  const industry = picked.usable;

  industry.sort((left, right) => {
    const leftHeadcount = left.headcount as number;
    const rightHeadcount = right.headcount as number;
    const bySize =
      clientHeadcount === null
        ? rightHeadcount - leftHeadcount
        : closerInSize(leftHeadcount, rightHeadcount, clientHeadcount);
    return bySize !== 0
      ? bySize
      : codePointOrder(left.marketCompanyId, right.marketCompanyId);
  });

  const chosen = [...named, ...industry].slice(
    0,
    roleTalentStudyComparisonMaximum,
  );
  const namedCount = Math.min(named.length, chosen.length);
  return Object.freeze({
    companies: Object.freeze(
      chosen.map((company) =>
        Object.freeze({
          marketCompanyId: company.marketCompanyId,
          crustCompanyId: company.crustCompanyId,
        }),
      ),
    ),
    widened,
    candidatesTruncated: read.candidatesTruncated,
    sizeBasis,
    clientHeadcount,
    industrySource,
    excludedWithoutCrustId,
    namedCount,
  });
}

export type RoleTalentSampleJob = Readonly<{
  crustCompanyId: string | null;
  companyName: string | null;
  title: string | null;
  start: PartialCalendarDate | null;
  end: PartialCalendarDate | null;
  seniorityLabel: string | null;
  functionLabel: string | null;
}>;

/** One sampled profile as the adapter reads it: jobs and a normalised title, and nothing that names the person. */
export type RoleTalentSampleProfile = Readonly<{
  current: readonly RoleTalentSampleJob[];
  past: readonly RoleTalentSampleJob[];
  normalizedTitle: string | null;
}>;

/** A person who counts: the one current job that matches, the past jobs and the title the provider normalised. */
export type RoleTalentEligiblePerson = Readonly<{
  matching: RoleTalentSampleJob;
  past: readonly RoleTalentSampleJob[];
  normalizedTitle: string | null;
}>;

function foldText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function clampText(text: string, maximum: number): string {
  const characters = Array.from(text);
  return characters.length <= maximum
    ? text
    : characters.slice(0, maximum).join("").trim();
}

/**
 * The people who count: one current job has a Crustdata company id in the set, the Role's function and a
 * seniority label of the band. That job is the person's matching job (the first such job in the
 * provider's order). Everyone else is dropped and counted.
 */
export function selectRoleTalentEligiblePeople(
  profiles: readonly RoleTalentSampleProfile[],
  set: Pick<RoleTalentComparisonSet, "companies">,
  functionLabel: string,
  seniorityLabels: readonly string[],
): Readonly<{
  eligible: readonly RoleTalentEligiblePerson[];
  droppedCount: number;
}> {
  const companyIds = new Set(
    set.companies.map((company) => company.crustCompanyId),
  );
  const wanted = talentFunctionKeyForCrustdataLabel(functionLabel).functionKey;
  const labels = new Set(seniorityLabels.map(foldText));
  const eligible: RoleTalentEligiblePerson[] = [];
  let droppedCount = 0;
  for (const profile of profiles) {
    const matching = profile.current.find(
      (job) =>
        job.crustCompanyId !== null &&
        companyIds.has(job.crustCompanyId) &&
        job.functionLabel !== null &&
        wanted !== "other" &&
        talentFunctionKeyForCrustdataLabel(job.functionLabel).functionKey ===
          wanted &&
        job.seniorityLabel !== null &&
        labels.has(foldText(job.seniorityLabel)),
    );
    if (matching === undefined) {
      droppedCount += 1;
      continue;
    }
    eligible.push(
      Object.freeze({
        matching,
        past: profile.past.slice(0, roleTalentStudyJobsMaximum),
        normalizedTitle: profile.normalizedTitle,
      }),
    );
  }
  return Object.freeze({
    eligible: Object.freeze(eligible),
    droppedCount,
  });
}

export type RoleTalentEarlyJoinerQuestion = Readonly<{
  personIndex: number;
  marketCompanyId: string;
  start: PartialCalendarDate;
}>;

function dayText(day: Readonly<{ year: number; month: number; day: number }>) {
  const pad = (value: number, width: number) =>
    String(value).padStart(width, "0");
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
}

/**
 * One early joiner question for each person whose matching job has a start the as of door can answer (a
 * date from 1900 up to today) at a company that is a market company. A person without such a start is not
 * asked and counts as unknown. `today` is a UTC day.
 */
export function roleTalentEarlyJoinerQuestions(
  eligible: readonly RoleTalentEligiblePerson[],
  crustToMarket: ReadonlyMap<string, string>,
  today: string,
): readonly RoleTalentEarlyJoinerQuestion[] {
  const questions: RoleTalentEarlyJoinerQuestion[] = [];
  for (const [personIndex, person] of eligible.entries()) {
    if (questions.length >= companyAsOfQuestionMaximum) break;
    const start = person.matching.start;
    const crustId = person.matching.crustCompanyId;
    if (start === null || crustId === null) continue;
    const marketCompanyId = crustToMarket.get(crustId);
    if (marketCompanyId === undefined) continue;
    const bounds = partialDateDayBounds(start);
    if (bounds === null) continue;
    const earliest = dayText(bounds.earliest);
    if (earliest < companyAsOfEarliestDay || earliest > today) continue;
    questions.push(Object.freeze({ personIndex, marketCompanyId, start }));
  }
  return Object.freeze(questions);
}

/** What an early joiner answer says about a person: only an answered yes or no is known. */
export function roleTalentEarlyJoinerVerdict(
  answer: CompanyEarlyJoiner,
): RoleTalentEarlyJoinerVerdict {
  return answer.status === "answered" ? answer.answer : "unknown";
}

/** The middle value; for an even count the whole-number middle of the two in the middle. Null when empty. */
export function roleTalentStudyMedian(
  values: readonly number[],
): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const upper = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[upper] as number;
  return Math.floor(
    ((sorted[upper - 1] as number) + (sorted[upper] as number)) / 2,
  );
}

export function roleTalentStudyStatusFor(
  sampleSize: number,
  minimum: number,
): "completed" | "thin" {
  return sampleSize < minimum ? "thin" : "completed";
}

export type RoleTalentFeeder = Readonly<{
  rank: number;
  employerKey: string;
  providerCompanyId: string | null;
  companyName: string;
  peopleCount: number;
  shareBp: number;
  medianTenureMonths: number | null;
  tenureSampleSize: number;
  earlyJoinerCount: number;
  earlyJoinerKnownCount: number;
}>;

export type RoleTitleFamily = Readonly<{
  normalizedTitle: string | null;
  title: string;
  peopleCount: number;
}>;

export type RoleTalentStudyResult = Readonly<{
  sampleSize: number;
  droppedCount: number;
  providerRowCount: number;
  poolEstimate: number | null;
  medianRoleTenureMonths: number | null;
  roleTenureSampleSize: number;
  feeders: readonly RoleTalentFeeder[];
  feedersOmitted: number;
  titles: readonly RoleTitleFamily[];
  titlesOmitted: number;
  status: "completed" | "thin";
}>;

/** The month a month- or day-precision date falls in, as a count of months; null for a year or a bad date. */
function monthNumber(date: PartialCalendarDate | null): number | null {
  if (date === null || date.precision === "year") return null;
  const bounds = partialDateDayBounds(date);
  if (bounds === null) return null;
  return bounds.earliest.year * 12 + (bounds.earliest.month - 1);
}

function employerKeyOf(job: RoleTalentSampleJob): string | null {
  if (job.crustCompanyId !== null) return `crust:${job.crustCompanyId}`;
  const name = job.companyName === null ? "" : foldText(job.companyName);
  return name === ""
    ? null
    : `name:${clampText(name, roleTalentStudyCompanyNameMaximum)}`;
}

function mostFrequent(forms: ReadonlyMap<string, number>): string {
  let best: string | null = null;
  let bestCount = 0;
  for (const [form, count] of forms) {
    if (
      count > bestCount ||
      (count === bestCount && best !== null && codePointOrder(form, best) < 0)
    ) {
      best = form;
      bestCount = count;
    }
  }
  return best as string;
}

function tally(forms: Map<string, number>, form: string): void {
  forms.set(form, (forms.get(form) ?? 0) + 1);
}

type FeederTally = {
  providerCompanyId: string | null;
  names: Map<string, number>;
  peopleCount: number;
  tenures: number[];
  earlyJoinerCount: number;
  earlyJoinerKnownCount: number;
};

function tallyFeeders(
  eligible: readonly RoleTalentEligiblePerson[],
  verdicts: ReadonlyMap<number, RoleTalentEarlyJoinerVerdict>,
): Map<string, FeederTally> {
  const feeders = new Map<string, FeederTally>();
  for (const [index, person] of eligible.entries()) {
    const ownKey =
      person.matching.crustCompanyId === null
        ? null
        : `crust:${person.matching.crustCompanyId}`;
    const ownName =
      person.matching.companyName === null
        ? ""
        : foldText(person.matching.companyName);
    const perPerson = new Map<
      string,
      { id: string | null; names: string[]; months: number | null }
    >();
    for (const job of person.past) {
      const key = employerKeyOf(job);
      if (key === null || key === ownKey) continue;
      if (
        job.crustCompanyId === null &&
        ownName !== "" &&
        key === `name:${clampText(ownName, roleTalentStudyCompanyNameMaximum)}`
      ) {
        continue;
      }
      const entry = perPerson.get(key) ?? {
        id: job.crustCompanyId,
        names: [],
        months: null,
      };
      if (job.companyName !== null && job.companyName.trim() !== "") {
        entry.names.push(
          clampText(job.companyName.trim(), roleTalentStudyCompanyNameMaximum),
        );
      }
      const start = monthNumber(job.start);
      const end = monthNumber(job.end);
      if (start !== null && end !== null && end >= start) {
        entry.months = (entry.months ?? 0) + (end - start);
      }
      perPerson.set(key, entry);
    }
    const verdict = verdicts.get(index) ?? "unknown";
    for (const [key, entry] of perPerson) {
      const feeder = feeders.get(key) ?? {
        providerCompanyId: entry.id,
        names: new Map<string, number>(),
        peopleCount: 0,
        tenures: [],
        earlyJoinerCount: 0,
        earlyJoinerKnownCount: 0,
      };
      for (const name of entry.names) tally(feeder.names, name);
      feeder.peopleCount += 1;
      if (
        entry.months !== null &&
        entry.months <= roleTalentStudyMonthsMaximum
      ) {
        feeder.tenures.push(entry.months);
      }
      if (verdict === "yes") feeder.earlyJoinerCount += 1;
      if (verdict !== "unknown") feeder.earlyJoinerKnownCount += 1;
      feeders.set(key, feeder);
    }
  }
  return feeders;
}

function titleKeyOf(person: RoleTalentEligiblePerson): string | null {
  const title = person.matching.title;
  if (title === null) return null;
  const key = foldText(title);
  return key === "" ? null : key;
}

type TitleTally = {
  normalizedTitle: string | null;
  forms: Map<string, number>;
  peopleCount: number;
};

function compareFamilies(
  left: RoleTitleFamily,
  right: RoleTitleFamily,
): number {
  return (
    right.peopleCount - left.peopleCount ||
    codePointOrder(left.normalizedTitle ?? "", right.normalizedTitle ?? "") ||
    codePointOrder(left.title, right.title)
  );
}

function titleFamilies(
  eligible: readonly RoleTalentEligiblePerson[],
  minimum: number,
): Readonly<{ titles: readonly RoleTitleFamily[]; omitted: number }> {
  const groups = new Map<string, TitleTally>();
  for (const person of eligible) {
    const titleKey = titleKeyOf(person);
    if (titleKey === null) continue;
    const normalized =
      person.normalizedTitle === null || person.normalizedTitle.trim() === ""
        ? null
        : clampText(
            person.normalizedTitle.trim(),
            roleTalentStudyTitleLengthMaximum,
          );
    const groupKey = `${normalized ?? ""}\u0000${titleKey}`;
    const group = groups.get(groupKey) ?? {
      normalizedTitle: normalized,
      forms: new Map<string, number>(),
      peopleCount: 0,
    };
    tally(
      group.forms,
      clampText(
        (person.matching.title as string).trim(),
        roleTalentStudyTitleLengthMaximum,
      ),
    );
    group.peopleCount += 1;
    groups.set(groupKey, group);
  }
  // The table keeps one family for a normalised title and a title as written, and a title is cut to the
  // length the table holds, so two groups that differ only past that length store the same pair and are one
  // family.
  const stored = new Map<string, RoleTitleFamily>();
  for (const group of groups.values()) {
    const title = mostFrequent(group.forms);
    const storedKey = `${group.normalizedTitle ?? ""}\u0000${title}`;
    const existing = stored.get(storedKey);
    if (existing === undefined) {
      stored.set(
        storedKey,
        Object.freeze({
          normalizedTitle: group.normalizedTitle,
          title,
          peopleCount: group.peopleCount,
        }),
      );
    } else {
      const winner =
        existing.peopleCount >= group.peopleCount ? existing.title : title;
      stored.set(
        storedKey,
        Object.freeze({
          normalizedTitle: group.normalizedTitle,
          title: winner,
          peopleCount: existing.peopleCount + group.peopleCount,
        }),
      );
    }
  }
  const kept = [...stored.values()]
    .filter((family) => family.peopleCount >= minimum)
    .sort(compareFamilies);
  return Object.freeze({
    titles: Object.freeze(kept.slice(0, roleTalentStudyTitleMaximum)),
    omitted: Math.max(0, kept.length - roleTalentStudyTitleMaximum),
  });
}

/**
 * Counts the sample. A person counts once for each previous employer, whatever the number of stints there;
 * an employer fewer than `roleTalentStudyFeederFloor` people came from is counted in `feedersOmitted` and
 * not kept, because its figures would describe one or two people;
 * past jobs at the company they hold the matching job in are skipped. An employer is the provider's company
 * id, else its folded name. The months a person spent at an employer are the whole months of their stints
 * there that have both dates; the median is over the people with a figure and is kept with its size. Titles
 * are the matching jobs' titles folded for case and spacing, grouped under the provider's normalised title
 * when one was sent, and a title below the setting's minimum is dropped. The months in the current job run
 * from its start month to `figuresAsOf`, a UTC day; a start after it or without a month is left out.
 */
export function buildRoleTalentStudyResult(
  eligible: readonly RoleTalentEligiblePerson[],
  earlyJoinerByIndex: ReadonlyMap<number, RoleTalentEarlyJoinerVerdict>,
  figuresAsOf: string,
  settings: Pick<
    RoleTalentStudySettings,
    "minimumSample" | "titleMinimumPeople"
  >,
  context: Readonly<{
    providerRowCount: number;
    poolEstimate: number | null;
    droppedCount: number;
  }>,
): RoleTalentStudyResult {
  const sampleSize = eligible.length;
  const tallies = [...tallyFeeders(eligible, earlyJoinerByIndex)].sort(
    ([leftKey, left], [rightKey, right]) =>
      right.peopleCount - left.peopleCount || codePointOrder(leftKey, rightKey),
  );
  const kept = tallies
    .filter(([, feeder]) => feeder.peopleCount >= roleTalentStudyFeederFloor)
    .slice(0, roleTalentStudyFeederMaximum);
  const feeders = kept.map(([key, feeder], index): RoleTalentFeeder => {
    const median = roleTalentStudyMedian(feeder.tenures);
    return Object.freeze({
      rank: index + 1,
      employerKey: key,
      providerCompanyId: feeder.providerCompanyId,
      companyName: feeder.names.size === 0 ? key : mostFrequent(feeder.names),
      peopleCount: feeder.peopleCount,
      shareBp: Math.floor((feeder.peopleCount * 10_000) / sampleSize),
      medianTenureMonths: median,
      tenureSampleSize: feeder.tenures.length,
      earlyJoinerCount: feeder.earlyJoinerCount,
      earlyJoinerKnownCount: feeder.earlyJoinerKnownCount,
    });
  });
  const titles = titleFamilies(eligible, settings.titleMinimumPeople);

  const asOfBounds = partialDateDayBounds({
    precision: "day",
    value: figuresAsOf,
  });
  if (asOfBounds === null) {
    throw new RangeError("figuresAsOf is not a calendar day.");
  }
  const nowMonth =
    asOfBounds.earliest.year * 12 + (asOfBounds.earliest.month - 1);
  const tenures: number[] = [];
  for (const person of eligible) {
    const start = monthNumber(person.matching.start);
    if (start === null || start > nowMonth) continue;
    if (nowMonth - start <= roleTalentStudyMonthsMaximum) {
      tenures.push(nowMonth - start);
    }
  }
  return Object.freeze({
    sampleSize,
    droppedCount: context.droppedCount,
    providerRowCount: context.providerRowCount,
    poolEstimate: context.poolEstimate,
    medianRoleTenureMonths: roleTalentStudyMedian(tenures),
    roleTenureSampleSize: tenures.length,
    feeders: Object.freeze(feeders),
    feedersOmitted: tallies.length - feeders.length,
    titles: titles.titles,
    titlesOmitted: titles.omitted,
    status: roleTalentStudyStatusFor(sampleSize, settings.minimumSample),
  });
}

/** The feeders a read may return: those at or above the setting's minimum, and never below the floor. */
export function visibleRoleTalentFeeders<
  Feeder extends Readonly<{ peopleCount: number }>,
>(feeders: readonly Feeder[], minimum: number): readonly Feeder[] {
  const threshold = Math.max(minimum, roleTalentStudyFeederFloor);
  return Object.freeze(
    feeders.filter((feeder) => feeder.peopleCount >= threshold),
  );
}
