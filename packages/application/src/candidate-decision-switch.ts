import type {
  CandidateReviewApprovalReason,
  CandidateReviewRejectionReasons,
} from "@provena/domain";
import type {
  CandidateApprovalReceipt,
  CandidateReviewActor,
  CandidateReviewDecisionCommand,
  CandidateReviewDecisionRefusal,
} from "./candidate-review.ts";

/**
 * PRO-527. Changing a decided candidate between rejected and approved.
 *
 * A switch is a new review action that supersedes the decision it replaces;
 * nothing stored earlier changes. The two commands take the decide commands'
 * reasons and criterion corrections, and are fenced to the review action the
 * Member saw as the current decision instead of to a result's disposition.
 * They are separate from the decide commands, and their refusals are separate
 * from `CandidateReviewDecisionRefusal`, so an agent tool that decides a
 * candidate can neither reach them nor be widened by them.
 */
export interface CandidateDecisionSwitchPort {
  switchReviewedCandidateToApproved(
    command: SwitchReviewedCandidateToApprovedCommand,
  ): Promise<SwitchReviewedCandidateToApprovedOutcome>;
  switchReviewedCandidateToRejected(
    command: SwitchReviewedCandidateToRejectedCommand,
  ): Promise<SwitchReviewedCandidateToRejectedOutcome>;
  loadCandidateDecisionSwitches(
    command: LoadCandidateDecisionSwitchesCommand,
  ): Promise<LoadCandidateDecisionSwitchesOutcome>;
}

export type CandidateDecisionSwitchCommand = Omit<
  CandidateReviewDecisionCommand,
  "expectedReviewDisposition"
> &
  Readonly<{
    /** The Candidacy's current decision, as the read named it. The door
     * refuses with `state_conflict` when another action superseded it since. */
    expectedReviewActionId: string;
  }>;

export type SwitchReviewedCandidateToApprovedCommand =
  CandidateDecisionSwitchCommand &
    Readonly<{ reason: CandidateReviewApprovalReason }>;
export type SwitchReviewedCandidateToRejectedCommand =
  CandidateDecisionSwitchCommand &
    Readonly<{
      /** PRO-518. A switch to rejected is a rejection, so it takes a
       * rejection's reasons: any number of distinct picks in pick order with
       * an optional note, or a custom reason when nothing was picked. */
      reason: CandidateReviewRejectionReasons;
    }>;

export type CandidateDecisionSwitchReceipt = CandidateApprovalReceipt &
  Readonly<{
    /** The review action the switch replaced. */
    supersededReviewActionId: string;
  }>;

/** The refusals of a switch to approved: the decide doors' own. */
export type CandidateDecisionSwitchToApprovedRefusal =
  CandidateReviewDecisionRefusal;
/** The refusals of a switch to rejected: the decide doors' own, the stale
 * Role Brain reason a rejection can cite, and a Candidacy that was published
 * (or moved later) and so can no longer be rejected. */
export type CandidateDecisionSwitchToRejectedRefusal =
  CandidateReviewDecisionRefusal | "candidate_published" | "reason_stale";

export type SwitchReviewedCandidateToApprovedOutcome =
  | Readonly<{
      outcome: "approved" | "replayed";
      receipt: CandidateDecisionSwitchReceipt;
    }>
  | Readonly<{ outcome: CandidateDecisionSwitchToApprovedRefusal }>;
export type SwitchReviewedCandidateToRejectedOutcome =
  | Readonly<{
      outcome: "rejected" | "replayed";
      receipt: CandidateDecisionSwitchReceipt;
    }>
  | Readonly<{ outcome: CandidateDecisionSwitchToRejectedRefusal }>;

export const candidateDecisionSwitchesMaximumResultIds = 100;

/** Why a decided result offers no switch. `candidate_changed` covers every
 * state the Member's view no longer matches. */
export const candidateDecisionSwitchUnavailableReasons = [
  "candidate_published",
  "run_superseded",
  "role_inactive",
  "role_brain_not_approved",
  "ineligible",
  "candidate_changed",
  "suppressed",
] as const;
export type CandidateDecisionSwitchUnavailableReason =
  (typeof candidateDecisionSwitchUnavailableReasons)[number];

export type CandidateDecisionSwitchRow = Readonly<{
  resultId: string;
  /** The Candidacy's current decision: the action to fence a switch to. */
  reviewActionId: string;
  action: "approve" | "reject";
  candidacyLockVersion: string;
  switchable: boolean;
  unavailableReason: CandidateDecisionSwitchUnavailableReason | null;
}>;

export type LoadCandidateDecisionSwitchesCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultIds: readonly string[];
  }>;
export type LoadCandidateDecisionSwitchesOutcome =
  | Readonly<{
      outcome: "loaded";
      rows: readonly CandidateDecisionSwitchRow[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export const switchReviewedCandidateToApproved = (
  port: CandidateDecisionSwitchPort,
  command: SwitchReviewedCandidateToApprovedCommand,
) => port.switchReviewedCandidateToApproved(command);
export const switchReviewedCandidateToRejected = (
  port: CandidateDecisionSwitchPort,
  command: SwitchReviewedCandidateToRejectedCommand,
) => port.switchReviewedCandidateToRejected(command);
export const loadCandidateDecisionSwitches = (
  port: CandidateDecisionSwitchPort,
  command: LoadCandidateDecisionSwitchesCommand,
) => port.loadCandidateDecisionSwitches(command);
