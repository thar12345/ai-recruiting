import {
  evaluateCandidateTransition,
  type CandidatePipelineState,
  type CandidateTransitionActor,
  type CandidateTransitionError,
} from "@provena/domain";

export type TransitionCandidateCommand = Readonly<{
  actor: CandidateTransitionActor;
  candidacyId: string;
  /** The event this transition was caused by, when one is known. */
  causationId: string | null;
  /** Ties this transition to the request or job run that produced it. */
  correlationId: string | null;
  /**
   * The state the caller believes the candidacy is in. Operator actions pass
   * the state their screen rendered so an impossible move is refused before a
   * round trip; provider ingestion passes null and lets the database decide.
   */
  expectedFrom: CandidatePipelineState | null;
  /**
   * The version the caller believes it is moving from. Null skips the
   * optimistic check, which is what retried provider work needs.
   */
  expectedLockVersion: bigint | null;
  occurredAt: Date | null;
  reason: string | null;
  sourceId: string | null;
  sourceType: string;
  to: CandidatePipelineState;
}>;

export type RecordedCandidateTransition = Readonly<{
  candidacyId: string;
  from: CandidatePipelineState | null;
  lockVersion: bigint;
  occurredAt: Date;
  sequenceNumber: bigint;
  stateEventId: string;
  to: CandidatePipelineState;
}>;

export type CandidateTransitionPortResult =
  | Readonly<{
      outcome: "already_applied" | "transitioned";
      transition: RecordedCandidateTransition;
    }>
  | Readonly<{
      outcome:
        | "conflict"
        | "illegal_transition"
        | "not_found"
        | "reason_required"
        | "source_conflict"
        | "source_required";
    }>;

export interface CandidatePipelinePort {
  readonly recordTransition: (
    command: TransitionCandidateCommand,
  ) => Promise<CandidateTransitionPortResult>;
}

export type CandidateNotFound = Readonly<{
  code: "candidate_not_found";
  kind: "not_found";
}>;

export type CandidateVersionConflict = Readonly<{
  code: "candidate_version_conflict";
  kind: "conflict";
}>;

/**
 * The same source already drove this transition on a different candidacy. That
 * is a caller defect rather than a race, so it never resolves by retrying.
 */
export type CandidateTransitionSourceConflict = Readonly<{
  code: "candidate_transition_source_conflict";
  kind: "conflict";
}>;

export type TransitionCandidateResult =
  | Readonly<{
      ok: true;
      outcome: "already_applied" | "transitioned";
      transition: RecordedCandidateTransition;
    }>
  | Readonly<{
      error:
        | CandidateNotFound
        | CandidateTransitionError
        | CandidateTransitionSourceConflict
        | CandidateVersionConflict;
      ok: false;
    }>;

const candidateNotFound = Object.freeze({
  code: "candidate_not_found",
  kind: "not_found",
} as const satisfies CandidateNotFound);

const candidateVersionConflict = Object.freeze({
  code: "candidate_version_conflict",
  kind: "conflict",
} as const satisfies CandidateVersionConflict);

const candidateTransitionSourceConflict = Object.freeze({
  code: "candidate_transition_source_conflict",
  kind: "conflict",
} as const satisfies CandidateTransitionSourceConflict);

const illegalCandidateTransition = Object.freeze({
  code: "illegal_candidate_transition",
  kind: "validation",
} as const satisfies CandidateTransitionError);

const candidateTransitionReasonRequired = Object.freeze({
  code: "candidate_transition_reason_required",
  kind: "validation",
} as const satisfies CandidateTransitionError);

const candidateTransitionSourceRequired = Object.freeze({
  code: "candidate_transition_source_required",
  kind: "validation",
} as const satisfies CandidateTransitionError);

/**
 * Move one candidate through the pipeline. This is the only use case that
 * changes a candidate's state; every screen, webhook, and background job goes
 * through it so the event log stays the complete record of what happened.
 *
 * A caller that must also cause an external effect appends its outbox row in
 * the same database transaction as the port call.
 */
export async function transitionCandidate(
  pipeline: CandidatePipelinePort,
  command: TransitionCandidateCommand,
): Promise<TransitionCandidateResult> {
  if (command.expectedFrom !== null) {
    const evaluated = evaluateCandidateTransition({
      actor: command.actor,
      from: command.expectedFrom,
      reason: command.reason,
      sourceId: command.sourceId,
      sourceType: command.sourceType,
      to: command.to,
    });
    if (!evaluated.ok) {
      return Object.freeze({ error: evaluated.error, ok: false });
    }
  }

  const result = await pipeline.recordTransition(command);
  switch (result.outcome) {
    case "transitioned":
    case "already_applied":
      return Object.freeze({
        ok: true,
        outcome: result.outcome,
        transition: result.transition,
      });
    case "not_found":
      return Object.freeze({ error: candidateNotFound, ok: false });
    case "conflict":
      return Object.freeze({ error: candidateVersionConflict, ok: false });
    case "source_conflict":
      return Object.freeze({
        error: candidateTransitionSourceConflict,
        ok: false,
      });
    case "illegal_transition":
      return Object.freeze({ error: illegalCandidateTransition, ok: false });
    case "reason_required":
      return Object.freeze({
        error: candidateTransitionReasonRequired,
        ok: false,
      });
    case "source_required":
      return Object.freeze({
        error: candidateTransitionSourceRequired,
        ok: false,
      });
  }
}
