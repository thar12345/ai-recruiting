import {
  sourcingSampleLabelSchema,
  type SourcingSampleCriterionVerdict,
} from "@provena/contracts";
import {
  decodeCandidateReviewProfile,
  type CandidateReviewActor,
  type CandidateReviewProfile,
} from "./candidate-review.ts";

export { decodeCandidateReviewProfile };

/**
 * PRO-351. Calibration labelling of the random samples PRO-350 draws. A label
 * is a Member's own judgement of a sampled profile, kept as training data: it
 * never creates a Candidacy or a state event and never changes a result.
 */

export const sourcingLabelQueueMaximumLimit = 25;

export type SourcingLabelQueueCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    /** Null lists the samples of every completed run of the Role. */
    runId: string | null;
    limit: number;
  }>;

export type SourcingLabelQueueCriterion = Readonly<{
  strategyCriterionId: string;
  role: "requirement" | "preference";
  requirementId: string | null;
  text: string;
}>;

export type SourcingLabelQueueProfile =
  | Readonly<{
      status: "loaded";
      schemaVersion: number;
      profile: CandidateReviewProfile;
    }>
  | Readonly<{ status: "unsupported_profile" }>;

/**
 * What a Member may see of a sample. It carries no band, sample kind, rank,
 * checklist evidence or judge verdict, so the label is unbiased by what the
 * pipeline decided.
 */
export type SourcingLabelQueueSample = Readonly<{
  sampleId: string;
  sourcingRunId: string;
  runNumber: number;
  profileSnapshotId: string;
  strategyVersionId: string;
  drawnAt: Date;
  fullName: string;
  headline: string | null;
  linkedinUrl: string | null;
  profile: SourcingLabelQueueProfile;
  criteria: readonly SourcingLabelQueueCriterion[];
}>;

export type SourcingLabelQueueSummary = Readonly<{
  roleId: string;
  runId: string | null;
  roleActive: boolean;
  roleBrainApproved: boolean;
  /** False when the Role is inactive or its Role Brain is not approved; no
   * sample is then listed. */
  labellable: boolean;
  sampleCount: number;
  labelledByYouCount: number;
  /** Samples whose profile snapshot has been redacted. */
  expiredCount: number;
  /** Samples withheld because their person is suppressed for the Company. */
  suppressedCount: number;
  /** Samples the Member can still label, before the limit. */
  remainingCount: number;
}>;

export type SourcingLabelQueueOutcome =
  | Readonly<{
      outcome: "loaded";
      queue: SourcingLabelQueueSummary;
      samples: readonly SourcingLabelQueueSample[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export type SourcingSampleLabelInput = Readonly<{
  sampleId: string;
  strategyVersionId: string;
  criterionVerdicts: readonly SourcingSampleCriterionVerdict[];
  overallWouldApprove: boolean;
  note: string | null;
}>;

export type LabelSourcingSampleCommand = CandidateReviewActor &
  SourcingSampleLabelInput &
  Readonly<{
    roleId: string;
    idempotencyKey: string;
    correlationId: string;
  }>;

export const labelSourcingSampleRefusals = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "role_brain_not_approved",
  "sample_not_found",
  "suppressed",
  "profile_redacted",
  "idempotency_conflict",
  "already_labelled",
  "criteria_mismatch",
] as const;
export type LabelSourcingSampleRefusal =
  (typeof labelSourcingSampleRefusals)[number];

export type SourcingSampleLabelReceipt = Readonly<{
  labelCount: number;
  labelledAt: Date;
  wasReplayed: boolean;
}>;

export type LabelSourcingSampleOutcome =
  | Readonly<{ outcome: "labelled"; receipt: SourcingSampleLabelReceipt }>
  | Readonly<{ outcome: LabelSourcingSampleRefusal }>;

export interface SourcingLabelCalibrationPort {
  loadSourcingLabelQueue(
    command: SourcingLabelQueueCommand,
  ): Promise<SourcingLabelQueueOutcome>;
  labelSourcingSample(
    command: LabelSourcingSampleCommand,
  ): Promise<LabelSourcingSampleOutcome>;
}

/** Whether a label has the shape the database door accepts, so the adapter
 * can refuse a malformed one before it executes anything. */
export const isSourcingSampleLabelWellFormed = (
  label: SourcingSampleLabelInput,
): boolean =>
  sourcingSampleLabelSchema.safeParse({
    criterionVerdicts: label.criterionVerdicts,
    note: label.note,
    overallWouldApprove: label.overallWouldApprove,
    sampleId: label.sampleId,
    strategyVersionId: label.strategyVersionId,
  }).success;

export const loadSourcingLabelQueue = (
  port: SourcingLabelCalibrationPort,
  command: SourcingLabelQueueCommand,
) => port.loadSourcingLabelQueue(command);

export const labelSourcingSample = (
  port: SourcingLabelCalibrationPort,
  command: LabelSourcingSampleCommand,
) => port.labelSourcingSample(command);
