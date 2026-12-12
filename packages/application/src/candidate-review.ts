import {
  isEmployerIdentityDomain,
  normalizeCompanyWebsiteDomain,
  normalizeSuppressionLinkedInUrl,
  partialDateDayBounds,
} from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";
import type {
  CandidateReviewApprovalReason,
  CandidateReviewRejectionReasons,
} from "@provena/domain";
import {
  type CandidateDecisionContext,
  type CriterionVerdictCorrection,
  sourcingProfileJudgementVerdicts,
  sourcingProfileMaximumDegreeLength,
  sourcingProfileMaximumDescriptionLength,
  sourcingProfileMaximumEducationLocationLength,
  sourcingProfileMaximumEmploymentEntries,
  sourcingProfileMaximumSchoolEntries,
} from "@provena/contracts";

/** PRO-347. The verdicts a Member can correct a criterion to: the judge's own
 * vocabulary, re-exported so the database adapter can check a request without
 * importing the contracts. */
export const criterionVerdictCorrectionVerdicts =
  sourcingProfileJudgementVerdicts;
export type CandidateReviewCriterionCorrection = CriterionVerdictCorrection;

export type CandidateReviewActor = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
}>;
export type CandidateReviewPosition = Readonly<{
  employerDomain: string | null;
  employerName: string | null;
  title: string | null;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
}>;
export type CandidateReviewSchool = Readonly<{
  degree: string | null;
  degreeTruncated: boolean | null;
  description: string | null;
  descriptionTruncated: boolean | null;
  name: string;
  location: string | null;
  locationTruncated: boolean | null;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
}>;
export type CandidateReviewCollectionEvidence = Readonly<{
  invalidWithinLimitCount: number | null;
  omittedByLimitCount: number | null;
  receivedCount: number | null;
}>;
export type CandidateReviewProfile = Readonly<{
  fullName: string;
  headline: string | null;
  currentTitle: string | null;
  currentCompanyName: string | null;
  location: string | null;
  photoUrl: string | null;
  linkedinUrl: string | null;
  currentEmployment: readonly CandidateReviewPosition[];
  pastEmployment: readonly CandidateReviewPosition[];
  schools: readonly CandidateReviewSchool[];
  richerDetailsSaved: boolean;
  collectionEvidence: Readonly<{
    currentEmployment: CandidateReviewCollectionEvidence;
    pastEmployment: CandidateReviewCollectionEvidence;
    schools: CandidateReviewCollectionEvidence;
  }>;
}>;
export interface CandidateReviewPort {
  approveReviewedCandidate(
    command: ApproveReviewedCandidateCommand,
  ): Promise<ApproveReviewedCandidateOutcome>;
  rejectReviewedCandidate(
    command: RejectReviewedCandidateCommand,
  ): Promise<RejectReviewedCandidateOutcome>;
  loadUnfinishedCandidateReviewRuns(
    command: LoadUnfinishedCandidateReviewRunsCommand,
  ): Promise<LoadUnfinishedCandidateReviewRunsOutcome>;
}

export type CandidateReviewDecisionCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultId: string;
    candidacyId: string;
    profileSnapshotId: string;
    strategyVersionId: string;
    expectedLockVersion: string;
    expectedReviewDisposition: "pending" | "skipped";
    idempotencyKey: string;
    correlationId: string;
    /** PRO-344. The list position the Member decided from. Stored beside the
     * decision and part of its idempotency request, except `dwellMs`. */
    context: CandidateDecisionContext;
    /** PRO-347. The criteria the Member disagreed with the judge about, stored
     * with the decision and part of its idempotency request. Empty when they
     * agreed with every verdict. Each must belong to the evaluation the
     * decision is fenced to. */
    criterionCorrections: readonly CandidateReviewCriterionCorrection[];
  }>;
export type ApproveReviewedCandidateCommand = CandidateReviewDecisionCommand &
  Readonly<{
    /** PRO-346. Why the Member approved: one to three catalogue tags and an
     * optional note. The door refuses an approval without one. */
    reason: CandidateReviewApprovalReason;
  }>;
export type CandidateApprovalReceipt = Readonly<{
  roleId: string;
  runId: string;
  resultId: string;
  candidacyId: string;
  profileSnapshotId: string;
  strategyVersionId: string;
  reviewActionId: string;
  stateEventId: string;
  auditEventId: string;
  actorMemberId: string;
  occurredAt: Date;
  resultingLockVersion: string;
  /** The `cpl_approval` or `cpl_rejection` feedback event that holds the
   * decision's reason. */
  feedbackEventId: string;
  /** PRO-347. How many criterion corrections the decision stored. Zero for a
   * receipt written before corrections existed. */
  criterionCorrectionCount: number;
}>;
export type CandidateReviewDecisionRefusal =
  | "invalid_request"
  | "actor_forbidden"
  | "not_found"
  | "idempotency_conflict"
  | "role_inactive"
  | "role_brain_not_approved"
  | "run_not_finished"
  /** S5a (PRO-303): the named run has a completed child in its
   * lineage, so a stale review tab cannot decide on a superseded
   * row -- the lineage tip carries every decision this run's own
   * carried rows already had. */
  | "run_superseded"
  | "evidence_conflict"
  | "state_conflict"
  | "ineligible"
  | "suppressed"
  /** PRO-346: the reason was missing, outside the catalogue, repeated, over
   * three tags (approval) or too long. PRO-518: a rejection has no count limit,
   * and refuses a repeated reason or a list longer than the options there are
   * as `reason_invalid`. */
  | "reason_required"
  | "reason_invalid"
  | "reason_too_long";
export type ApproveReviewedCandidateOutcome =
  | Readonly<{
      outcome: "approved" | "replayed";
      receipt: CandidateApprovalReceipt;
    }>
  | Readonly<{ outcome: CandidateReviewDecisionRefusal }>;
export type RejectReviewedCandidateCommand = CandidateReviewDecisionCommand &
  Readonly<{
    /** PRO-518. Why the Member rejected: any number of distinct reasons, from
     * the review standards and the current Role Brain's anti-patterns, in pick
     * order with an optional note, or a custom reason when nothing was picked.
     * The first pick is the decision's `reason_code`. */
    reason: CandidateReviewRejectionReasons;
  }>;
export type CandidateRejectionReceipt = CandidateApprovalReceipt;
export type RejectReviewedCandidateOutcome =
  | Readonly<{
      outcome: "rejected" | "replayed";
      receipt: CandidateRejectionReceipt;
    }>
  | Readonly<{
      outcome: CandidateReviewDecisionRefusal | "reason_stale";
    }>;
export type CandidateReviewRunSummary = Readonly<{
  runId: string;
  runNumber: number;
  completedAt: Date;
  storedCount: number;
  pendingCount: number;
  skippedCount: number;
  approvedCount: number;
  rejectedCount: number;
  unavailableCount: number;
  entryPass: "pending" | "skipped";
  entryResultId: string;
  /** PRO-326. The sourcing chat thread that owns the run. */
  strategyId: string;
  /** Null until the thread's first message (or a rename) names it. */
  threadTitle: string | null;
  threadNumber: number;
  /** PRO-462: a run requested by a LinkedIn import is reviewed like a search
   * run but is named by its source. */
  source: "crust_search" | "exa_search" | "linkedin_url_import";
}>;
export type LoadUnfinishedCandidateReviewRunsCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    beforeRunNumber: number | null;
    limit: number;
  }>;
export type LoadUnfinishedCandidateReviewRunsOutcome =
  | Readonly<{
      outcome: "loaded";
      runs: readonly CandidateReviewRunSummary[];
      hasMore: boolean;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "invalid_request";
    }>;
export const approveReviewedCandidate = (
  port: CandidateReviewPort,
  command: ApproveReviewedCandidateCommand,
) => port.approveReviewedCandidate(command);
export const rejectReviewedCandidate = (
  port: CandidateReviewPort,
  command: RejectReviewedCandidateCommand,
) => port.rejectReviewedCandidate(command);
export const loadUnfinishedCandidateReviewRuns = (
  port: CandidateReviewPort,
  command: LoadUnfinishedCandidateReviewRunsCommand,
) => port.loadUnfinishedCandidateReviewRuns(command);

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 500) =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, max)
    : null;
function date(value: unknown): PartialCalendarDate | null {
  if (
    !record(value) ||
    (value.precision !== "year" && value.precision !== "month") ||
    typeof value.value !== "string"
  )
    return null;
  const d = {
    precision: value.precision,
    value: value.value,
  } as PartialCalendarDate;
  return partialDateDayBounds(d) === null ? null : d;
}
function https(value: unknown): string | null {
  const v = text(value, 2048);
  if (v === null) return null;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}
function linkedin(value: unknown): string | null {
  const v = text(value, 2048);
  if (v === null) return null;
  const normalized = normalizeSuppressionLinkedInUrl(v);
  return normalized.ok
    ? `https://www.${normalized.value.normalizedValue}`
    : null;
}
/** Only a domain already in canonical form is shown; anything else reads as
 * unknown, so the browser never requests an image from an unchecked host. A
 * link shortener or job board stored before it was refused at intake reads as
 * unknown too. */
function employerDomain(value: unknown): string | null {
  return typeof value === "string" &&
    normalizeCompanyWebsiteDomain(value) === value &&
    isEmployerIdentityDomain(value)
    ? value
    : null;
}
function positions(value: unknown): readonly CandidateReviewPosition[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(
    value
      .slice(0, sourcingProfileMaximumEmploymentEntries)
      .filter(record)
      .map((v) =>
        Object.freeze({
          employerDomain: employerDomain(v.employerDomain),
          employerName: text(v.employerName, 300),
          title: text(v.title, 300),
          startDate: date(v.startDate),
          endDate: date(v.endDate),
        }),
      ),
  );
}
function schools(
  value: unknown,
  richerDetailsSaved: boolean,
): readonly CandidateReviewSchool[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(
    value
      .slice(0, sourcingProfileMaximumSchoolEntries)
      .filter(record)
      .flatMap((v) => {
        const name = text(v.name ?? v.school, 300);
        return name === null
          ? []
          : [
              Object.freeze({
                degree: richerDetailsSaved
                  ? boundedDetail(v.degree, sourcingProfileMaximumDegreeLength)
                      .value
                  : null,
                degreeTruncated: richerDetailsSaved
                  ? boundedDetail(
                      v.degree,
                      sourcingProfileMaximumDegreeLength,
                      v.degreeTruncated,
                    ).truncated
                  : null,
                description: richerDetailsSaved
                  ? boundedDetail(
                      v.description,
                      sourcingProfileMaximumDescriptionLength,
                    ).value
                  : null,
                descriptionTruncated: richerDetailsSaved
                  ? boundedDetail(
                      v.description,
                      sourcingProfileMaximumDescriptionLength,
                      v.descriptionTruncated,
                    ).truncated
                  : null,
                name,
                location: richerDetailsSaved
                  ? boundedDetail(
                      v.location,
                      sourcingProfileMaximumEducationLocationLength,
                    ).value
                  : null,
                locationTruncated: richerDetailsSaved
                  ? boundedDetail(
                      v.location,
                      sourcingProfileMaximumEducationLocationLength,
                      v.locationTruncated,
                    ).truncated
                  : null,
                startDate: date(v.startDate),
                endDate: date(v.endDate),
              }),
            ];
      }),
  );
}

function boundedDetail(
  value: unknown,
  maximum: number,
  truncatedFlag?: unknown,
): Readonly<{ truncated: boolean | null; value: string | null }> {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximum
  ) {
    return Object.freeze({ truncated: null, value: null });
  }
  return Object.freeze({
    truncated: typeof truncatedFlag === "boolean" ? truncatedFlag : null,
    value: value.trim(),
  });
}

const unknownCollectionEvidence = Object.freeze({
  invalidWithinLimitCount: null,
  omittedByLimitCount: null,
  receivedCount: null,
});

function collectionEvidence(
  value: unknown,
  savedCount: number,
  limit: number,
): CandidateReviewCollectionEvidence {
  if (!record(value)) return unknownCollectionEvidence;
  const receivedCount = value.receivedCount;
  const omittedByLimitCount = value.omittedByLimitCount;
  const invalidWithinLimitCount = value.invalidWithinLimitCount;
  if (
    typeof receivedCount !== "number" ||
    !Number.isSafeInteger(receivedCount) ||
    receivedCount < 0 ||
    typeof omittedByLimitCount !== "number" ||
    !Number.isSafeInteger(omittedByLimitCount) ||
    omittedByLimitCount < 0 ||
    typeof invalidWithinLimitCount !== "number" ||
    !Number.isSafeInteger(invalidWithinLimitCount) ||
    invalidWithinLimitCount < 0
  ) {
    return unknownCollectionEvidence;
  }
  const retainedWindow = Math.min(receivedCount, limit);
  if (
    omittedByLimitCount !== Math.max(0, receivedCount - limit) ||
    invalidWithinLimitCount > retainedWindow ||
    retainedWindow - invalidWithinLimitCount !== savedCount
  ) {
    return unknownCollectionEvidence;
  }
  return Object.freeze({
    invalidWithinLimitCount,
    omittedByLimitCount,
    receivedCount,
  });
}
/** v3's own historical employment-entry limit. Kept as a literal, exactly
 * like `sourcingProfileV3MaximumEmploymentEntries` in
 * `packages/contracts/src/sourcing-profile.ts`, because a v3 row's stored
 * `omittedByLimitCount` was computed against 10 at write time -- re-checking
 * it against v4's wider 20 (S1, PRO-300) would read a genuinely-truncated v3
 * row's own evidence as contradictory and silently drop it to "unknown". */
const v3MaximumEmploymentEntries = 10;

/** v5 (PRO-481) stores a school's years as plain integers. They read at year
 * precision, the most the provider claims. */
function yearDate(value: unknown): PartialCalendarDate | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? date({ precision: "year", value: String(value) })
    : null;
}

/** Exa returns each entity whole, so v5 carries no collection evidence: what
 * was saved is everything that was received. */
function wholeCollectionEvidence(
  savedCount: number,
): CandidateReviewCollectionEvidence {
  return Object.freeze({
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount: savedCount,
  });
}

function decodeCandidateReviewProfileV5(
  value: Record<string, unknown>,
): CandidateReviewProfile | null {
  const fullName = text(value.fullName, 300);
  if (fullName === null) return null;
  const currentEmployment = positions(value.currentEmployment);
  const pastEmployment = positions(value.pastEmployment);
  const decodedSchools = schools(
    Array.isArray(value.schools)
      ? value.schools.filter(record).map((school) => ({
          ...school,
          endDate: yearDate(school.endYear),
          startDate: yearDate(school.startYear),
        }))
      : [],
    true,
  );
  return Object.freeze({
    fullName,
    headline: text(value.headline, 500),
    currentTitle: text(value.currentTitle, 300),
    currentCompanyName: text(value.currentCompanyName, 300),
    location: text(value.location, 300),
    photoUrl: https(value.photoUrl),
    linkedinUrl: linkedin(value.linkedinUrl),
    currentEmployment,
    pastEmployment,
    schools: decodedSchools,
    richerDetailsSaved: true,
    collectionEvidence: Object.freeze({
      currentEmployment: wholeCollectionEvidence(currentEmployment.length),
      pastEmployment: wholeCollectionEvidence(pastEmployment.length),
      schools: wholeCollectionEvidence(decodedSchools.length),
    }),
  });
}

export function decodeCandidateReviewProfile(
  schemaVersion: number,
  value: unknown,
): CandidateReviewProfile | null {
  if (
    (schemaVersion !== 1 &&
      schemaVersion !== 2 &&
      schemaVersion !== 3 &&
      schemaVersion !== 4 &&
      schemaVersion !== 5) ||
    !record(value)
  )
    return null;
  if (
    (schemaVersion === 3 || schemaVersion === 4 || schemaVersion === 5) &&
    value.schemaVersion !== schemaVersion
  ) {
    return null;
  }
  if (
    schemaVersion !== 3 &&
    schemaVersion !== 4 &&
    schemaVersion !== 5 &&
    (value.schemaVersion === 3 ||
      value.schemaVersion === 4 ||
      value.schemaVersion === 5)
  ) {
    return null;
  }
  if (schemaVersion === 5) return decodeCandidateReviewProfileV5(value);
  const fullName = text(value.fullName, 300);
  if (fullName === null) return null;
  const richerDetailsSaved = schemaVersion === 3 || schemaVersion === 4;
  // v4 (S1, PRO-300) widened the stored cap to
  // `sourcingProfileMaximumEmploymentEntries` (20); a v3 row's own evidence
  // was computed against its own historical 10.
  const employmentEntryLimit =
    schemaVersion === 4
      ? sourcingProfileMaximumEmploymentEntries
      : v3MaximumEmploymentEntries;
  const currentEmployment = positions(value.currentEmployment);
  const pastEmployment = positions(value.pastEmployment);
  const decodedSchools = schools(value.schools, richerDetailsSaved);
  const evidence = record(value.collectionEvidence)
    ? value.collectionEvidence
    : {};
  return Object.freeze({
    fullName,
    headline: text(value.headline, 500),
    currentTitle: text(value.currentTitle, 300),
    currentCompanyName: text(value.currentCompanyName, 300),
    location: text(value.location, 300),
    photoUrl: https(value.photoUrl),
    linkedinUrl: linkedin(value.linkedinUrl),
    currentEmployment,
    pastEmployment,
    schools: decodedSchools,
    richerDetailsSaved,
    collectionEvidence: Object.freeze({
      currentEmployment: richerDetailsSaved
        ? collectionEvidence(
            evidence.currentEmployment,
            currentEmployment.length,
            employmentEntryLimit,
          )
        : unknownCollectionEvidence,
      pastEmployment: richerDetailsSaved
        ? collectionEvidence(
            evidence.pastEmployment,
            pastEmployment.length,
            employmentEntryLimit,
          )
        : unknownCollectionEvidence,
      schools: richerDetailsSaved
        ? collectionEvidence(
            evidence.schools,
            decodedSchools.length,
            sourcingProfileMaximumSchoolEntries,
          )
        : unknownCollectionEvidence,
    }),
  });
}
