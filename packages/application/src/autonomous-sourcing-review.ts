/**
 * PRO-636. The review of the autonomous sourcing queue, as the web side sees it:
 * the Role's queued results with the profile, verdict, reason and must-have
 * readings of each, and the commands that approve or reject one. An approval
 * opens a normal Ready pool candidacy marked as autonomously sourced after the
 * do-not-contact list and the pipeline are checked at the moment of the decision;
 * a rejection opens none. A decision is never edited, so a changed mind is a new
 * approval that names the rejection it replaces. A few of the people the judge
 * turned away are drawn into the queue when a cycle ends, so a person it got wrong
 * can be found; they are cards like the others, marked as drawn. Nothing here
 * sends anything.
 */

import type {
  AutonomousSourcingReviewReasonCode,
  AutonomousSourcingSeniorityFit,
  AutonomousSourcingTargetSourceGroup,
  RoleBrainSeniorityBand,
  RoleBrainSeniorityLevel,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";
import type { CandidateReviewProfile } from "./candidate-review.ts";
import type { SourcingCompensationPolicy } from "@provena/contracts";

export type AutonomousSourcingReviewVerdict = "strong" | "maybe" | "no";

export type AutonomousSourcingReviewReading = "met" | "not_met" | "cant_tell";

export type AutonomousSourcingReviewSourceGroup =
  AutonomousSourcingTargetSourceGroup;

export type AutonomousSourcingReviewDecision = "approved" | "rejected";

/** What the judge read about the person, as the card's face draws it. */
export type AutonomousSourcingReviewPerson = Readonly<{
  fullName: string;
  headline: string | null;
  currentTitle: string | null;
  currentCompanyName: string | null;
  location: string | null;
  /** An https URL, or null. */
  photoUrl: string | null;
  /** An https URL, or null. */
  linkedinUrl: string | null;
}>;

export type AutonomousSourcingReviewMustHave = Readonly<{
  stableKey: string;
  /** The Role Brain text of the judgement's own pinned version. */
  text: string;
  reading: AutonomousSourcingReviewReading;
  /** A quote of the profile; null when the judge could not tell. */
  evidence: string | null;
}>;

export type AutonomousSourcingReviewAntiPattern = Readonly<{
  stableKey: string;
  text: string;
  evidence: string;
}>;

/**
 * Where the judge placed the person against the seniority band of the Role Brain version it read.
 * `fit` is null for a judgement made before the band existed or under a version with none, and the
 * card then says nothing of level. `level` is the ladder level the person's current title states,
 * or null when it states none and the work dates decided. The band is the judgement's own, not the
 * Role's newest.
 */
export type AutonomousSourcingReviewSeniority = Readonly<{
  level: RoleBrainSeniorityLevel | null;
  fit: AutonomousSourcingSeniorityFit | null;
  band: RoleBrainSeniorityBand | null;
}>;

export type AutonomousSourcingReviewCard = Readonly<{
  compensationPolicy?: SourcingCompensationPolicy | null;
  resultId: string;
  /** The cycle that judged the result. */
  cycleNumber: number;
  judgedAt: Date;
  /** Null until a Member first had the card in front of them. */
  shownAt: Date | null;
  verdict: AutonomousSourcingReviewVerdict;
  /**
   * True for a person the judge turned away, drawn into the reviewer sample when
   * the cycle ended. The verdict of such a card is `no`, and only such a card has it.
   */
  rejectSample: boolean;
  /** One sentence, as the judge wrote it. */
  reason: string;
  person: AutonomousSourcingReviewPerson;
  seniority: AutonomousSourcingReviewSeniority;
  mustHaves: readonly AutonomousSourcingReviewMustHave[];
  antiPatterns: readonly AutonomousSourcingReviewAntiPattern[];
  /** The company whose search found the person. */
  company: Readonly<{
    targetCompanyId: string;
    name: string;
    domain: string | null;
    sourceGroup: AutonomousSourcingReviewSourceGroup;
  }>;
  search: Readonly<{ searchId: string; personaVersionId: string }>;
}>;

export type AutonomousSourcingReviewSummary = Readonly<{
  aboveBudgetCount?: number;
  /** Cards that wait, counting any the list was cut before. */
  waitingCount: number;
  strongCount: number;
  maybeCount: number;
  /** Drawn judge rejections among the waiting cards, listed after the others. */
  rejectSampleCount: number;
  /** Queued people left out because they are on the do-not-contact list now. */
  suppressedCount: number;
  /** Queued people left out because they are in the pipeline already. */
  inPipelineCount: number;
  /** True when more cards wait than the list holds. */
  truncated: boolean;
}>;

export type AutonomousSourcingReviewDecided = Readonly<{
  decisionId: string;
  resultId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  note: string | null;
  decidedAt: Date;
  decidedByName: string;
  fullName: string;
  /** The candidacy an approval opened. */
  candidacyId: string | null;
  /** True when the decision was on a person the judge turned away. */
  rejectSample: boolean;
  /** True for a rejection that can still be approved. */
  canApprove: boolean;
}>;

export type AutonomousSourcingReviewQueue = Readonly<{
  summary: AutonomousSourcingReviewSummary;
  cards: readonly AutonomousSourcingReviewCard[];
  decided: readonly AutonomousSourcingReviewDecided[];
}>;

export type LoadAutonomousSourcingReviewQueuePortResult =
  | Readonly<{ outcome: "loaded"; queue: AutonomousSourcingReviewQueue }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type LoadAutonomousSourcingResultProfilePortResult =
  | Readonly<{
      outcome: "loaded";
      profile: CandidateReviewProfile;
      profileSchemaVersion: number;
    }>
  /** The snapshot was saved by a build this one cannot read. */
  | Readonly<{ outcome: "unsupported_profile" }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "not_found" | "suppressed" | "profile_redacted";
    }>;

export type RecordAutonomousSourcingResultShownPortResult =
  | Readonly<{
      outcome: "recorded" | "already_recorded";
      shownAt: Date;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "not_found" | "not_reviewable";
    }>;

type ReviewCommandFields = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    resultId: string;
    quickPicks: readonly AutonomousSourcingReviewReasonCode[];
    /** At most 2,000 characters. */
    note: string | null;
    /** How long the card was in front of the Member, 0 to one hour. */
    dwellMs: number | null;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type ApproveAutonomousSourcingResultCommand = ReviewCommandFields &
  Readonly<{
    /** The rejection this approval replaces; null for a result nobody decided. */
    expectedDecisionId: string | null;
  }>;

export type RejectAutonomousSourcingResultCommand = ReviewCommandFields;

export type ApproveAutonomousSourcingResultOutcome =
  | "approved"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "idempotency_conflict"
  | "not_found"
  | "role_inactive"
  | "note_too_long"
  | "reason_invalid"
  | "reason_required"
  | "state_conflict"
  | "already_approved"
  | "not_reviewable"
  | "suppressed"
  | "already_in_pipeline";

export type ApproveAutonomousSourcingResultResult = Readonly<{
  outcome: ApproveAutonomousSourcingResultOutcome;
  /** Set for `approved` and `replayed` only. */
  decisionId: string | null;
  /** The candidacy the approval opened; set for `approved` and `replayed` only. */
  candidacyId: string | null;
  wasReplayed: boolean;
}>;

export type RejectAutonomousSourcingResultOutcome =
  | "rejected"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "idempotency_conflict"
  | "not_found"
  | "role_inactive"
  | "note_too_long"
  | "reason_invalid"
  | "reason_required"
  | "already_decided"
  | "not_reviewable";

export type RejectAutonomousSourcingResultResult = Readonly<{
  outcome: RejectAutonomousSourcingResultOutcome;
  /** Set for `rejected` and `replayed` only. */
  decisionId: string | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingReviewPort {
  /**
   * The Role's waiting results, strong first, then maybe, then the judge
   * rejections drawn into the reviewer sample, with the people left out and
   * counted when they are suppressed or in the pipeline now, and the last twenty
   * current decisions. Read live; writes nothing.
   */
  loadAutonomousSourcingReviewQueue: (
    actor: AutonomousSourcingActor,
    roleId: string,
    includeAboveBudget?: boolean,
  ) => Promise<LoadAutonomousSourcingReviewQueuePortResult>;
  /** The saved profile behind one reviewable or decided result. */
  loadAutonomousSourcingResultProfile: (
    actor: AutonomousSourcingActor,
    roleId: string,
    resultId: string,
  ) => Promise<LoadAutonomousSourcingResultProfilePortResult>;
  /** Marks the first time a Member had the card in front of them; set once. */
  recordAutonomousSourcingResultShown: (
    actor: AutonomousSourcingActor,
    roleId: string,
    resultId: string,
  ) => Promise<RecordAutonomousSourcingResultShownPortResult>;
  /**
   * Approves a waiting result, or a rejected one the command names, into the
   * Ready pool in one transaction. Refused, with nothing written, when the person
   * is on the do-not-contact list or in the pipeline at that moment. It sends
   * nothing and writes no campaign, membership or outbox row.
   */
  approveAutonomousSourcingResult: (
    command: ApproveAutonomousSourcingResultCommand,
  ) => Promise<ApproveAutonomousSourcingResultResult>;
  /** Rejects a waiting result. Needs a quick pick or a note; opens no candidacy. */
  rejectAutonomousSourcingResult: (
    command: RejectAutonomousSourcingResultCommand,
  ) => Promise<RejectAutonomousSourcingResultResult>;
}

export async function loadAutonomousSourcingReviewQueue(
  port: Pick<AutonomousSourcingReviewPort, "loadAutonomousSourcingReviewQueue">,
  actor: AutonomousSourcingActor,
  roleId: string,
  includeAboveBudget?: boolean,
) {
  return includeAboveBudget === undefined
    ? port.loadAutonomousSourcingReviewQueue(actor, roleId)
    : port.loadAutonomousSourcingReviewQueue(actor, roleId, includeAboveBudget);
}

export async function loadAutonomousSourcingResultProfile(
  port: Pick<
    AutonomousSourcingReviewPort,
    "loadAutonomousSourcingResultProfile"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
  resultId: string,
) {
  return port.loadAutonomousSourcingResultProfile(actor, roleId, resultId);
}

export async function recordAutonomousSourcingResultShown(
  port: Pick<
    AutonomousSourcingReviewPort,
    "recordAutonomousSourcingResultShown"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
  resultId: string,
) {
  return port.recordAutonomousSourcingResultShown(actor, roleId, resultId);
}

export async function approveAutonomousSourcingResult(
  port: Pick<AutonomousSourcingReviewPort, "approveAutonomousSourcingResult">,
  command: ApproveAutonomousSourcingResultCommand,
) {
  return port.approveAutonomousSourcingResult(command);
}

export async function rejectAutonomousSourcingResult(
  port: Pick<AutonomousSourcingReviewPort, "rejectAutonomousSourcingResult">,
  command: RejectAutonomousSourcingResultCommand,
) {
  return port.rejectAutonomousSourcingResult(command);
}
