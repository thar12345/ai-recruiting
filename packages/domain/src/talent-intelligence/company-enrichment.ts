/**
 * PRO-754. The monthly Crustdata enrichment of a tracked market company: one paid `POST /company/enrich`
 * about once a calendar month, asking for funding rounds, headcount by function and open jobs. This
 * module holds the vocabularies the database and the workflow share, the rules that decide what part of
 * an answer is stored, and the order companies are worked in. The money (the reserve, the credit price,
 * the daily share of the cap) is a talent intelligence policy setting and is never held here.
 *
 * Only what the repository has seen is stored. A series whose shape is not the one read is reported as
 * `unrecognized` and stores nothing, one that is absent from the answer as `absent`, and nothing is
 * guessed. No person is stored: lead investors are firms, and a list that cannot be proven to name only
 * firms is unknown (`null`).
 *
 * Every tuple below is also a set of literals in
 * `supabase/migrations/*_talent_intelligence_company_enrichment.sql`.
 * `scripts/database/talent-intelligence-company-enrichment-catalogue.test.ts` fails when a literal
 * differs from the values here.
 */

import { marketHeadcountProviderErrorCodes } from "../market-signals/headcount-backfill.ts";
import {
  talentFunctionKeyForCrustdataLabel,
  type TalentFunctionKey,
} from "./role-function.ts";

/** `identify` is the free lookup of a company Crustdata has no id for, `enrich` the paid call. */
export const marketCompanyEnrichmentStages = Object.freeze([
  "identify",
  "enrich",
] as const);
export type MarketCompanyEnrichmentStage =
  (typeof marketCompanyEnrichmentStages)[number];

/**
 * Where one fetch stands. Only `refused` and `not_sent` leave the company fetchable in the same month, and
 * a `not_found` company waits the policy's retry days.
 */
export const marketCompanyEnrichmentStatuses = Object.freeze([
  "dispatching",
  "completed",
  "not_found",
  "unresolved",
  "refused",
  "failed",
  "ambiguous",
  "interrupted",
  "not_sent",
] as const);
export type MarketCompanyEnrichmentStatus =
  (typeof marketCompanyEnrichmentStatuses)[number];

/** A closed code for a fetch. No provider text is ever stored. */
export const marketCompanyEnrichmentResultCodes = Object.freeze([
  "no_confident_match",
  "name_refused",
  "ambiguous_match",
  "crust_company_duplicate",
  "identity_conflict",
  "payload_refused",
  "fetch_interrupted",
  ...marketHeadcountProviderErrorCodes,
] as const);
export type MarketCompanyEnrichmentResultCode =
  (typeof marketCompanyEnrichmentResultCodes)[number];

/** What was made of one series of an answer. `stored` includes a series that held no rows. */
export const marketCompanyEnrichmentSeriesStatuses = Object.freeze([
  "stored",
  "absent",
  "unrecognized",
] as const);
export type MarketCompanyEnrichmentSeriesStatus =
  (typeof marketCompanyEnrichmentSeriesStatuses)[number];

/** Which turn a company is worked in: a Role's target first, then never enriched, then the oldest. */
export const marketCompanyEnrichmentWorkBands = Object.freeze([
  "role_target",
  "never_enriched",
  "oldest",
] as const);
export type MarketCompanyEnrichmentWorkBand =
  (typeof marketCompanyEnrichmentWorkBands)[number];

/** Why a run ended before the companies ran out. */
export const marketCompanyEnrichmentStopReasons = Object.freeze([
  "cap_reached",
  "daily_limit_reached",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_endpoint_unavailable",
  "provider_rate_limited",
  "nothing_left",
  "round_limit",
  "configuration_unavailable",
] as const);
export type MarketCompanyEnrichmentStopReason =
  (typeof marketCompanyEnrichmentStopReasons)[number];

/** What a company's Crustdata id is: held once, still to find, or held in two ways that disagree. */
export const marketCompanyEnrichmentIdentityStates = Object.freeze([
  "known",
  "identify",
  "conflict",
] as const);
export type MarketCompanyEnrichmentIdentityState =
  (typeof marketCompanyEnrichmentIdentityStates)[number];

/** How the identification of a company is reported. */
export const marketCompanyEnrichmentIdentityResults = Object.freeze([
  "resolved",
  "not_found",
  "unresolved",
] as const);
export type MarketCompanyEnrichmentIdentityResult =
  (typeof marketCompanyEnrichmentIdentityResults)[number];

/** How the caller reports a paid fetch it dispatched. */
export const marketCompanyEnrichmentFetchResults = Object.freeze([
  "completed",
  "not_found",
  "refused",
  "failed",
  "ambiguous",
  "not_sent",
] as const);
export type MarketCompanyEnrichmentFetchResult =
  (typeof marketCompanyEnrichmentFetchResults)[number];

export const marketCompanyEnrichmentClaimOutcomes = Object.freeze([
  "claimed",
  "empty",
  "invalid_request",
] as const);
export type MarketCompanyEnrichmentClaimOutcome =
  (typeof marketCompanyEnrichmentClaimOutcomes)[number];

/**
 * What beginning a call answers. `waiting` is the account's Crustdata pacing. `cap_reached` and
 * `daily_limit_reached` write nothing and end the day's work.
 */
export const marketCompanyEnrichmentBeginOutcomes = Object.freeze([
  "admitted",
  "waiting",
  "cap_reached",
  "daily_limit_reached",
  "not_eligible",
  "identity_changed",
  "not_found",
  "invalid_request",
] as const);
export type MarketCompanyEnrichmentBeginOutcome =
  (typeof marketCompanyEnrichmentBeginOutcomes)[number];

export const marketCompanyEnrichmentIdentityOutcomes = Object.freeze([
  "identified",
  "conflict",
  "duplicate",
  "recorded",
  "not_eligible",
  "not_found",
  "invalid_request",
] as const);
export type MarketCompanyEnrichmentIdentityOutcome =
  (typeof marketCompanyEnrichmentIdentityOutcomes)[number];

export const marketCompanyEnrichmentRecordOutcomes = Object.freeze([
  "recorded",
  "unchanged",
  "not_found",
  "invalid_request",
] as const);
export type MarketCompanyEnrichmentRecordOutcome =
  (typeof marketCompanyEnrichmentRecordOutcomes)[number];

export const marketCompanyEnrichmentReadOutcomes = Object.freeze([
  "loaded",
  "not_found",
] as const);
export type MarketCompanyEnrichmentReadOutcome =
  (typeof marketCompanyEnrichmentReadOutcomes)[number];

/** A claimed company that was dispatching this long ago is settled as interrupted by the next claim. */
export const marketCompanyEnrichmentInterruptAfterMinutes = 15;
/** The most companies one claim returns, and the most it is told to leave out. */
export const marketCompanyEnrichmentClaimLimitMaximum = 20;
export const marketCompanyEnrichmentExcludedMaximum = 1000;

// ---------------------------------------------------------------------------
// What an answer may store
// ---------------------------------------------------------------------------

export const marketCompanyEnrichmentCountMaximum = 10_000_000;
export const marketCompanyEnrichmentRoundMaximum = 100;
export const marketCompanyEnrichmentLabelMaximum = 40;
export const marketCompanyEnrichmentLabelLengthMaximum = 100;
export const marketCompanyEnrichmentMonthMaximum = 120;
export const marketCompanyEnrichmentAmountMaximum = 10_000_000_000_000;
export const marketCompanyEnrichmentInvestorMaximum = 10;
export const marketCompanyEnrichmentInvestorLengthMaximum = 200;
const earliestMonth = "2000-01";
const earliestRoundDate = "1900-01-01";
const roundTypePattern = /^[a-z0-9_]{1,80}$/u;

/** `YYYY-MM-DD` of a real calendar day, else null. */
function dayOf(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return null;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function utcTomorrow(date: Date): string {
  return utcDay(new Date(date.valueOf() + 86_400_000));
}

function isCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= marketCompanyEnrichmentCountMaximum
  );
}

/** The key one round is stored under: its day and its round type. */
export function fundingRoundKey(
  announcedOn: string,
  roundType: string,
): string {
  return `${announcedOn}:${roundType}`;
}

export type MarketCompanyEnrichmentMonthlyPoint = Readonly<{
  periodMonth: string;
  observedOn: string;
  value: number;
}>;

/**
 * One point per calendar month, the one with the latest day (the later of two on one day wins), for
 * the months from 2000-01 to the month of `today`, at most the last 120. A point with no real day or a
 * count outside 0 to 10,000,000, one in a future month, one before 2000 and the months beyond the 120th
 * are dropped and counted. A point replaced by a later one of its own month is not dropped.
 */
export function bucketMonthlyPoints(
  points: readonly Readonly<{ observedOn: string; value: number }>[],
  today: Date,
): Readonly<{
  points: readonly MarketCompanyEnrichmentMonthlyPoint[];
  droppedCount: number;
}> {
  const currentMonth = utcDay(today).slice(0, 7);
  const byMonth = new Map<string, { observedOn: string; value: number }>();
  let droppedCount = 0;
  for (const point of points) {
    const day = dayOf(point.observedOn);
    if (day === null || !isCount(point.value)) {
      droppedCount += 1;
      continue;
    }
    const month = day.slice(0, 7);
    if (month < earliestMonth || month > currentMonth) {
      droppedCount += 1;
      continue;
    }
    const held = byMonth.get(month);
    if (held === undefined || day >= held.observedOn) {
      byMonth.set(month, { observedOn: day, value: point.value });
    }
  }
  const months = [...byMonth.keys()].sort();
  const kept = months.slice(-marketCompanyEnrichmentMonthMaximum);
  droppedCount += months.length - kept.length;
  return Object.freeze({
    droppedCount,
    points: Object.freeze(
      kept.map((month) => {
        const point = byMonth.get(month)!;
        return Object.freeze({
          observedOn: point.observedOn,
          periodMonth: `${month}-01`,
          value: point.value,
        });
      }),
    ),
  });
}

export type MarketCompanyEnrichmentRoundInput = Readonly<{
  announcedOn: string;
  roundType: string;
  amountUsd: number | null;
  /** Null when the firms behind the round cannot be proven, which is every round until a firm type is proven. */
  leadInvestors: readonly string[] | null;
}>;

export type MarketCompanyEnrichmentFunctionPointInput = Readonly<{
  providerLabel: string;
  observedOn: string;
  headcount: number;
}>;

export type MarketCompanyEnrichmentOpenJobsPointInput = Readonly<{
  observedOn: string;
  openJobs: number;
}>;

/**
 * What the adapter read from one answer, before any bound is applied. `droppedCount` is how many items the
 * adapter itself left out because they were not in a shape it reads (a milestone with no day, a point with
 * no count); it is carried into the count of what was dropped.
 */
export type MarketCompanyEnrichmentAnswer = Readonly<{
  droppedCount: number;
  fundingStatus: MarketCompanyEnrichmentSeriesStatus;
  fundingRounds: readonly MarketCompanyEnrichmentRoundInput[];
  functionHeadcountStatus: MarketCompanyEnrichmentSeriesStatus;
  functionHeadcount: readonly MarketCompanyEnrichmentFunctionPointInput[];
  openJobsStatus: MarketCompanyEnrichmentSeriesStatus;
  openJobs: readonly MarketCompanyEnrichmentOpenJobsPointInput[];
}>;

export type MarketCompanyEnrichmentRoundRecord = Readonly<{
  roundKey: string;
  announcedOn: string;
  roundType: string;
  amountUsd: number | null;
  leadInvestors: readonly string[] | null;
}>;

export type MarketCompanyEnrichmentFunctionPointRecord = Readonly<{
  functionKey: TalentFunctionKey;
  providerLabel: string;
  periodMonth: string;
  observedOn: string;
  headcount: number;
}>;

export type MarketCompanyEnrichmentOpenJobsPointRecord = Readonly<{
  periodMonth: string;
  observedOn: string;
  openJobs: number;
}>;

/** The exact document the record door takes. */
export type MarketCompanyEnrichmentRecordPayload = Readonly<{
  fundingStatus: MarketCompanyEnrichmentSeriesStatus;
  functionHeadcountStatus: MarketCompanyEnrichmentSeriesStatus;
  openJobsStatus: MarketCompanyEnrichmentSeriesStatus;
  droppedCount: number;
  fundingRounds: readonly MarketCompanyEnrichmentRoundRecord[];
  functionHeadcount: readonly MarketCompanyEnrichmentFunctionPointRecord[];
  openJobs: readonly MarketCompanyEnrichmentOpenJobsPointRecord[];
}>;

function storableLeadInvestors(
  value: readonly string[] | null,
): readonly string[] | null | "refused" {
  if (value === null) return null;
  if (value.length > marketCompanyEnrichmentInvestorMaximum) return "refused";
  const names: string[] = [];
  for (const name of value) {
    if (typeof name !== "string") return "refused";
    const trimmed = name.trim();
    if (
      trimmed === "" ||
      trimmed.length > marketCompanyEnrichmentInvestorLengthMaximum
    ) {
      return "refused";
    }
    names.push(trimmed);
  }
  return Object.freeze(names);
}

/**
 * The part of an answer the database stores, with every bound applied and everything left out counted:
 *
 * - a series whose status is not `stored` stores no rows;
 * - rounds: one row per round key (the first is kept), a real day from 1900-01-01 to tomorrow, a round
 *   type of lower case letters, digits and underscores, an amount from 0 to 10^13 (an amount outside it is
 *   stored as unknown), at most 100 rounds, newest first. A lead investor list that is too long or holds
 *   an empty or over-long name is stored as unknown, never cut;
 * - headcount by function: a label of 1 to 100 characters once trimmed, at most 40 labels, and each
 *   label's points bucketed by month; the function is the label's own or `other` with the label kept;
 * - open jobs: the company's points bucketed by month.
 */
export function selectStorableEnrichment(
  answer: MarketCompanyEnrichmentAnswer,
  today: Date,
): MarketCompanyEnrichmentRecordPayload {
  let droppedCount = Number.isSafeInteger(answer.droppedCount)
    ? Math.max(answer.droppedCount, 0)
    : 0;
  const tomorrow = utcTomorrow(today);

  const rounds: MarketCompanyEnrichmentRoundRecord[] = [];
  if (answer.fundingStatus === "stored") {
    const seen = new Set<string>();
    for (const round of answer.fundingRounds) {
      const announcedOn = dayOf(round.announcedOn);
      if (
        announcedOn === null ||
        announcedOn < earliestRoundDate ||
        announcedOn > tomorrow ||
        typeof round.roundType !== "string" ||
        !roundTypePattern.test(round.roundType)
      ) {
        droppedCount += 1;
        continue;
      }
      const roundKey = fundingRoundKey(announcedOn, round.roundType);
      if (seen.has(roundKey)) {
        droppedCount += 1;
        continue;
      }
      seen.add(roundKey);
      const amountKnown =
        round.amountUsd !== null &&
        Number.isSafeInteger(round.amountUsd) &&
        round.amountUsd >= 0 &&
        round.amountUsd <= marketCompanyEnrichmentAmountMaximum;
      if (round.amountUsd !== null && !amountKnown) droppedCount += 1;
      const leadInvestors = storableLeadInvestors(round.leadInvestors);
      if (leadInvestors === "refused") droppedCount += 1;
      rounds.push(
        Object.freeze({
          amountUsd: amountKnown ? round.amountUsd : null,
          announcedOn,
          leadInvestors: leadInvestors === "refused" ? null : leadInvestors,
          roundKey,
          roundType: round.roundType,
        }),
      );
    }
    rounds.sort(
      (left, right) =>
        right.announcedOn.localeCompare(left.announcedOn) ||
        left.roundType.localeCompare(right.roundType),
    );
    droppedCount += Math.max(
      rounds.length - marketCompanyEnrichmentRoundMaximum,
      0,
    );
    rounds.length = Math.min(
      rounds.length,
      marketCompanyEnrichmentRoundMaximum,
    );
  }

  const functionPoints: MarketCompanyEnrichmentFunctionPointRecord[] = [];
  if (answer.functionHeadcountStatus === "stored") {
    const byLabel = new Map<string, { observedOn: string; value: number }[]>();
    const refusedLabels = new Set<string>();
    for (const point of answer.functionHeadcount) {
      const label =
        typeof point.providerLabel === "string"
          ? point.providerLabel.trim()
          : "";
      if (
        label === "" ||
        label.length > marketCompanyEnrichmentLabelLengthMaximum
      ) {
        droppedCount += 1;
        continue;
      }
      if (
        !byLabel.has(label) &&
        byLabel.size >= marketCompanyEnrichmentLabelMaximum
      ) {
        if (!refusedLabels.has(label)) droppedCount += 1;
        refusedLabels.add(label);
        continue;
      }
      const held = byLabel.get(label) ?? [];
      held.push({ observedOn: point.observedOn, value: point.headcount });
      byLabel.set(label, held);
    }
    for (const label of [...byLabel.keys()].sort()) {
      const bucketed = bucketMonthlyPoints(byLabel.get(label)!, today);
      droppedCount += bucketed.droppedCount;
      const { functionKey, providerLabel } =
        talentFunctionKeyForCrustdataLabel(label);
      for (const point of bucketed.points) {
        functionPoints.push(
          Object.freeze({
            functionKey,
            headcount: point.value,
            observedOn: point.observedOn,
            periodMonth: point.periodMonth,
            providerLabel,
          }),
        );
      }
    }
  }

  const openJobPoints: MarketCompanyEnrichmentOpenJobsPointRecord[] = [];
  if (answer.openJobsStatus === "stored") {
    const bucketed = bucketMonthlyPoints(
      answer.openJobs.map((point) => ({
        observedOn: point.observedOn,
        value: point.openJobs,
      })),
      today,
    );
    droppedCount += bucketed.droppedCount;
    for (const point of bucketed.points) {
      openJobPoints.push(
        Object.freeze({
          observedOn: point.observedOn,
          openJobs: point.value,
          periodMonth: point.periodMonth,
        }),
      );
    }
  }

  return Object.freeze({
    droppedCount,
    functionHeadcount: Object.freeze(functionPoints),
    functionHeadcountStatus: answer.functionHeadcountStatus,
    fundingRounds: Object.freeze(rounds),
    fundingStatus: answer.fundingStatus,
    openJobs: Object.freeze(openJobPoints),
    openJobsStatus: answer.openJobsStatus,
  });
}

// ---------------------------------------------------------------------------
// The order companies are worked in
// ---------------------------------------------------------------------------

export type MarketCompanyEnrichmentFetchFacts = Readonly<{
  status: MarketCompanyEnrichmentStatus;
  /** The first day of the UTC month the fetch was made for. */
  periodMonth: string;
  /** Null while the fetch is dispatching. */
  settledAt: Date | null;
}>;

export type MarketCompanyEnrichmentCandidate = Readonly<{
  marketCompanyId: string;
  trackingStatus: "tracked" | "dormant";
  /** On the target list of an active Role. */
  onRoleTargetList: boolean;
  fetches: readonly MarketCompanyEnrichmentFetchFacts[];
}>;

export type MarketCompanyEnrichmentWorkItem = Readonly<{
  marketCompanyId: string;
  band: MarketCompanyEnrichmentWorkBand;
  /** When the company's latest fetch that was not refused or unsent settled. */
  lastAttemptAt: Date | null;
}>;

const leavesCompanyFetchable: ReadonlySet<MarketCompanyEnrichmentStatus> =
  new Set(["refused", "not_sent"]);

function periodMonthOf(now: Date): string {
  return `${utcDay(now).slice(0, 7)}-01`;
}

/**
 * Whether the company is not worked now: dormant, a fetch that is not `refused` or `not_sent` already
 * made for this UTC month, or a `not_found` that settled less than `notFoundRetryDays` ago. A mirror of
 * the database's claim, which is the one that decides.
 */
export function isMarketCompanyEnrichmentBlocked(
  candidate: MarketCompanyEnrichmentCandidate,
  now: Date,
  policy: Readonly<{ notFoundRetryDays: number }>,
): boolean {
  if (candidate.trackingStatus !== "tracked") return true;
  const month = periodMonthOf(now);
  const retryFrom = now.valueOf() - policy.notFoundRetryDays * 86_400_000;
  return candidate.fetches.some(
    (fetch) =>
      (!leavesCompanyFetchable.has(fetch.status) &&
        fetch.periodMonth === month) ||
      (fetch.status === "not_found" &&
        fetch.settledAt !== null &&
        fetch.settledAt.valueOf() > retryFrom),
  );
}

/**
 * The companies to work, in order: a Role's target first, then a company never enriched, then the rest;
 * within a band the company whose latest attempt is oldest first (one never attempted before any), then
 * by id. Blocked companies are left out.
 */
export function orderMarketCompanyEnrichmentWork(
  candidates: readonly MarketCompanyEnrichmentCandidate[],
  now: Date,
  policy: Readonly<{ notFoundRetryDays: number }>,
): readonly MarketCompanyEnrichmentWorkItem[] {
  const bandRank = new Map(
    marketCompanyEnrichmentWorkBands.map((band, index) => [band, index]),
  );
  const items = candidates
    .filter(
      (candidate) => !isMarketCompanyEnrichmentBlocked(candidate, now, policy),
    )
    .map((candidate): MarketCompanyEnrichmentWorkItem => {
      let lastAttemptAt: Date | null = null;
      for (const fetch of candidate.fetches) {
        if (
          leavesCompanyFetchable.has(fetch.status) ||
          fetch.settledAt === null
        ) {
          continue;
        }
        if (lastAttemptAt === null || fetch.settledAt > lastAttemptAt) {
          lastAttemptAt = fetch.settledAt;
        }
      }
      const band: MarketCompanyEnrichmentWorkBand = candidate.onRoleTargetList
        ? "role_target"
        : candidate.fetches.some((fetch) => fetch.status === "completed")
          ? "oldest"
          : "never_enriched";
      return Object.freeze({
        band,
        lastAttemptAt,
        marketCompanyId: candidate.marketCompanyId,
      });
    });
  return Object.freeze(
    items.sort((left, right) => {
      const byBand = bandRank.get(left.band)! - bandRank.get(right.band)!;
      if (byBand !== 0) return byBand;
      if (left.lastAttemptAt?.valueOf() !== right.lastAttemptAt?.valueOf()) {
        if (left.lastAttemptAt === null) return -1;
        if (right.lastAttemptAt === null) return 1;
        return left.lastAttemptAt.valueOf() - right.lastAttemptAt.valueOf();
      }
      return left.marketCompanyId < right.marketCompanyId
        ? -1
        : left.marketCompanyId > right.marketCompanyId
          ? 1
          : 0;
    }),
  );
}
