/**
 * Reading a Sourcing candidate's dated employment history out of the
 * `profileJson` a run row carries, and folding it into whole-company stints,
 * is shared by two consumers: the F7 code-signal scorer
 * (`sourcing-signal-scorer.ts`, legacy and checklist specs alike) and the S1
 * checklist evaluator (`sourcing-checklist-evaluator.ts`, PRO-300). Extracted
 * here so both read the same facts the same way rather than drifting.
 *
 * Pure and deterministic: no clock, no fetch, no database. `profileJson` is
 * read defensively (`isRecord` guards throughout) because it crosses a
 * `jsonb` column -- its shape is exactly what
 * `sourcing-run-normalizer.ts`'s schema v3/v4 writes, not a trusted
 * TypeScript type. Malformed or missing evidence reads as "unknown", never
 * thrown.
 */

import type { SourcingChecklistEmployerQuantifier } from "@provena/contracts";
import { partialDateDayBounds, partialDateMonthSpan } from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readPartialCalendarDate(
  value: unknown,
): PartialCalendarDate | null {
  if (!isRecord(value)) return null;
  const precision = value.precision;
  const dateValue = value.value;
  if (
    (precision !== "day" && precision !== "month" && precision !== "year") ||
    typeof dateValue !== "string"
  ) {
    return null;
  }
  const candidate: PartialCalendarDate = { precision, value: dateValue };
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

export type SourcingProfileEmploymentEntry = Readonly<{
  /** The provider's company id as text: a v3/v4 (Crust) integer id
   * stringified, or a v5 (Exa) `providerCompanyId`. */
  providerCompanyId: string | null;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

function readProviderCompanyId(raw: Record<string, unknown>): string | null {
  if (
    typeof raw.companyId === "number" &&
    Number.isSafeInteger(raw.companyId)
  ) {
    return String(raw.companyId);
  }
  return typeof raw.providerCompanyId === "string" &&
    raw.providerCompanyId.trim() !== ""
    ? raw.providerCompanyId
    : null;
}

function readEmploymentEntries(
  value: unknown,
): readonly SourcingProfileEmploymentEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: SourcingProfileEmploymentEntry[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    entries.push(
      Object.freeze({
        providerCompanyId: readProviderCompanyId(raw),
        employerName:
          typeof raw.employerName === "string" && raw.employerName.trim() !== ""
            ? raw.employerName
            : null,
        endDate: readPartialCalendarDate(raw.endDate),
        startDate: readPartialCalendarDate(raw.startDate),
        title:
          typeof raw.title === "string" && raw.title.trim() !== ""
            ? raw.title
            : null,
      }),
    );
  }
  return Object.freeze(entries);
}

export type SourcingProfileSchoolEntry = Readonly<{
  degree: string | null;
  endDate: PartialCalendarDate | null;
  name: string;
  startDate: PartialCalendarDate | null;
}>;

/** A v5 school carries bare years, which read at year precision exactly as
 * the v3/v4 normalizer writes its own `startDate`/`endDate`. */
function readSchoolDate(
  date: unknown,
  year: unknown,
): PartialCalendarDate | null {
  const dated = readPartialCalendarDate(date);
  if (dated !== null) return dated;
  if (typeof year !== "number" || !Number.isSafeInteger(year)) return null;
  const candidate: PartialCalendarDate = {
    precision: "year",
    value: String(year),
  };
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

function readSchools(value: unknown): readonly SourcingProfileSchoolEntry[] {
  if (!Array.isArray(value)) return [];
  const schools: SourcingProfileSchoolEntry[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    if (typeof raw.name === "string" && raw.name.trim() !== "") {
      schools.push(
        Object.freeze({
          degree:
            typeof raw.degree === "string" && raw.degree.trim() !== ""
              ? raw.degree
              : null,
          endDate: readSchoolDate(raw.endDate, raw.endYear),
          name: raw.name,
          startDate: readSchoolDate(raw.startDate, raw.startYear),
        }),
      );
    }
  }
  return Object.freeze(schools);
}

export type SourcingReadProfile = Readonly<{
  currentEmployment: readonly SourcingProfileEmploymentEntry[];
  pastEmployment: readonly SourcingProfileEmploymentEntry[];
  schools: readonly SourcingProfileSchoolEntry[];
  /** v4 only (S1, PRO-300): true when either employment array actually lost
   * entries to the collection limit, false when the provider's full history
   * fit, null when collection evidence itself is unknown or the snapshot
   * predates v4. The checklist evaluator reads this to mark a requirement
   * `unverified` rather than `fail` when an unread older stint could have
   * decided it. */
  employmentTruncated: boolean | null;
  /** The given name, when the snapshot carries one (v5). The inferred-gender
   * check reads it before the first token of `fullName`. */
  firstName: string | null;
  /** The display name as saved on the snapshot, or null when the snapshot has
   * none (malformed, or redacted). Read only by the inferred-gender check. */
  fullName: string | null;
  /** The profile's own location text, or null. */
  location: string | null;
  /** The provider the snapshot's schema version implies: v5 is Exa, an older
   * version Crust, and a snapshot with no readable version null. */
  provider: "crust" | "exa" | null;
  /** The snapshot's own `schemaVersion`, or null when absent or unreadable. */
  schemaVersion: number | null;
}>;

const maximumFullNameLength = 300;

function readFullName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== "" && trimmed.length <= maximumFullNameLength
    ? trimmed
    : null;
}

const maximumLocationLength = 300;

function readLocation(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed !== "" && trimmed.length <= maximumLocationLength
    ? trimmed
    : null;
}

function readSchemaVersion(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1
    ? value
    : null;
}

export function readProfile(profileJson: unknown): SourcingReadProfile {
  if (!isRecord(profileJson)) {
    return Object.freeze({
      currentEmployment: Object.freeze([]),
      employmentTruncated: null,
      firstName: null,
      fullName: null,
      location: null,
      pastEmployment: Object.freeze([]),
      provider: null,
      schemaVersion: null,
      schools: Object.freeze([]),
    });
  }
  const schemaVersion = readSchemaVersion(profileJson.schemaVersion);
  const collectionEvidence = isRecord(profileJson.collectionEvidence)
    ? profileJson.collectionEvidence
    : null;
  // A v5 (Exa) profile carries no collection evidence because Exa returns a
  // whole entity, and its normalizer refuses a history that would not fit;
  // so its employment is complete, never unknown.
  const employmentTruncated =
    schemaVersion === 5
      ? false
      : collectionEvidence !== null &&
          typeof collectionEvidence.employmentTruncated === "boolean"
        ? collectionEvidence.employmentTruncated
        : null;
  return Object.freeze({
    currentEmployment: readEmploymentEntries(profileJson.currentEmployment),
    employmentTruncated,
    firstName: readFullName(profileJson.firstName),
    fullName: readFullName(profileJson.fullName),
    location: readLocation(profileJson.location),
    pastEmployment: readEmploymentEntries(profileJson.pastEmployment),
    provider:
      schemaVersion === null ? null : schemaVersion === 5 ? "exa" : "crust",
    schemaVersion,
    schools: readSchools(profileJson.schools),
  });
}

// ---------------------------------------------------------------------------
// Date arithmetic
// ---------------------------------------------------------------------------

export function earlierDate(
  left: PartialCalendarDate,
  right: PartialCalendarDate,
): PartialCalendarDate {
  const leftBounds = partialDateDayBounds(left);
  const rightBounds = partialDateDayBounds(right);
  if (leftBounds === null) return right;
  if (rightBounds === null) return left;
  const leftEarliest = leftBounds.earliest;
  const rightEarliest = rightBounds.earliest;
  if (leftEarliest.year !== rightEarliest.year) {
    return leftEarliest.year < rightEarliest.year ? left : right;
  }
  if (leftEarliest.month !== rightEarliest.month) {
    return leftEarliest.month < rightEarliest.month ? left : right;
  }
  return leftEarliest.day <= rightEarliest.day ? left : right;
}

/** Whole months between a partial start and a partial end, using the
 * tightest (minimum) bound both precisions allow -- a conservative estimate
 * that never overclaims tenure the provider's dates do not support. */
export function monthsBetween(
  start: PartialCalendarDate,
  end: PartialCalendarDate,
): number | null {
  const span = partialDateMonthSpan(start, end);
  return span === null ? null : span.minimumMonths;
}

// ---------------------------------------------------------------------------
// Seniority ladder: the shared definition of what counts as a promotion.
// ---------------------------------------------------------------------------

/**
 * S1 (PRO-300, owner decision): a title's rank on a six-level ladder --
 * intern/trainee 0, junior/associate/"I" 1, base 2 (also every unrecognised
 * title), senior/"II" 3, "III"/principal/staff 4, lead/manager/head/director
 * 5. Checked from the most senior pattern down so a title matching more than
 * one band (e.g. "Senior Engineering Manager") reads as its most senior one.
 * Word-boundary matched so "Principled Engineer" does not false-match
 * "principal" and a bare Roman numeral only matches as its own token.
 */
const seniorityLadderPatterns: readonly (readonly [number, RegExp])[] = [
  [5, /\b(lead|manager|head|director)\b/iu],
  [4, /\b(iii|principal|staff)\b/iu],
  [3, /\b(senior|ii)\b/iu],
  [1, /\b(junior|associate|i)\b/iu],
  [0, /\b(intern|trainee)\b/iu],
];

/** Base rank -- also what an unrecognised (but non-null) title compares as. */
export const titleSeniorityBaseRank = 2;

export function titleSeniorityRank(title: string | null): number | null {
  if (title === null) return null;
  for (const [rank, pattern] of seniorityLadderPatterns) {
    if (pattern.test(title)) return rank;
  }
  return titleSeniorityBaseRank;
}

/** A promotion is a strict rank increase, except a transition *out of*
 * intern/trainee (rank 0) is a conversion, not a promotion (owner
 * decision) -- an internship becoming a full-time base role does not count. */
export function isPromotionTransition(
  fromRank: number,
  toRank: number,
): boolean {
  if (fromRank === 0) return false;
  return toRank > fromRank;
}

// ---------------------------------------------------------------------------
// Employer stints: merge current + past entries into whole-company tenure
// ---------------------------------------------------------------------------

export type SourcingEmployerStint = Readonly<{
  /** The provider company id (as text) shared by this stint's entries, when
   * any entry carries one (S3, PRO-302: the key `planCompanyHistoryNeeds` and
   * the `employer_definition` evaluator use to look up cached company
   * facts). */
  providerCompanyId: string | null;
  /** A representative employer name for this stint, when any entry carries
   * one (S3, PRO-302: display evidence when no `companyId` is known). */
  employerName: string | null;
  /** Null when no entry in the group carries a known start date. */
  earliestStart: PartialCalendarDate | null;
  isCurrent: boolean;
  /** Whole-company tenure in months, tightest (minimum) bound. Null when
   * `earliestStart` is null. */
  knownSpanMonths: number | null;
  /** The latest known end date among this stint's entries, or `null` for a
   * still-ongoing stint or one with no dated end at all (S3, PRO-302: the
   * anchor `growthWhileThere` measures a past stint's ending growth point
   * against). Already computed while folding entries below; stored here so
   * `sourcing-company-facts.ts` does not have to re-derive it. */
  latestEnd: PartialCalendarDate | null;
  promotions: number;
}>;

export function normalizedEmployerKey(
  entry: SourcingProfileEmploymentEntry,
): string | null {
  if (entry.providerCompanyId !== null) return `id:${entry.providerCompanyId}`;
  if (entry.employerName !== null) {
    return `name:${entry.employerName.trim().toLowerCase()}`;
  }
  return null;
}

export function buildEmployerStints(
  profile: SourcingReadProfile,
  asOf: PartialCalendarDate,
): readonly SourcingEmployerStint[] {
  const groups = new Map<
    string,
    { entries: SourcingProfileEmploymentEntry[]; hasCurrent: boolean }
  >();

  for (const [entries, isCurrentSource] of [
    [profile.currentEmployment, true],
    [profile.pastEmployment, false],
  ] as const) {
    for (const entry of entries) {
      const key = normalizedEmployerKey(entry);
      if (key === null) continue;
      const group = groups.get(key) ?? { entries: [], hasCurrent: false };
      group.entries.push(entry);
      // An entry is "current" (still ongoing) when it has no end date --
      // sourced from `currentEmployment` in the ordinary case, but an entry
      // with a null end date anywhere is read the same way, since a profile
      // could in principle carry it under either array.
      if (isCurrentSource || entry.endDate === null) group.hasCurrent = true;
      groups.set(key, group);
    }
  }

  const stints: SourcingEmployerStint[] = [];
  for (const group of groups.values()) {
    const dated = group.entries.filter((entry) => entry.startDate !== null);
    const sorted = [...dated].sort((left, right) => {
      const ordered = earlierDate(left.startDate!, right.startDate!);
      if (ordered === left.startDate) return -1;
      if (ordered === right.startDate) return 1;
      return 0;
    });

    let promotions = 0;
    for (let index = 1; index < sorted.length; index += 1) {
      const fromRank = titleSeniorityRank(sorted[index - 1]!.title);
      const toRank = titleSeniorityRank(sorted[index]!.title);
      if (fromRank === null || toRank === null) continue;
      if (isPromotionTransition(fromRank, toRank)) promotions += 1;
    }

    let earliestStart: PartialCalendarDate | null = null;
    for (const entry of sorted) {
      earliestStart =
        earliestStart === null
          ? entry.startDate
          : earlierDate(earliestStart, entry.startDate!);
    }

    let knownSpanMonths: number | null = null;
    let latestEnd: PartialCalendarDate | null = null;
    const stillOngoing = group.entries.some((entry) => entry.endDate === null);
    if (!stillOngoing) {
      for (const entry of group.entries) {
        if (entry.endDate === null) continue;
        latestEnd =
          latestEnd === null
            ? entry.endDate
            : earlierDate(entry.endDate, latestEnd) === entry.endDate
              ? latestEnd
              : entry.endDate;
      }
    }
    if (earliestStart !== null) {
      knownSpanMonths = stillOngoing
        ? monthsBetween(earliestStart, asOf)
        : latestEnd === null
          ? null
          : monthsBetween(earliestStart, latestEnd);
    }

    const providerCompanyId =
      sorted.find((entry) => entry.providerCompanyId !== null)
        ?.providerCompanyId ?? null;
    const employerName =
      sorted.find((entry) => entry.employerName !== null)?.employerName ?? null;

    stints.push(
      Object.freeze({
        providerCompanyId,
        earliestStart,
        employerName,
        isCurrent: group.hasCurrent,
        knownSpanMonths:
          knownSpanMonths === null ? null : Math.max(0, knownSpanMonths),
        latestEnd: stillOngoing ? null : latestEnd,
        promotions,
      }),
    );
  }

  return Object.freeze(stints);
}

/**
 * The stints an `employer`/`employer_definition` quantifier reads: `current`
 * is every stint `buildEmployerStints` marked current (an entry in
 * `currentEmployment` or with no end date), `past` every other stint, `any`
 * all of them. The checklist evaluator, the history planner and the snapshot
 * collector all pick a stint's scope here, so what is fetched and what is read
 * can never disagree (PRO-324).
 */
export function employerStintsForQuantifier(
  stints: readonly SourcingEmployerStint[],
  quantifier: SourcingChecklistEmployerQuantifier,
): readonly SourcingEmployerStint[] {
  if (quantifier === "any") return stints;
  const wantCurrent = quantifier === "current";
  return stints.filter((stint) => stint.isCurrent === wantCurrent);
}

// ---------------------------------------------------------------------------
// Current-role selection: the one entry a role-level (not company-level)
// tenure or title check reads.
// ---------------------------------------------------------------------------

/**
 * S1 (PRO-300): the checklist evaluator's `role_tenure_months` and
 * `title_held(scope: "current")` predicates read one specific role, not
 * whole-company tenure -- a promotion inside the current company can make
 * role tenure shorter than company tenure. Concurrent current positions
 * (more than one `currentEmployment` entry with no end date) pick the entry
 * with the latest start date; an exact tie keeps the earlier array position
 * (owner decision: "ties by array order").
 */
/** 1 when `right` starts strictly later than `left`, -1 when strictly
 * earlier, 0 on an exact tie (by the same earliest-bound comparison
 * `earlierDate` uses). */
function compareStartDates(
  left: PartialCalendarDate,
  right: PartialCalendarDate,
): -1 | 0 | 1 {
  const leftBounds = partialDateDayBounds(left);
  const rightBounds = partialDateDayBounds(right);
  if (leftBounds === null || rightBounds === null) return 0;
  const a = leftBounds.earliest;
  const b = rightBounds.earliest;
  if (a.year !== b.year) return a.year < b.year ? -1 : 1;
  if (a.month !== b.month) return a.month < b.month ? -1 : 1;
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  return 0;
}

export function selectCurrentRoleEntry(
  profile: SourcingReadProfile,
): SourcingProfileEmploymentEntry | null {
  let selected: SourcingProfileEmploymentEntry | null = null;
  for (const entry of profile.currentEmployment) {
    if (entry.startDate === null) continue;
    if (
      selected === null ||
      selected.startDate === null ||
      compareStartDates(selected.startDate, entry.startDate) < 0
    ) {
      selected = entry;
    }
  }
  return selected;
}

/** The employment entry the person holds now, as the judge and the company
 * lookups read it: the latest-started ongoing role, or the first ongoing entry
 * when none of them carries a start date. Null when there is none. */
export function currentEmployerEntry(
  profile: SourcingReadProfile,
): SourcingProfileEmploymentEntry | null {
  return (
    selectCurrentRoleEntry(profile) ?? profile.currentEmployment[0] ?? null
  );
}

/**
 * S1 (PRO-300 preference signal `promoted_into_current_role`): true when the
 * selected current-role entry (`selectCurrentRoleEntry`) was reached by a
 * ladder promotion at the same employer -- i.e. the entry immediately
 * chronologically before it, at the same employer, ranks lower on the
 * seniority ladder. An external hire straight into the current title (no
 * earlier entry at that employer, or the immediately preceding entry does
 * not read as lower-ranked) is not a promotion.
 */
export function wasPromotedIntoCurrentRole(
  profile: SourcingReadProfile,
): boolean {
  const current = selectCurrentRoleEntry(profile);
  if (current === null || current.startDate === null) return false;
  const key = normalizedEmployerKey(current);
  if (key === null) return false;

  const sameEmployer = [...profile.currentEmployment, ...profile.pastEmployment]
    .filter((entry) => entry.startDate !== null)
    .filter((entry) => normalizedEmployerKey(entry) === key)
    .sort((left, right) =>
      compareStartDates(left.startDate!, right.startDate!),
    );

  const index = sameEmployer.indexOf(current);
  if (index <= 0) return false;
  const previous = sameEmployer[index - 1]!;
  const fromRank = titleSeniorityRank(previous.title);
  const toRank = titleSeniorityRank(current.title);
  if (fromRank === null || toRank === null) return false;
  return isPromotionTransition(fromRank, toRank);
}

// ---------------------------------------------------------------------------
// Career span
// ---------------------------------------------------------------------------

/** Whole months from the earliest dated stint start to `asOf`, or null when
 * no stint carries a start date. Shared by the checklist evaluator and the F7
 * signal scorer so both read the same span. */
export function careerSpanMonths(
  stints: readonly SourcingEmployerStint[],
  asOf: PartialCalendarDate,
): number | null {
  let earliest: PartialCalendarDate | null = null;
  for (const stint of stints) {
    if (stint.earliestStart === null) continue;
    earliest =
      earliest === null
        ? stint.earliestStart
        : earlierDate(earliest, stint.earliestStart);
  }
  if (earliest === null) return null;
  const span = monthsBetween(earliest, asOf);
  return span === null ? null : Math.max(0, span);
}
