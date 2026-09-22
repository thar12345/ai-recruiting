import {
  normalizeSuppressionLinkedInUrl,
  partialDateDayBounds,
} from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";
import type {
  CandidateReviewRejectionReason,
  CandidateReviewStandardReasonCode,
} from "@provena/domain";
import {
  sourcingSignalScoresSchema,
  type SourcingSignalScores,
} from "@provena/contracts";

export type CandidateReviewActor = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
}>;
export type CandidateReviewCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultId: string | null;
    pass?: CandidateReviewPass;
    afterResultId?: string | null;
  }>;
export type CandidateReviewPass = "pending" | "skipped";
export type CandidateReviewQueue = Readonly<{
  runId: string;
  runNumber: number;
  runStatus: string;
  strategyVersionId: string;
  storedCount: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  skippedCount: number;
  unavailableCount: number;
  readyCount: number;
  pass: CandidateReviewPass;
  afterResultId: string | null;
  recoveryAfterResultId: string | null;
  selectedResultId: string | null;
  selectedReviewable: boolean;
  selectedPosition: number | null;
  previousResultId: string | null;
  nextResultId: string | null;
}>;
export type CandidateReviewQueueOutcome =
  | Readonly<{
      outcome:
        | "loaded"
        | "empty_run"
        | "no_reviewable_candidates"
        | "no_pending_candidates"
        | "selected_not_reviewable"
        | "pass_exhausted"
        | "run_not_finished";
      queue: CandidateReviewQueue;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "result_not_found"
        | "cursor_not_found"
        | "invalid_request";
    }>;

export type CandidateReviewPosition = Readonly<{
  employerName: string | null;
  title: string | null;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
}>;
export type CandidateReviewSchool = Readonly<{
  name: string;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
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
}>;
export type CandidateReviewCriterion = Readonly<{
  criterionId: string;
  label: string;
  outcome: string;
  scoreContribution: number;
  explanation: string;
  evidence: unknown;
}>;
export type CandidateReviewDetail = Readonly<{
  resultId: string;
  runId: string;
  runNumber: number;
  strategyVersionId: string;
  strategyVersionNumber: number;
  profileSnapshotId: string;
  candidacyId: string | null;
  pipelineState: string | null;
  candidacyLockVersion: string | null;
  reviewDisposition: string;
  approvalAvailability: Readonly<{
    available: boolean;
    reason:
      | "already_decided"
      | "role_inactive"
      | "role_brain_not_approved"
      | "ineligible"
      | "candidate_changed"
      | "suppressed"
      | null;
  }>;
  rejectionReasons: Readonly<{
    standardCatalogVersion: number;
    standards: readonly CandidateReviewStandardReasonCode[];
    brainVersionId: string | null;
    brain: readonly Readonly<{
      itemId: string;
      stableKey: string;
      text: string;
    }>[];
  }>;
  decision: null | Readonly<{
    id: string;
    action: "approve" | "reject";
    actorMemberId: string;
    occurredAt: Date;
    feedback: null | Readonly<{
      id: string;
      sourceKind: "standard" | "brain" | "custom";
      sourceCode: string | null;
      sourceCatalogVersion: number | null;
      sourceItemId: string | null;
      sourceVersionId: string | null;
      sourceStableKey: string | null;
      sourceText: string;
      note: string | null;
    }>;
  }>;
  latestSkip: null | Readonly<{
    id: string;
    actorMemberId: string;
    occurredAt: Date;
  }>;
  profileSchemaVersion: number;
  profile: CandidateReviewProfile;
  observedAt: Date;
  matchScore: number | null;
  signalScores: SourcingSignalScores;
  evaluation: null | Readonly<{
    id: string;
    score: number;
    tier: number;
    rankingReason: string;
    criteria: readonly CandidateReviewCriterion[];
  }>;
}>;
export type CandidateReviewDetailOutcome =
  | Readonly<{ outcome: "loaded"; detail: CandidateReviewDetail }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "not_found"
        | "inconsistent_evidence"
        | "unsupported_profile";
    }>;

export interface CandidateReviewPort {
  loadCandidateReviewQueue(
    command: CandidateReviewCommand,
  ): Promise<CandidateReviewQueueOutcome>;
  loadCandidateReviewDetail(
    command: CandidateReviewCommand & Readonly<{ resultId: string }>,
  ): Promise<CandidateReviewDetailOutcome>;
  approveReviewedCandidate(
    command: ApproveReviewedCandidateCommand,
  ): Promise<ApproveReviewedCandidateOutcome>;
  rejectReviewedCandidate(
    command: RejectReviewedCandidateCommand,
  ): Promise<RejectReviewedCandidateOutcome>;
  skipReviewedCandidate(
    command: SkipReviewedCandidateCommand,
  ): Promise<SkipReviewedCandidateOutcome>;
  loadUnfinishedCandidateReviewRuns(
    command: LoadUnfinishedCandidateReviewRunsCommand,
  ): Promise<LoadUnfinishedCandidateReviewRunsOutcome>;
}

export type ApproveReviewedCandidateCommand = CandidateReviewActor &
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
}>;
export type ApproveReviewedCandidateOutcome =
  | Readonly<{
      outcome: "approved" | "replayed";
      receipt: CandidateApprovalReceipt;
    }>
  | Readonly<{
      outcome:
        | "invalid_request"
        | "actor_forbidden"
        | "not_found"
        | "idempotency_conflict"
        | "role_inactive"
        | "role_brain_not_approved"
        | "run_not_finished"
        | "evidence_conflict"
        | "state_conflict"
        | "ineligible"
        | "suppressed";
    }>;
export type RejectReviewedCandidateCommand = Omit<
  ApproveReviewedCandidateCommand,
  never
> &
  Readonly<{ reason: CandidateReviewRejectionReason }>;
export type CandidateRejectionReceipt = CandidateApprovalReceipt &
  Readonly<{ feedbackEventId: string }>;
export type RejectReviewedCandidateOutcome =
  | Readonly<{
      outcome: "rejected" | "replayed";
      receipt: CandidateRejectionReceipt;
    }>
  | Readonly<{
      outcome:
        | ApproveReviewedCandidateOutcome["outcome"]
        | "reason_required"
        | "reason_invalid"
        | "reason_too_long"
        | "reason_stale";
    }>;
export type SkipReviewedCandidateCommand = ApproveReviewedCandidateCommand;
export type CandidateSkipReceipt = Omit<
  CandidateApprovalReceipt,
  "stateEventId"
>;
export type SkipReviewedCandidateOutcome =
  | Readonly<{
      outcome: "skipped" | "replayed";
      receipt: CandidateSkipReceipt;
    }>
  | Readonly<{
      outcome: Exclude<
        ApproveReviewedCandidateOutcome["outcome"],
        "approved" | "replayed"
      >;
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
  entryPass: CandidateReviewPass;
  entryResultId: string;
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
export const skipReviewedCandidate = (
  port: CandidateReviewPort,
  command: SkipReviewedCandidateCommand,
) => port.skipReviewedCandidate(command);
export const loadUnfinishedCandidateReviewRuns = (
  port: CandidateReviewPort,
  command: LoadUnfinishedCandidateReviewRunsCommand,
) => port.loadUnfinishedCandidateReviewRuns(command);

export const loadCandidateReviewQueue = (
  port: CandidateReviewPort,
  command: CandidateReviewCommand,
) => port.loadCandidateReviewQueue(command);
export const loadCandidateReviewDetail = (
  port: CandidateReviewPort,
  command: CandidateReviewCommand & Readonly<{ resultId: string }>,
) => port.loadCandidateReviewDetail(command);

export function decodeCandidateReviewSignalScores(
  value: unknown,
): SourcingSignalScores | null {
  const parsed = sourcingSignalScoresSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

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
function positions(value: unknown): readonly CandidateReviewPosition[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(
    value
      .slice(0, 10)
      .filter(record)
      .map((v) =>
        Object.freeze({
          employerName: text(v.employerName, 300),
          title: text(v.title, 300),
          startDate: date(v.startDate),
          endDate: date(v.endDate),
        }),
      ),
  );
}
function schools(value: unknown): readonly CandidateReviewSchool[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(
    value
      .slice(0, 10)
      .filter(record)
      .flatMap((v) => {
        const name = text(v.name ?? v.school, 300);
        return name === null
          ? []
          : [
              Object.freeze({
                name,
                startDate: date(v.startDate),
                endDate: date(v.endDate),
              }),
            ];
      }),
  );
}
export function decodeCandidateReviewProfile(
  schemaVersion: number,
  value: unknown,
): CandidateReviewProfile | null {
  if ((schemaVersion !== 1 && schemaVersion !== 2) || !record(value))
    return null;
  const fullName = text(value.fullName, 300);
  if (fullName === null) return null;
  return Object.freeze({
    fullName,
    headline: text(value.headline, 500),
    currentTitle: text(value.currentTitle, 300),
    currentCompanyName: text(value.currentCompanyName, 300),
    location: text(value.location, 300),
    photoUrl: https(value.photoUrl),
    linkedinUrl: linkedin(value.linkedinUrl),
    currentEmployment: positions(value.currentEmployment),
    pastEmployment: positions(value.pastEmployment),
    schools: schools(value.schools),
  });
}
