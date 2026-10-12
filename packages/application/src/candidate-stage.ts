import type { CandidateStageTarget } from "@provena/domain";

export type CandidateStageActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * The states a candidacy can be in when the stage section lists it: the
 * introduction, each recorded stage, and the three final outcomes.
 */
export type CandidateStageState = "introduced" | CandidateStageTarget;

export type RecordCandidateStageCommand = CandidateStageActor &
  Readonly<{
    candidacyId: string;
    correlationId: string;
    /** The candidacy version the Member saw, as a base-10 string. */
    expectedLockVersion: string;
    idempotencyKey: string;
    /** When the stage happened, not when it was recorded. */
    occurredAt: Date;
    /** Optional note, at most 1000 characters; never copied to audit rows. */
    reason: string | null;
    toState: CandidateStageTarget;
  }>;

export type CandidateStageReceipt = Readonly<{
  candidacyId: string;
  fromState: CandidateStageState;
  occurredAt: Date;
  resultingLockVersion: string;
  stateEventId: string;
  toState: CandidateStageTarget;
}>;

export type RecordCandidateStageOutcome =
  | Readonly<{
      outcome: "recorded" | "replayed";
      receipt: CandidateStageReceipt;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "illegal_transition"
        | "invalid_request"
        | "not_found"
        | "role_inactive"
        | "state_conflict";
    }>;

export type LoadRoleCandidateStagesCommand = CandidateStageActor &
  Readonly<{ roleId: string }>;

export type RoleCandidateStage = Readonly<{
  candidacyId: string;
  currentState: CandidateStageState;
  fullName: string;
  lockVersion: string;
  stateEventId: string;
  stateSince: Date;
}>;

export type LoadRoleCandidateStagesOutcome =
  | Readonly<{
      candidacies: readonly RoleCandidateStage[];
      outcome: "loaded";
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export interface CandidateStagePort {
  loadRoleCandidateStages(
    command: LoadRoleCandidateStagesCommand,
  ): Promise<LoadRoleCandidateStagesOutcome>;
  recordCandidateStage(
    command: RecordCandidateStageCommand,
  ): Promise<RecordCandidateStageOutcome>;
}

export const recordCandidateStage = (
  port: CandidateStagePort,
  command: RecordCandidateStageCommand,
) => port.recordCandidateStage(command);

export const loadRoleCandidateStages = (
  port: CandidateStagePort,
  command: LoadRoleCandidateStagesCommand,
) => port.loadRoleCandidateStages(command);
