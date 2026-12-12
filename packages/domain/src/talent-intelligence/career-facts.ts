/**
 * Career facts: a person's stored work history read as dated stints and one summary, with no new
 * data call. The rules here are pure and the same for both providers.
 *
 * The input types hold a job's employer, title and dates and nothing else. A name, a school and its
 * years, a location, profile text, a link and contact details have no field in them, so no caller can
 * hand one to the builder. The reader takes the object the claim door projects from SQL; the door
 * never reads those keys either.
 *
 * Every tuple below is also a literal list in the migration that adds the career facts tables and
 * doors, and `scripts/database/talent-intelligence-career-facts-catalogue.test.ts` fails when they
 * differ. Nothing is estimated: a missing date stays missing, and a past job without an end date is
 * not treated as ongoing.
 */

import {
  readTitleSeniorityRange,
  type TitleSeniorityRange,
} from "../autonomous-sourcing/seniority.ts";
import {
  partialDateDayBounds,
  partialDateMonthSpan,
  type PartialCalendarDate,
} from "../partial-date-months.ts";
import { roleBrainSeniorityLevels } from "../role-brain-seniority-band.ts";
import {
  isPromotionTransition,
  titleSeniorityRank,
} from "../title-seniority-ladder.ts";
import { normalizeMarketCompanyDomain } from "./company-identity.ts";
import {
  classifyTalentRoleFunction,
  normalizeTalentRoleTitle,
  type TalentFunctionKey,
} from "./role-function.ts";

/** The version of the rules below. A rule change raises it, and the next run rebuilds everyone. */
export const personCareerFactsRuleVersion = 1;

export const careerFactsProviders = ["crust", "exa"] as const;
export type CareerFactsProvider = (typeof careerFactsProviders)[number];

/** `current` is an entry of the profile's current employment, `past` of its past employment. */
export const careerStintSources = ["current", "past"] as const;
export type CareerStintSource = (typeof careerStintSources)[number];

export const careerDatePrecisions = ["month", "year"] as const;
export type CareerDatePrecision = (typeof careerDatePrecisions)[number];

export const careerStintLinkStatuses = [
  "linked",
  "unlinked",
  "conflict",
] as const;
export type CareerStintLinkStatus = (typeof careerStintLinkStatuses)[number];

export const careerStintLinkKinds = ["crust_id", "exa_id", "domain"] as const;
export type CareerStintLinkKind = (typeof careerStintLinkKinds)[number];

export const careerSeniorityValues = [
  ...roleBrainSeniorityLevels,
  "unknown",
] as const;
export type CareerSeniority = (typeof careerSeniorityValues)[number];

export const careerFactsBuildStatuses = ["built", "unreadable"] as const;
export type CareerFactsBuildStatus = (typeof careerFactsBuildStatuses)[number];

/** What the claim asks the worker to do with a person. */
export const careerFactsClaimActions = ["build", "delete"] as const;
export type CareerFactsClaimAction = (typeof careerFactsClaimActions)[number];

/** Why a person is due. A claim names the people who are, in id order. */
export const careerFactsClaimReasons = [
  "missing",
  "snapshot_changed",
  "rule_changed",
  "month_changed",
  "merged",
  "snapshot_unusable",
] as const;
export type CareerFactsClaimReason = (typeof careerFactsClaimReasons)[number];

/** `none_due`: people were looked at and none is due. `done`: nobody is left after the cursor. */
export const careerFactsClaimOutcomes = [
  "claimed",
  "none_due",
  "done",
  "invalid_request",
] as const;
export type CareerFactsClaimOutcome = (typeof careerFactsClaimOutcomes)[number];

export const careerFactsWriteOutcomes = [
  "written",
  "unchanged",
  "stale_snapshot",
  "merged",
  "snapshot_redacted",
  "older_rule",
  "not_found",
  "invalid_request",
] as const;
export type CareerFactsWriteOutcome = (typeof careerFactsWriteOutcomes)[number];

export const careerFactsDeleteOutcomes = [
  "deleted",
  "kept",
  "not_found",
] as const;
export type CareerFactsDeleteOutcome =
  (typeof careerFactsDeleteOutcomes)[number];

/**
 * `unchanged`: none of the stints looked at was updated (a stint another transaction held is counted as
 * skipped, not as unchanged). `empty`: no stint is left after the cursor.
 */
export const careerFactsRelinkOutcomes = [
  "relinked",
  "unchanged",
  "empty",
  "invalid_request",
] as const;
export type CareerFactsRelinkOutcome =
  (typeof careerFactsRelinkOutcomes)[number];

/**
 * A claim names at most the first number of people and looks at most at the second after its cursor, and a
 * relink takes a window of at most the third number of stints by key, so the rows one call reads do not grow
 * with the table. A cron walks the table in such windows over several runs, from a cursor the database keeps.
 */
/**
 * The two walks whose cursors the database keeps: the people the derive cron claims from, and the stints the
 * sweep relinks. A walk's cursor moves forward only, and returns to the start when a window finds no row.
 */
export const careerFactsWalks = [
  "career_facts_derive",
  "stint_relink",
] as const;
export type CareerFactsWalk = (typeof careerFactsWalks)[number];

/** `read`: the cursor, which is null at the start of a walk. */
export const careerFactsWalkReadOutcomes = ["read", "invalid_request"] as const;

/**
 * `advanced`: the cursor moved forward. `finished`: the walk ended and the cursor is back at the start.
 * `stale`: the stored cursor was not the one the step started from, so nothing changed.
 */
export const careerFactsWalkAdvanceOutcomes = [
  "advanced",
  "finished",
  "stale",
  "invalid_request",
] as const;
export type CareerFactsWalkAdvanceOutcome =
  (typeof careerFactsWalkAdvanceOutcomes)[number];

export const careerFactsClaimLimitMaximum = 200;
export const careerFactsClaimScanLimitMaximum = 10_000;
export const careerFactsRelinkLimitMaximum = 10_000;
export const careerFactsUnlinkedGroupLimitMaximum = 200;
export const careerFactsUnlinkedMinimumPeopleMaximum = 1000;
/** Profiles keep at most 20 jobs per array, so a history holds at most 40. */
export const careerFactsJobsPerSourceMaximum = 20;
export const careerFactsStintMaximum = 40;
/** A month figure above this reads as a data error, as in `candidate-career.ts`. */
export const careerFactsMonthsMaximum = 1200;
export const careerFactsTextMaximum = 300;
/** An Exa company id is stored up to this long; a longer one reads as missing. */
export const careerFactsExaCompanyIdMaximum = 200;
/** The latest year the stored month columns hold. */
export const careerFactsYearMaximum = 2100;

export type CareerHistoryJob = Readonly<{
  employerDomain: string | null;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  providerCompanyId: string | null;
  source: CareerStintSource;
  sourceIndex: number;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

export type CareerHistoryInput = Readonly<{
  jobs: readonly CareerHistoryJob[];
  provider: CareerFactsProvider;
  schemaVersion: 3 | 4 | 5;
  truncated: boolean | null;
}>;

const historyKeys = [
  "currentEmployment",
  "evidence",
  "pastEmployment",
  "provider",
  "schemaVersion",
] as const;
const entryKeys = [
  "employerDomain",
  "employerName",
  "endDate",
  "providerCompanyId",
  "startDate",
  "title",
] as const;
const evidenceKeys = [
  "currentOmittedByLimitCount",
  "currentReceivedCount",
  "employmentTruncated",
  "pastOmittedByLimitCount",
  "pastReceivedCount",
] as const;

/** The key lists the claim door's projection must produce, compared by the catalogue test. */
export const careerHistoryClaimKeys = Object.freeze({
  entry: entryKeys,
  evidence: evidenceKeys,
  history: historyKeys,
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

const crustCompanyIdPattern = /^[1-9][0-9]{0,18}$/u;

function readText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed !== "" && trimmed.length <= careerFactsTextMaximum
    ? trimmed
    : null;
}

function readCount(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function readDate(value: unknown): PartialCalendarDate | null {
  if (!isRecord(value)) return null;
  const { precision, value: text } = value;
  if (
    (precision !== "day" && precision !== "month" && precision !== "year") ||
    typeof text !== "string"
  ) {
    return null;
  }
  const date: PartialCalendarDate = { precision, value: text };
  const bounds = partialDateDayBounds(date);
  return bounds === null || bounds.latest.year > careerFactsYearMaximum
    ? null
    : date;
}

function readEntries(
  value: unknown,
  source: CareerStintSource,
  provider: CareerFactsProvider,
): readonly CareerHistoryJob[] | null {
  if (!Array.isArray(value) || value.length > careerFactsJobsPerSourceMaximum) {
    return null;
  }
  const jobs: CareerHistoryJob[] = [];
  for (const [sourceIndex, raw] of value.entries()) {
    if (!isRecord(raw) || !hasExactKeys(raw, entryKeys)) return null;
    const employerName = readText(raw.employerName);
    const title = readText(raw.title);
    const rawCompanyId = raw.providerCompanyId;
    if (employerName === undefined || title === undefined) return null;
    if (rawCompanyId !== null && typeof rawCompanyId !== "string") return null;
    if (raw.employerDomain !== null && typeof raw.employerDomain !== "string") {
      return null;
    }
    const companyIdText = readText(rawCompanyId);
    const providerCompanyId =
      companyIdText === null || companyIdText === undefined
        ? null
        : provider === "crust"
          ? crustCompanyIdPattern.test(companyIdText)
            ? companyIdText
            : null
          : companyIdText.length <= careerFactsExaCompanyIdMaximum
            ? companyIdText
            : null;
    const normalizedDomain =
      provider === "crust" && typeof raw.employerDomain === "string"
        ? normalizeMarketCompanyDomain(raw.employerDomain)
        : null;
    jobs.push(
      Object.freeze({
        employerDomain:
          normalizedDomain !== null && normalizedDomain === raw.employerDomain
            ? normalizedDomain
            : null,
        employerName,
        endDate: readDate(raw.endDate),
        providerCompanyId,
        source,
        sourceIndex,
        startDate: readDate(raw.startDate),
        title,
      }),
    );
  }
  return jobs;
}

function readTruncation(
  schemaVersion: 3 | 4 | 5,
  evidence: unknown,
): boolean | null | undefined {
  if (schemaVersion === 5) return evidence === null ? false : undefined;
  if (!isRecord(evidence) || !hasExactKeys(evidence, evidenceKeys)) {
    return undefined;
  }
  const flag = evidence.employmentTruncated;
  const counts = [
    readCount(evidence.currentOmittedByLimitCount),
    readCount(evidence.pastOmittedByLimitCount),
    readCount(evidence.currentReceivedCount),
    readCount(evidence.pastReceivedCount),
  ];
  if (counts.some((count) => count === undefined)) return undefined;
  if (flag !== null && typeof flag !== "boolean") return undefined;
  if (schemaVersion === 4) return flag;
  const [currentOmitted, pastOmitted, currentReceived, pastReceived] =
    counts as (number | null)[];
  if ((currentOmitted ?? 0) > 0 || (pastOmitted ?? 0) > 0) return true;
  return currentReceived !== null && pastReceived !== null ? false : null;
}

/**
 * Reads the history object the claim door projects. Anything that does not have exactly the keys the
 * projection writes, or whose provider and schema version disagree, is unreadable (null): the person
 * is then stored as unreadable, never guessed at. A date that is not a real date, a domain that is
 * not canonical and an identifier of the wrong shape are dropped to null, and the job is kept.
 */
export function readCareerHistory(value: unknown): CareerHistoryInput | null {
  if (!isRecord(value) || !hasExactKeys(value, historyKeys)) return null;
  const { provider, schemaVersion } = value;
  const providerOk =
    (provider === "crust" && (schemaVersion === 3 || schemaVersion === 4)) ||
    (provider === "exa" && schemaVersion === 5);
  if (!providerOk) return null;
  const typedProvider = provider as CareerFactsProvider;
  const typedVersion = schemaVersion as 3 | 4 | 5;
  const truncated = readTruncation(typedVersion, value.evidence);
  if (truncated === undefined) return null;
  const current = readEntries(
    value.currentEmployment,
    "current",
    typedProvider,
  );
  const past = readEntries(value.pastEmployment, "past", typedProvider);
  if (current === null || past === null) return null;
  return Object.freeze({
    jobs: Object.freeze([...current, ...past]),
    provider: typedProvider,
    schemaVersion: typedVersion,
    truncated,
  });
}

/** The first day of the UTC month `now` falls in, the day every month figure is counted to. */
export function careerFactsFiguresAsOf(now: Date): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${String(now.getUTCFullYear()).padStart(4, "0")}-${month}-01`;
}

export type CareerStintDraft = Readonly<{
  employerName: string | null;
  employerDomain: string | null;
  endMonth: string | null;
  endPrecision: CareerDatePrecision | null;
  functionKey: TalentFunctionKey;
  isCurrent: boolean;
  ordinal: number;
  providerCompanyId: string | null;
  seniorityMax: CareerSeniority;
  seniorityMin: CareerSeniority;
  source: CareerStintSource;
  sourceIndex: number;
  spanEndMonth: string | null;
  spanEndPrecision: CareerDatePrecision | null;
  spanIsCurrent: boolean;
  spanOrdinal: number;
  spanStartMonth: string | null;
  spanStartPrecision: CareerDatePrecision | null;
  startMonth: string | null;
  startPrecision: CareerDatePrecision | null;
  title: string | null;
  titleOrdinal: number;
}>;

/**
 * What the write door takes, key for key. The two `...Heuristic` figures count title-pattern
 * promotions (`isPromotionTransition` over `titleSeniorityRank`): a heuristic on the title's words,
 * not a fact the provider states.
 */
export type PersonCareerFactsDraft = Readonly<{
  buildStatus: CareerFactsBuildStatus;
  currentStintOrdinal: number | null;
  employerCount: number;
  historyTruncated: boolean | null;
  monthsAtCurrentEmployer: number | null;
  monthsInCurrentTitle: number | null;
  monthsSinceLastTitleChange: number | null;
  promotedIntoCurrentTitleHeuristic: boolean | null;
  promotionsAtCurrentEmployerHeuristic: number | null;
  stints: readonly CareerStintDraft[];
  titleChangesAtCurrentEmployer: number | null;
}>;

/** What is stored for a person whose snapshot cannot be read: no stints and no figure. */
export function unreadablePersonCareerFacts(): PersonCareerFactsDraft {
  return Object.freeze({
    buildStatus: "unreadable",
    currentStintOrdinal: null,
    employerCount: 0,
    historyTruncated: null,
    monthsAtCurrentEmployer: null,
    monthsInCurrentTitle: null,
    monthsSinceLastTitleChange: null,
    promotedIntoCurrentTitleHeuristic: null,
    promotionsAtCurrentEmployerHeuristic: null,
    stints: Object.freeze([]),
    titleChangesAtCurrentEmployer: null,
  });
}

type StoredDate = Readonly<{
  /** Sort keys from the day bounds, as `year * 10000 + month * 100 + day`. */
  earliestKey: number;
  latestKey: number;
  original: PartialCalendarDate;
  month: string;
  precision: CareerDatePrecision;
}>;

function dayKey(day: Readonly<{ day: number; month: number; year: number }>) {
  return day.year * 10_000 + day.month * 100 + day.day;
}

/**
 * A day is reduced to its month and a year stays a year. A date the stored columns cannot hold is
 * read as missing.
 */
function storedDate(date: PartialCalendarDate | null): StoredDate | null {
  if (date === null) return null;
  const bounds = partialDateDayBounds(date);
  if (bounds === null || bounds.latest.year > careerFactsYearMaximum) {
    return null;
  }
  const { earliest } = bounds;
  const year = String(earliest.year).padStart(4, "0");
  return Object.freeze({
    earliestKey: dayKey(earliest),
    latestKey: dayKey(bounds.latest),
    month:
      date.precision === "year"
        ? `${year}-01-01`
        : `${year}-${String(earliest.month).padStart(2, "0")}-01`,
    original: date,
    precision: date.precision === "year" ? "year" : "month",
  });
}

type WorkingJob = {
  readonly end: StoredDate | null;
  readonly job: CareerHistoryJob;
  /** Current jobs come first, so this is also "current before past, then index". */
  readonly position: number;
  readonly start: StoredDate | null;
};

type WorkingSpan = {
  readonly jobs: WorkingJob[];
  readonly key: string | null;
};

function spanKey(job: CareerHistoryJob): string | null {
  if (job.providerCompanyId !== null) return `id:${job.providerCompanyId}`;
  if (job.employerName !== null) {
    return `name:${job.employerName.trim().toLowerCase()}`;
  }
  return null;
}

function compareStarts(left: WorkingJob, right: WorkingJob): number {
  if (left.start !== null && right.start !== null) {
    return (
      left.start.earliestKey - right.start.earliestKey ||
      left.position - right.position
    );
  }
  if (left.start !== null) return -1;
  if (right.start !== null) return 1;
  return left.position - right.position;
}

function monthsFloor(
  start: StoredDate | null,
  figuresAsOf: string,
): number | null {
  if (start === null) return null;
  const span = partialDateMonthSpan(start.original, {
    precision: "day",
    value: figuresAsOf,
  });
  if (span === null || span.minimumMonths > careerFactsMonthsMaximum) {
    return null;
  }
  return span.minimumMonths;
}

function sameTitle(left: CareerHistoryJob, right: CareerHistoryJob): boolean {
  if (left.title === null || right.title === null) {
    return left.title === right.title;
  }
  return (
    normalizeTalentRoleTitle(left.title) ===
    normalizeTalentRoleTitle(right.title)
  );
}

function jobRank(job: CareerHistoryJob): number | null {
  return titleSeniorityRank(job.title);
}

function isPromotion(from: CareerHistoryJob, to: CareerHistoryJob): boolean {
  const fromRank = jobRank(from);
  const toRank = jobRank(to);
  return (
    fromRank !== null &&
    toRank !== null &&
    isPromotionTransition(fromRank, toRank)
  );
}

function seniorityOf(title: string | null): TitleSeniorityRange | null {
  return title === null ? null : readTitleSeniorityRange(title);
}

/**
 * Turns a history into stints, grouped into employer spans, and the summary of the current job.
 * Pure and deterministic. `figuresAsOf` is the first day of a UTC month; every month figure is the
 * whole months from a start to that day, from the day the profile gave when it gave one (as
 * `candidate-career.ts` does), and null when there is no start, the start is after the day, or the
 * figure is above `careerFactsMonthsMaximum`.
 *
 * The current stint is the latest-started job of the profile's current employment (an exact tie keeps
 * the earlier position), else its first current job. Months at the current employer count from the
 * employer span's earliest start. A title change is two neighbouring dated jobs of the span whose
 * normalised titles differ; a missing title differs from any title.
 */
export function buildPersonCareerFacts(
  input: CareerHistoryInput,
  figuresAsOf: string,
): PersonCareerFactsDraft {
  const jobs: WorkingJob[] = input.jobs.map((job, position) =>
    Object.freeze({
      end: storedDate(job.endDate),
      job,
      position,
      start: storedDate(job.startDate),
    }),
  );

  const spans: WorkingSpan[] = [];
  const keyed = new Map<string, WorkingSpan>();
  for (const working of jobs) {
    const key = spanKey(working.job);
    if (key === null) {
      spans.push({ jobs: [working], key });
      continue;
    }
    const existing = keyed.get(key);
    if (existing === undefined) {
      const span: WorkingSpan = { jobs: [working], key };
      keyed.set(key, span);
      spans.push(span);
    } else {
      existing.jobs.push(working);
    }
  }
  for (const span of spans) span.jobs.sort(compareStarts);

  const spanStartOf = (span: WorkingSpan): WorkingJob | null =>
    span.jobs.find((entry) => entry.start !== null) ?? null;
  const firstPosition = (span: WorkingSpan): number =>
    Math.min(...span.jobs.map((entry) => entry.position));
  spans.sort((left, right) => {
    const leftStart = spanStartOf(left)?.start ?? null;
    const rightStart = spanStartOf(right)?.start ?? null;
    if (leftStart !== null && rightStart !== null) {
      const ordered = leftStart.earliestKey - rightStart.earliestKey;
      if (ordered !== 0) return ordered;
    } else if (leftStart !== null) {
      return -1;
    } else if (rightStart !== null) {
      return 1;
    }
    return firstPosition(left) - firstPosition(right);
  });

  const stints: CareerStintDraft[] = [];
  const ordinalOf = new Map<WorkingJob, number>();
  for (const [spanIndex, span] of spans.entries()) {
    const spanStart = spanStartOf(span)?.start ?? null;
    const isSpanCurrent = span.jobs.some(
      (entry) => entry.job.source === "current",
    );
    const allEnded = span.jobs.every((entry) => entry.end !== null);
    let spanEnd: StoredDate | null = null;
    if (!isSpanCurrent && allEnded) {
      for (const entry of span.jobs) {
        if (
          spanEnd === null ||
          (entry.end !== null && entry.end.latestKey > spanEnd.latestKey)
        ) {
          spanEnd = entry.end;
        }
      }
    }
    for (const [titleIndex, entry] of span.jobs.entries()) {
      const range = seniorityOf(entry.job.title);
      const ordinal = stints.length + 1;
      ordinalOf.set(entry, ordinal);
      stints.push(
        Object.freeze({
          employerDomain: entry.job.employerDomain,
          employerName: entry.job.employerName,
          endMonth: entry.end?.month ?? null,
          endPrecision: entry.end?.precision ?? null,
          functionKey:
            (entry.job.title === null
              ? null
              : classifyTalentRoleFunction(entry.job.title)) ?? "other",
          isCurrent: entry.job.source === "current",
          ordinal,
          providerCompanyId: entry.job.providerCompanyId,
          seniorityMax: range?.max ?? "unknown",
          seniorityMin: range?.min ?? "unknown",
          source: entry.job.source,
          sourceIndex: entry.job.sourceIndex,
          spanEndMonth: spanEnd?.month ?? null,
          spanEndPrecision: spanEnd?.precision ?? null,
          spanIsCurrent: isSpanCurrent,
          spanOrdinal: spanIndex + 1,
          spanStartMonth: spanStart?.month ?? null,
          spanStartPrecision: spanStart?.precision ?? null,
          startMonth: entry.start?.month ?? null,
          startPrecision: entry.start?.precision ?? null,
          title: entry.job.title,
          titleOrdinal: titleIndex + 1,
        }),
      );
    }
  }

  const currentJobs = jobs.filter((entry) => entry.job.source === "current");
  let currentJob: WorkingJob | null = null;
  for (const entry of currentJobs) {
    if (entry.start === null) continue;
    if (
      currentJob === null ||
      currentJob.start === null ||
      entry.start.earliestKey > currentJob.start.earliestKey
    ) {
      currentJob = entry;
    }
  }
  currentJob ??= currentJobs[0] ?? null;

  const employerCount = spans.filter((span) => span.key !== null).length;
  const base = { buildStatus: "built", employerCount, stints } as const;
  const historyTruncated = input.truncated;
  if (currentJob === null) {
    return Object.freeze({
      ...base,
      currentStintOrdinal: null,
      historyTruncated,
      monthsAtCurrentEmployer: null,
      monthsInCurrentTitle: null,
      monthsSinceLastTitleChange: null,
      promotedIntoCurrentTitleHeuristic: null,
      promotionsAtCurrentEmployerHeuristic: null,
      titleChangesAtCurrentEmployer: null,
    });
  }

  const currentSpan = spans.find((span) => span.jobs.includes(currentJob))!;
  const dated = currentSpan.jobs.filter((entry) => entry.start !== null);
  let titleChanges = 0;
  let promotions = 0;
  for (let index = 1; index < dated.length; index += 1) {
    const previous = dated[index - 1]!.job;
    const next = dated[index]!.job;
    if (!sameTitle(previous, next)) titleChanges += 1;
    if (isPromotion(previous, next)) promotions += 1;
  }

  const currentIndex = dated.indexOf(currentJob);
  let monthsInTitle: number | null = null;
  let promotedIntoCurrent: boolean | null = null;
  if (currentIndex >= 0) {
    let runStart = currentIndex;
    while (
      runStart > 0 &&
      sameTitle(dated[runStart - 1]!.job, currentJob.job)
    ) {
      runStart -= 1;
    }
    monthsInTitle = monthsFloor(dated[runStart]!.start, figuresAsOf);
    promotedIntoCurrent =
      currentIndex > 0 &&
      isPromotion(dated[currentIndex - 1]!.job, currentJob.job);
  }

  return Object.freeze({
    ...base,
    currentStintOrdinal: ordinalOf.get(currentJob)!,
    historyTruncated,
    monthsAtCurrentEmployer: monthsFloor(
      spanStartOf(currentSpan)?.start ?? null,
      figuresAsOf,
    ),
    monthsInCurrentTitle: monthsInTitle,
    monthsSinceLastTitleChange: titleChanges > 0 ? monthsInTitle : null,
    promotedIntoCurrentTitleHeuristic: promotedIntoCurrent,
    promotionsAtCurrentEmployerHeuristic: promotions,
    titleChangesAtCurrentEmployer: titleChanges,
  });
}
