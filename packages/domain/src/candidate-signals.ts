import {
  partialDateDayBounds,
  wholeMonthsBetweenDays,
  type CalendarDay,
  type PartialCalendarDate,
  type PartialDateMonthSpan,
} from "./partial-date-months.ts";
import { deriveSourcingTenureMonthSpans } from "./sourcing-scoring.ts";

/**
 * Deterministic receptivity signals: how likely a professional is to consider
 * a move, derived only from dated employment evidence, company-level facts,
 * attributed company events and filter-only retrieval flags. Every value is an
 * integer; an input that cannot settle a signal leaves it `unknown`, never
 * absent and never guessed.
 */
export const candidateSignalsSchemaVersion = 1 as const;

export const candidateSignalFlagKeys = Object.freeze([
  "between_jobs",
  "recently_left",
  "recently_started",
  "pre_cliff",
  "post_cliff_window",
  "fully_vested",
  "big_company_fully_vested",
  "title_stagnation",
  "management_drift",
  "employer_status_deleted",
  "founder_of_shutdown_company",
  "profile_updated_within_30d",
  "open_to_work_retrieved",
  "employer_acquired",
  "employer_headcount_decline_6m",
  "stale_funding",
  "employer_next_round_trigger",
  "employer_layoff_event",
] as const);

export type CandidateSignalFlagKey = (typeof candidateSignalFlagKeys)[number];

export const candidateSignalMeasureKeys = Object.freeze([
  "current_role_tenure_months",
  "company_tenure_months",
] as const);

export type CandidateSignalMeasureKey =
  (typeof candidateSignalMeasureKeys)[number];

export const candidateSignalOutcomes = Object.freeze([
  "met",
  "not_met",
  "unknown",
] as const);

export type CandidateSignalOutcome = (typeof candidateSignalOutcomes)[number];

/** Fit × receptivity groups, strongest first. */
export const candidateQuadrants = Object.freeze([
  "strong_fit_likely_to_move",
  "strong_fit_less_likely",
  "weaker_fit_likely_to_move",
  "weaker_fit_less_likely",
  "unscored",
] as const);

export type CandidateQuadrant = (typeof candidateQuadrants)[number];

export const candidateResultsSorts = Object.freeze([
  "fit",
  "receptivity",
  "quadrant",
] as const);

export type CandidateResultsSort = (typeof candidateResultsSorts)[number];

export type CandidateSignalWeights = Readonly<
  Record<CandidateSignalFlagKey, number>
>;

export type CandidateSignalThresholds = Readonly<{
  bigCompanyMinimumHeadcount: number;
  fullyVestedMinimumMonths: number;
  headcountDecline6mMaximumBp: number;
  layoffEventMaximumDays: number;
  nextRoundTriggerMaximumDays: number;
  postCliffMaximumMonths: number;
  postCliffMinimumMonths: number;
  preCliffMonthsBelow: number;
  profileUpdatedMaximumDays: number;
  recentlyLeftMaximumDays: number;
  recentlyStartedMonthsBelow: number;
  staleFundingMinimumMonths: number;
  titleStagnationMinimumMonths: number;
}>;

/** The versioned, checksummed content stored in `app.candidate_signal_policies`. */
export type CandidateSignalPolicyContent = Readonly<{
  baselineScore: number;
  quadrant: Readonly<{
    likelyToMoveMinimumScore: number;
    strongFitTiers: readonly (1 | 2 | 3)[];
  }>;
  schemaVersion: 1;
  scoreMaximum: number;
  scoreMinimum: number;
  thresholds: CandidateSignalThresholds;
  weights: CandidateSignalWeights;
}>;

export const candidateSignalPolicyV1Content: CandidateSignalPolicyContent =
  Object.freeze({
    baselineScore: 25,
    quadrant: Object.freeze({
      likelyToMoveMinimumScore: 50,
      strongFitTiers: Object.freeze([1, 2] as const),
    }),
    schemaVersion: 1,
    scoreMaximum: 100,
    scoreMinimum: 0,
    thresholds: Object.freeze({
      bigCompanyMinimumHeadcount: 1000,
      fullyVestedMinimumMonths: 46,
      headcountDecline6mMaximumBp: -1000,
      layoffEventMaximumDays: 365,
      nextRoundTriggerMaximumDays: 180,
      postCliffMaximumMonths: 18,
      postCliffMinimumMonths: 12,
      preCliffMonthsBelow: 12,
      profileUpdatedMaximumDays: 30,
      recentlyLeftMaximumDays: 90,
      recentlyStartedMonthsBelow: 6,
      staleFundingMinimumMonths: 24,
      titleStagnationMinimumMonths: 36,
    }),
    weights: Object.freeze({
      between_jobs: 35,
      big_company_fully_vested: 5,
      employer_acquired: 15,
      employer_headcount_decline_6m: 15,
      employer_layoff_event: 20,
      employer_next_round_trigger: 12,
      employer_status_deleted: 25,
      founder_of_shutdown_company: 15,
      fully_vested: 10,
      management_drift: -5,
      open_to_work_retrieved: 20,
      post_cliff_window: 10,
      pre_cliff: -10,
      profile_updated_within_30d: 5,
      recently_left: 5,
      recently_started: -25,
      stale_funding: 8,
      title_stagnation: 8,
    }),
  });

/**
 * SHA-256 of `canonicalStrategyJson(candidateSignalPolicyV1Content)`. The
 * database seeds the same content and pgTAP asserts the same checksum, so a
 * weight changed on one side only fails closed.
 */
export const candidateSignalPolicyV1 = Object.freeze({
  checksum: "1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b",
  content: candidateSignalPolicyV1Content,
  id: "candidate-signals-2026-09-11-v1",
  versionNumber: 1,
} as const);

/**
 * V1 with `profile_updated_within_30d` retired. Search `metadata.updated_at`
 * is the provider's refresh time for its cached record, not the person's
 * activity (PRO-185 canary), so the flag is still computed and shown as known
 * but no longer moves the score.
 */
export const candidateSignalPolicyV2Content: CandidateSignalPolicyContent =
  Object.freeze({
    ...candidateSignalPolicyV1Content,
    weights: Object.freeze({
      ...candidateSignalPolicyV1Content.weights,
      profile_updated_within_30d: 0,
    }),
  });

/** SHA-256 of `canonicalStrategyJson(candidateSignalPolicyV2Content)`, seeded by migration `20260912173200`. */
export const candidateSignalPolicyV2 = Object.freeze({
  checksum: "72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502",
  content: candidateSignalPolicyV2Content,
  id: "candidate-signals-2026-09-12-v2",
  versionNumber: 2,
} as const);

export type ReviewedCandidateSignalPolicy =
  typeof candidateSignalPolicyV1 | typeof candidateSignalPolicyV2;

/** Every reviewed policy, oldest first; an evaluation keeps the policy it pinned. */
export const reviewedCandidateSignalPolicies: readonly ReviewedCandidateSignalPolicy[] =
  Object.freeze([candidateSignalPolicyV1, candidateSignalPolicyV2]);

/** The reviewed policy with this exact id, or null for an unfamiliar one. */
export function reviewedCandidateSignalPolicy(
  id: string,
): ReviewedCandidateSignalPolicy | null {
  return (
    reviewedCandidateSignalPolicies.find((policy) => policy.id === id) ?? null
  );
}

export type CandidateSignalFlags = Readonly<
  Record<CandidateSignalFlagKey, CandidateSignalOutcome>
>;

export type CandidateSignalMeasures = Readonly<
  Record<CandidateSignalMeasureKey, PartialDateMonthSpan | null>
>;

export type CandidateSignals = Readonly<{
  flags: CandidateSignalFlags;
  measures: CandidateSignalMeasures;
  schemaVersion: typeof candidateSignalsSchemaVersion;
  /** Known flags over all flags, in basis points rounded half up. */
  signalCoverageBp: number;
}>;

type EvidenceLike = unknown;

export type CandidateSignalEmployment = Readonly<{
  companyHeadcount?: EvidenceLike;
  companyName?: EvidenceLike;
  companyProviderId?: EvidenceLike;
  companyStatus?: EvidenceLike;
  endDate?: EvidenceLike;
  ordinal: number;
  scope: "current" | "past";
  startDate?: EvidenceLike;
  title?: EvidenceLike;
}>;

export type CandidateSignalSnapshot = Readonly<{
  collectionEvidence?: Readonly<{
    currentEmployment?: Readonly<{ truncated?: unknown }>;
    pastEmployment?: Readonly<{ truncated?: unknown }>;
  }>;
  currentEmployment: readonly (CandidateSignalEmployment &
    Readonly<{ scope: "current" }>)[];
  pastEmployment: readonly (CandidateSignalEmployment &
    Readonly<{ scope: "past" }>)[];
  profileUpdatedAt?: EvidenceLike;
  schemaVersion: 1 | 2;
}>;

/** Company-level facts for one provider company; null values were not observed. */
export type CandidateEmployerFact = Readonly<{
  acquisitionStatus: string | null;
  headcountGrowth6mBp: number | null;
  headcountTotal: number | null;
  lastFundraiseOn: string | null;
  providerCompanyId: number;
}>;

export type CandidateCompanyEvent = Readonly<{
  eventDate: string;
  kind: "acquisition" | "hiring_freeze" | "layoff" | "rto" | "shutdown";
  normalizedCompanyName: string;
  providerCompanyId: number | null;
}>;

/** Filter-only provider flags; null when no probe settled for this person. */
export type CandidateRetrievalFlags = Readonly<{
  openToWork: boolean | null;
  recentlyChangedJobs: boolean | null;
}>;

export type CandidateRoleTarget = Readonly<{
  track: "individual_contributor" | "people_manager" | "unknown";
}>;

export type ComputeCandidateSignalsInput = Readonly<{
  asOfDateUtc: string;
  /** Null when company events were not available to this computation. */
  companyEvents: readonly CandidateCompanyEvent[] | null;
  /** Null when employer facts were not requested for this computation. */
  employerFacts: readonly CandidateEmployerFact[] | null;
  retrievalFlags: CandidateRetrievalFlags;
  roleTarget: CandidateRoleTarget;
  snapshot: CandidateSignalSnapshot;
}>;

export type ComputeCandidateSignalsResult =
  | Readonly<{ ok: true; value: CandidateSignals }>
  | Readonly<{
      error: Readonly<{
        code: "candidate_signals_input_invalid";
        kind: "validation";
      }>;
      ok: false;
    }>;

const managementTitleKeywords = Object.freeze([
  "ceo",
  "cfo",
  "chief",
  "coo",
  "cpo",
  "cto",
  "director",
  "directors",
  "head of",
  "manager",
  "managers",
  "vice president",
  "vp",
]);
const founderTitleKeywords = Object.freeze([
  "co founder",
  "cofounder",
  "founder",
  "founders",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function present(value: unknown): unknown {
  return isRecord(value) && value.availability === "present"
    ? value.value
    : undefined;
}

function presentText(value: unknown): string | null {
  const text = present(value);
  return typeof text === "string" && text.length > 0 ? text : null;
}

function presentInteger(value: unknown): number | null {
  const number = present(value);
  return Number.isSafeInteger(number) ? (number as number) : null;
}

function presentPartialDate(value: unknown): PartialCalendarDate | null {
  const date = present(value);
  if (!isRecord(date)) return null;
  const { precision, value: text } = date;
  if (
    (precision !== "year" && precision !== "month" && precision !== "day") ||
    typeof text !== "string"
  )
    return null;
  const candidate = Object.freeze({ precision, value: text });
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

function isoDay(value: string | null): CalendarDay | null {
  if (value === null) return null;
  const bounds = partialDateDayBounds({ precision: "day", value });
  return bounds === null ? null : bounds.earliest;
}

/** Days since 0000-03-01 in the proleptic Gregorian calendar; integers only. */
export function candidateSignalDayNumber(day: CalendarDay): number {
  const year = day.month <= 2 ? day.year - 1 : day.year;
  const era = Math.floor(year / 400);
  const yearOfEra = year - era * 400;
  const shiftedMonth = (day.month + 9) % 12;
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day.day - 1;
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear;
  return era * 146_097 + dayOfEra;
}

/** Match the database's company-event name normalization. */
export function normalizeCandidateSignalCompanyName(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

function normalizedTokens(value: string): string {
  return ` ${value
    .replace(/[A-Z]/gu, (letter) => letter.toLowerCase())
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()} `;
}

function titleHasKeyword(title: string, keywords: readonly string[]): boolean {
  const tokens = normalizedTokens(title);
  return keywords.some((keyword) => tokens.includes(` ${keyword} `));
}

export function isCandidateManagementTitle(title: string): boolean {
  return titleHasKeyword(title, managementTitleKeywords);
}

export function isCandidateFounderTitle(title: string): boolean {
  return titleHasKeyword(title, founderTitleKeywords);
}

/**
 * The track a Role recruits for, from its title: management and executive
 * titles recruit people managers; every other title recruits individual
 * contributors. A blank title is unknown.
 */
export function candidateRoleTargetForTitle(
  title: string | null,
): CandidateRoleTarget {
  if (title === null || title.trim().length === 0)
    return Object.freeze({ track: "unknown" as const });
  return Object.freeze({
    track: isCandidateManagementTitle(title)
      ? ("people_manager" as const)
      : ("individual_contributor" as const),
  });
}

function byOrdinal<T extends Readonly<{ ordinal: number }>>(
  records: readonly T[],
): readonly T[] {
  return [...records].sort((left, right) => left.ordinal - right.ordinal);
}

function compareDays(left: CalendarDay, right: CalendarDay): number {
  return (
    left.year - right.year || left.month - right.month || left.day - right.day
  );
}

function collectionComplete(
  snapshot: CandidateSignalSnapshot,
  collection: "currentEmployment" | "pastEmployment",
): boolean {
  return snapshot.collectionEvidence?.[collection]?.truncated === false;
}

function validSnapshot(snapshot: CandidateSignalSnapshot): boolean {
  if (
    !isRecord(snapshot) ||
    (snapshot.schemaVersion !== 1 && snapshot.schemaVersion !== 2) ||
    !Array.isArray(snapshot.currentEmployment) ||
    !Array.isArray(snapshot.pastEmployment)
  )
    return false;
  const validRecords = (
    records: readonly CandidateSignalEmployment[],
    scope: "current" | "past",
  ) => {
    const ordinals = new Set<number>();
    return records.every(
      (record) =>
        isRecord(record) &&
        record.scope === scope &&
        Number.isSafeInteger(record.ordinal) &&
        record.ordinal >= 0 &&
        !ordinals.has(record.ordinal) &&
        (ordinals.add(record.ordinal), true),
    );
  };
  return (
    validRecords(snapshot.currentEmployment, "current") &&
    validRecords(snapshot.pastEmployment, "past")
  );
}

type Employer = Readonly<{
  employment: CandidateSignalEmployment;
  scope: "current" | "past";
}>;

/**
 * The employer the signals describe: the lowest-ordinal current employment, or
 * for a Person between jobs the past employment that ended most recently.
 */
function employerOf(snapshot: CandidateSignalSnapshot): Employer | null {
  const current = byOrdinal(snapshot.currentEmployment);
  if (current[0] !== undefined)
    return Object.freeze({ employment: current[0], scope: "current" });
  const past = byOrdinal(snapshot.pastEmployment);
  let latest: Readonly<{
    day: CalendarDay;
    employment: CandidateSignalEmployment;
  }> | null = null;
  for (const employment of past) {
    const end = presentPartialDate(employment.endDate);
    const bounds = end === null ? null : partialDateDayBounds(end);
    if (bounds === null) continue;
    if (latest === null || compareDays(bounds.latest, latest.day) > 0)
      latest = { day: bounds.latest, employment };
  }
  const chosen = latest?.employment ?? past[0];
  return chosen === undefined
    ? null
    : Object.freeze({ employment: chosen, scope: "past" });
}

function atLeast(
  span: PartialDateMonthSpan | null,
  minimum: number,
): CandidateSignalOutcome {
  if (span === null) return "unknown";
  if (span.minimumMonths >= minimum) return "met";
  return span.maximumMonths < minimum ? "not_met" : "unknown";
}

function below(
  span: PartialDateMonthSpan | null,
  bound: number,
): CandidateSignalOutcome {
  if (span === null) return "unknown";
  if (span.maximumMonths < bound) return "met";
  return span.minimumMonths >= bound ? "not_met" : "unknown";
}

function within(
  span: PartialDateMonthSpan | null,
  minimum: number,
  maximum: number,
): CandidateSignalOutcome {
  if (span === null) return "unknown";
  if (span.minimumMonths >= minimum && span.maximumMonths <= maximum)
    return "met";
  return span.maximumMonths < minimum || span.minimumMonths > maximum
    ? "not_met"
    : "unknown";
}

function any(
  outcomes: readonly CandidateSignalOutcome[],
): CandidateSignalOutcome {
  if (outcomes.includes("met")) return "met";
  return outcomes.includes("unknown") ? "unknown" : "not_met";
}

function fromBoolean(value: boolean | null): CandidateSignalOutcome {
  return value === null ? "unknown" : value ? "met" : "not_met";
}

function recentlyLeftOutcome(
  snapshot: CandidateSignalSnapshot,
  asOfDay: number,
  maximumDays: number,
): CandidateSignalOutcome {
  const past = snapshot.pastEmployment;
  if (past.length === 0)
    return collectionComplete(snapshot, "pastEmployment")
      ? "not_met"
      : "unknown";
  const outcomes = past.map((employment): CandidateSignalOutcome => {
    const end = presentPartialDate(employment.endDate);
    const bounds = end === null ? null : partialDateDayBounds(end);
    if (bounds === null) return "unknown";
    const fewestDays = asOfDay - candidateSignalDayNumber(bounds.latest);
    const mostDays = asOfDay - candidateSignalDayNumber(bounds.earliest);
    if (fewestDays > maximumDays) return "not_met";
    return fewestDays >= 0 && mostDays <= maximumDays ? "met" : "unknown";
  });
  const combined = any(outcomes);
  return combined === "not_met" &&
    !collectionComplete(snapshot, "pastEmployment")
    ? "unknown"
    : combined;
}

function managementDriftOutcome(
  snapshot: CandidateSignalSnapshot,
  roleTarget: CandidateRoleTarget,
  currentAbsent: boolean,
): CandidateSignalOutcome {
  if (roleTarget.track === "unknown") return "unknown";
  if (roleTarget.track === "people_manager") return "not_met";
  if (currentAbsent) return "not_met";
  const current = byOrdinal(snapshot.currentEmployment)[0];
  const currentTitle =
    current === undefined ? null : presentText(current.title);
  if (currentTitle === null) return "unknown";
  if (!isCandidateManagementTitle(currentTitle)) return "not_met";
  const pastTitles = snapshot.pastEmployment.map((employment) =>
    presentText(employment.title),
  );
  if (
    pastTitles.some(
      (title) => title !== null && !isCandidateManagementTitle(title),
    )
  )
    return "met";
  return pastTitles.includes(null) ||
    !collectionComplete(snapshot, "pastEmployment")
    ? "unknown"
    : "not_met";
}

function founderOfShutdownOutcome(
  snapshot: CandidateSignalSnapshot,
): CandidateSignalOutcome {
  const employments = [
    ...snapshot.currentEmployment,
    ...snapshot.pastEmployment,
  ];
  const outcomes = employments.map((employment): CandidateSignalOutcome => {
    const title = presentText(employment.title);
    if (title === null) return "unknown";
    if (!isCandidateFounderTitle(title)) return "not_met";
    const status = presentText(employment.companyStatus);
    if (status === null) return "unknown";
    return status.toLowerCase() === "deleted" ? "met" : "not_met";
  });
  const combined = any(outcomes);
  return combined === "not_met" &&
    (!collectionComplete(snapshot, "currentEmployment") ||
      !collectionComplete(snapshot, "pastEmployment"))
    ? "unknown"
    : combined;
}

function daysSinceOutcome(
  value: unknown,
  asOfDay: number,
  maximumDays: number,
): CandidateSignalOutcome {
  const date = presentPartialDate(value);
  const bounds = date === null ? null : partialDateDayBounds(date);
  if (bounds === null) return "unknown";
  if (asOfDay - candidateSignalDayNumber(bounds.earliest) <= maximumDays)
    return "met";
  return asOfDay - candidateSignalDayNumber(bounds.latest) > maximumDays
    ? "not_met"
    : "unknown";
}

/**
 * Compute every receptivity signal for one professional snapshot at the Run's
 * frozen as-of date. No clock, float or model is involved.
 */
export function computeCandidateSignals(
  input: ComputeCandidateSignalsInput,
  policy: CandidateSignalPolicyContent = candidateSignalPolicyV1Content,
): ComputeCandidateSignalsResult {
  const asOf = partialDateDayBounds({
    precision: "day",
    value: input.asOfDateUtc,
  });
  if (asOf === null || !validSnapshot(input.snapshot))
    return Object.freeze({
      error: Object.freeze({
        code: "candidate_signals_input_invalid" as const,
        kind: "validation" as const,
      }),
      ok: false as const,
    });
  const snapshot = input.snapshot;
  const thresholds = policy.thresholds;
  const asOfDay = candidateSignalDayNumber(asOf.earliest);
  const tenure = deriveSourcingTenureMonthSpans(
    snapshot as Parameters<typeof deriveSourcingTenureMonthSpans>[0],
    input.asOfDateUtc,
  ) ?? { company: null, currentRole: null };

  const currentAbsent =
    snapshot.currentEmployment.length === 0 &&
    collectionComplete(snapshot, "currentEmployment");
  // Tenure at a current employer cannot describe a Person with no current
  // employment, so tenure signals are settled as not met rather than unknown.
  const currentTenureOutcome = (
    outcome: CandidateSignalOutcome,
  ): CandidateSignalOutcome => (currentAbsent ? "not_met" : outcome);

  const employer = employerOf(snapshot);
  const employerCompanyId =
    employer === null
      ? null
      : presentInteger(employer.employment.companyProviderId);
  const employerCompanyName =
    employer === null ? null : presentText(employer.employment.companyName);
  const facts =
    input.employerFacts === null || employerCompanyId === null
      ? null
      : (input.employerFacts.find(
          (fact) => fact.providerCompanyId === employerCompanyId,
        ) ?? null);

  const fullyVested = currentTenureOutcome(
    atLeast(tenure.company, thresholds.fullyVestedMinimumMonths),
  );
  const headcount =
    employer === null
      ? null
      : (presentInteger(employer.employment.companyHeadcount) ??
        facts?.headcountTotal ??
        null);
  const bigCompanyFullyVested: CandidateSignalOutcome =
    fullyVested === "not_met" ||
    (headcount !== null && headcount < thresholds.bigCompanyMinimumHeadcount)
      ? "not_met"
      : fullyVested === "met" && headcount !== null
        ? "met"
        : "unknown";

  const betweenJobs: CandidateSignalOutcome =
    snapshot.currentEmployment.length > 0
      ? "not_met"
      : !currentAbsent || snapshot.pastEmployment.length === 0
        ? "unknown"
        : "met";

  const dateRecentlyLeft = recentlyLeftOutcome(
    snapshot,
    asOfDay,
    thresholds.recentlyLeftMaximumDays,
  );
  const recentlyLeft =
    dateRecentlyLeft === "unknown"
      ? fromBoolean(input.retrievalFlags.recentlyChangedJobs)
      : dateRecentlyLeft;

  const employerStatus =
    employer === null ? null : presentText(employer.employment.companyStatus);
  const employerStatusDeleted: CandidateSignalOutcome =
    employerStatus === null
      ? "unknown"
      : employerStatus.toLowerCase() === "deleted"
        ? "met"
        : "not_met";

  const factOutcome = (
    decide: (fact: CandidateEmployerFact) => CandidateSignalOutcome,
  ): CandidateSignalOutcome => (facts === null ? "unknown" : decide(facts));

  const acquired = factOutcome((fact) =>
    fact.acquisitionStatus === null
      ? "unknown"
      : fact.acquisitionStatus === "acquired" ||
          fact.acquisitionStatus.startsWith("acquired_")
        ? "met"
        : "not_met",
  );
  const headcountDecline = factOutcome((fact) =>
    fact.headcountGrowth6mBp === null
      ? "unknown"
      : fact.headcountGrowth6mBp <= thresholds.headcountDecline6mMaximumBp
        ? "met"
        : "not_met",
  );
  const fundraiseDay = facts === null ? null : isoDay(facts.lastFundraiseOn);
  const staleFunding = factOutcome(() =>
    fundraiseDay === null
      ? "unknown"
      : wholeMonthsBetweenDays(fundraiseDay, asOf.earliest) >=
          thresholds.staleFundingMinimumMonths
        ? "met"
        : "not_met",
  );
  const nextRoundTrigger = factOutcome((): CandidateSignalOutcome => {
    if (fundraiseDay === null) return "unknown";
    const daysSinceRound = asOfDay - candidateSignalDayNumber(fundraiseDay);
    if (
      daysSinceRound < 0 ||
      daysSinceRound > thresholds.nextRoundTriggerMaximumDays
    )
      return "not_met";
    if (employer?.scope !== "current")
      return currentAbsent ? "not_met" : "unknown";
    const company = tenure.company;
    if (company === null) return "unknown";
    const monthsSinceRound = wholeMonthsBetweenDays(
      fundraiseDay,
      asOf.earliest,
    );
    // Whole months at the company strictly beyond the months since the round
    // place the start before the round: that earlier hiring class is the
    // cohort a new round historically releases.
    if (company.minimumMonths >= monthsSinceRound + 1) return "met";
    return company.maximumMonths < monthsSinceRound ? "not_met" : "unknown";
  });

  let layoffEvent: CandidateSignalOutcome = "unknown";
  if (
    input.companyEvents !== null &&
    (employerCompanyId !== null || employerCompanyName !== null)
  ) {
    const normalizedName =
      employerCompanyName === null
        ? null
        : normalizeCandidateSignalCompanyName(employerCompanyName);
    layoffEvent = input.companyEvents.some((event) => {
      if (event.kind !== "layoff") return false;
      const matches =
        (employerCompanyId !== null &&
          event.providerCompanyId === employerCompanyId) ||
        (normalizedName !== null &&
          event.normalizedCompanyName === normalizedName);
      const day = isoDay(event.eventDate);
      if (!matches || day === null) return false;
      const days = asOfDay - candidateSignalDayNumber(day);
      return days >= 0 && days <= thresholds.layoffEventMaximumDays;
    })
      ? "met"
      : "not_met";
  }

  const flags: CandidateSignalFlags = Object.freeze({
    between_jobs: betweenJobs,
    big_company_fully_vested: bigCompanyFullyVested,
    employer_acquired: acquired,
    employer_headcount_decline_6m: headcountDecline,
    employer_layoff_event: layoffEvent,
    employer_next_round_trigger: nextRoundTrigger,
    employer_status_deleted: employerStatusDeleted,
    founder_of_shutdown_company: founderOfShutdownOutcome(snapshot),
    fully_vested: fullyVested,
    management_drift: managementDriftOutcome(
      snapshot,
      input.roleTarget,
      currentAbsent,
    ),
    open_to_work_retrieved: fromBoolean(input.retrievalFlags.openToWork),
    post_cliff_window: currentTenureOutcome(
      within(
        tenure.company,
        thresholds.postCliffMinimumMonths,
        thresholds.postCliffMaximumMonths,
      ),
    ),
    pre_cliff: currentTenureOutcome(
      below(tenure.company, thresholds.preCliffMonthsBelow),
    ),
    profile_updated_within_30d: daysSinceOutcome(
      snapshot.profileUpdatedAt,
      asOfDay,
      thresholds.profileUpdatedMaximumDays,
    ),
    recently_left: recentlyLeft,
    recently_started: currentTenureOutcome(
      below(tenure.company, thresholds.recentlyStartedMonthsBelow),
    ),
    stale_funding: staleFunding,
    title_stagnation: currentTenureOutcome(
      atLeast(tenure.currentRole, thresholds.titleStagnationMinimumMonths),
    ),
  });
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      flags,
      measures: Object.freeze({
        company_tenure_months: tenure.company,
        current_role_tenure_months: tenure.currentRole,
      }),
      schemaVersion: candidateSignalsSchemaVersion,
      signalCoverageBp: candidateSignalCoverageBp(flags),
    }),
  });
}

/** Known flags over every flag in basis points, rounded half up. */
export function candidateSignalCoverageBp(flags: CandidateSignalFlags): number {
  const total = candidateSignalFlagKeys.length;
  const known = candidateSignalFlagKeys.filter(
    (key) => flags[key] !== "unknown",
  ).length;
  return Math.floor((known * 20_000 + total) / (total * 2));
}

/** Baseline plus the weight of every met flag, clamped to the policy range. */
export function scoreCandidateReceptivity(
  signals: Readonly<{ flags: CandidateSignalFlags }>,
  policy: CandidateSignalPolicyContent,
): number {
  let score = policy.baselineScore;
  for (const key of candidateSignalFlagKeys)
    if (signals.flags[key] === "met") score += policy.weights[key];
  return Math.min(policy.scoreMaximum, Math.max(policy.scoreMinimum, score));
}

/** Strong fit is a qualified tier; likely to move is a score at the policy floor. */
export function candidateQuadrant(
  input: Readonly<{ receptivityScore: number | null; tier: 1 | 2 | 3 | null }>,
  policy: CandidateSignalPolicyContent,
): CandidateQuadrant {
  if (input.tier === null || input.receptivityScore === null) return "unscored";
  const strong = policy.quadrant.strongFitTiers.includes(input.tier);
  const likely =
    input.receptivityScore >= policy.quadrant.likelyToMoveMinimumScore;
  if (strong)
    return likely ? "strong_fit_likely_to_move" : "strong_fit_less_likely";
  return likely ? "weaker_fit_likely_to_move" : "weaker_fit_less_likely";
}
