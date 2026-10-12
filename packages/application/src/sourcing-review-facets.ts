import type { CriterionVerdictCorrection } from "@provena/contracts";
import type { CandidateReviewStandardReasonCode } from "@provena/domain";
import {
  decodeCandidateReviewProfile,
  type CandidateReviewActor,
  type CandidateReviewProfile,
} from "./candidate-review.ts";

export { decodeCandidateReviewProfile };

export const sourcingReviewFacetsMaximumResultIds = 100;

export const sourcingReviewUnavailableReasons = [
  "already_decided",
  "role_inactive",
  "role_brain_not_approved",
  "ineligible",
  "candidate_changed",
  "suppressed",
  "run_superseded",
] as const;
export type SourcingReviewUnavailableReason =
  (typeof sourcingReviewUnavailableReasons)[number];

export const sourcingReviewDispositions = [
  "pending",
  "approved",
  "rejected",
  "skipped",
  "not_reviewable",
] as const;
export type SourcingReviewDisposition =
  (typeof sourcingReviewDispositions)[number];

export type SourcingReviewFacetsCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultIds: readonly string[];
    includeProfiles: boolean;
    /** PRO-347. Ask for each row's judged criteria and the corrections stored
     * with its decision. */
    includeCriteria: boolean;
  }>;

export type SourcingReviewFacetsDecision = Readonly<{
  action: "approve" | "reject";
  actorMemberId: string;
  actorDisplayName: string | null;
  occurredAt: Date;
  feedback: Readonly<{
    sourceKind: "standard" | "brain" | "custom" | "approval";
    sourceText: string;
    note: string | null;
  }> | null;
}>;

export const sourcingReviewCriterionOutcomes = [
  "matched",
  "partial",
  "missed",
  "unknown",
  "not_applicable",
] as const;
export type SourcingReviewCriterionOutcome =
  (typeof sourcingReviewCriterionOutcomes)[number];

/** PRO-347. One judged criterion of a row's stored evaluation, with the
 * correction a Member stored against it with the row's decision, if any.
 * `requirementId` is the checklist requirement a requirement-role criterion
 * answers and null for a ranking preference. */
export type SourcingReviewFacetsCriterion = Readonly<{
  criterionEvaluationId: string;
  strategyCriterionId: string;
  requirementId: string | null;
  role: "requirement" | "preference";
  judgeOutcome: SourcingReviewCriterionOutcome;
  correction: Readonly<{
    humanVerdict: CriterionVerdictCorrection["humanVerdict"];
    note: string | null;
    actorMemberId: string;
    occurredAt: Date;
  }> | null;
}>;

export type SourcingReviewFacetsProfile =
  | Readonly<{
      status: "loaded";
      schemaVersion: number;
      profile: CandidateReviewProfile;
    }>
  | Readonly<{ status: "unsupported_profile" }>;

export type SourcingReviewFacetsRow = Readonly<{
  resultId: string;
  candidacyId: string | null;
  profileSnapshotId: string;
  strategyVersionId: string;
  candidacyLockVersion: string | null;
  reviewDisposition: SourcingReviewDisposition;
  reviewable: boolean;
  unavailableReason: SourcingReviewUnavailableReason | null;
  decision: SourcingReviewFacetsDecision | null;
  /** Null when the command did not ask for profiles. */
  profile: SourcingReviewFacetsProfile | null;
  /** Null when the command did not ask for criteria. */
  criteria: readonly SourcingReviewFacetsCriterion[] | null;
}>;

export type SourcingReviewFacetsRejectionReasons = Readonly<{
  standardCatalogVersion: number;
  standards: readonly CandidateReviewStandardReasonCode[];
  brainVersionId: string | null;
  brain: readonly Readonly<{
    itemId: string;
    stableKey: string;
    text: string;
  }>[];
}>;

export type SourcingReviewFacetsRun = Readonly<{
  runId: string;
  runSuperseded: boolean;
  roleActive: boolean;
  roleBrainApproved: boolean;
  undecidedCount: number;
  approvedCount: number;
  rejectedCount: number;
  unavailableCount: number;
  readyCount: number;
  rejectionReasons: SourcingReviewFacetsRejectionReasons;
}>;

export type SourcingReviewFacetsOutcome =
  | Readonly<{
      outcome: "loaded";
      run: SourcingReviewFacetsRun;
      rows: readonly SourcingReviewFacetsRow[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export interface SourcingReviewFacetsPort {
  loadSourcingRunReviewFacets(
    command: SourcingReviewFacetsCommand,
  ): Promise<SourcingReviewFacetsOutcome>;
}

export const loadSourcingRunReviewFacets = (
  port: SourcingReviewFacetsPort,
  command: SourcingReviewFacetsCommand,
) => port.loadSourcingRunReviewFacets(command);
