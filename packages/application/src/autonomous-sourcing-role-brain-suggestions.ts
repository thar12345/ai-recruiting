/**
 * PRO-650. When the Members keep disagreeing with the judge in the same way, a sweep
 * raises a Role Brain suggestion: a note on the Learnings screen that says which
 * must-have, or which reject quick pick, the Members keep arguing with. A Member reads
 * it and either dismisses it or marks it done after changing the Role Brain on the
 * Overview. The engine never writes the Role Brain, and no agent words a suggestion:
 * the screen builds its sentence from the kind, a count and the must-have text.
 *
 * The rule runs in PostgreSQL, where it reads the decisions, the judgements and the
 * Role Brain under locks, and the domain package holds the same rule for the vectors
 * both sides run. Nothing the sweep returns carries a person, a decision or a note:
 * it reports counts. The read carries the Member's note on a cited decision, for the
 * Members the screen is for, and nothing that names the person it was about.
 */

import {
  autonomousSourcingRoleBrainSuggestionResolutions,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingRoleBrainSuggestionKind,
  type AutonomousSourcingRoleBrainSuggestionRejectPick,
  type AutonomousSourcingRoleBrainSuggestionResolution,
  type AutonomousSourcingRoleBrainSuggestionStatus,
  type AutonomousSourcingVerdict,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

// ---------------------------------------------------------------------------
// Web: the suggestions of a Role, and dismissing or completing one
// ---------------------------------------------------------------------------

/** What a suggestion cites: what the Member decided and why, never who the person was. */
export type AutonomousSourcingRoleBrainSuggestionDecision = Readonly<{
  decisionId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  /** Member-typed free text; it can name people. Never sent to an agent. */
  note: string | null;
  decidedAt: Date;
  judgeVerdict: AutonomousSourcingVerdict | null;
  /** True when the person was a judge rejection drawn into the reject sample. */
  rejectSample: boolean;
  /** True when a later decision changed the Member's mind about the same result. */
  superseded: boolean;
}>;

export type AutonomousSourcingRoleBrainSuggestion = Readonly<{
  suggestionId: string;
  kind: AutonomousSourcingRoleBrainSuggestionKind;
  status: AutonomousSourcingRoleBrainSuggestionStatus;
  /** What a Dismiss or Mark done compares and sends back. */
  lockVersion: bigint;
  /**
   * True for a suggestion marked out_of_date, and for an open one the approved Role
   * Brain version has left behind, before the sweep marks it.
   */
  outOfDate: boolean;
  roleBrainVersionNumber: number;
  /** The must-have of the suggestion's own Role Brain version; null for the other kind. */
  mustHave: Readonly<{ stableKey: string; text: string }> | null;
  /** The reject quick pick the Members gave; null for the other kind. */
  quickPick: AutonomousSourcingRoleBrainSuggestionRejectPick | null;
  /** Every decision the suggestion cites. */
  evidenceCount: number;
  /** Of those, the ones no later decision replaced. */
  currentEvidenceCount: number;
  raisedAt: Date;
  resolvedAt: Date | null;
  /** The Member who dismissed it or marked it done; null otherwise. */
  resolvedByName: string | null;
  /** At most 20, newest first. */
  decisions: readonly AutonomousSourcingRoleBrainSuggestionDecision[];
}>;

export type AutonomousSourcingRoleBrainSuggestionsView = Readonly<{
  roleBrain: Readonly<{
    approvedVersionId: string | null;
    approvedVersionNumber: number | null;
    /** An edit waits for approval: no cycle starts until it is approved. */
    editPending: boolean;
  }>;
  /** The decisions that disagree in one way before a suggestion is raised. */
  threshold: number;
  open: readonly AutonomousSourcingRoleBrainSuggestion[];
  /** The ten newest that are no longer open. */
  recent: readonly AutonomousSourcingRoleBrainSuggestion[];
}>;

export type LoadAutonomousSourcingRoleBrainSuggestionsPortResult =
  | Readonly<{
      outcome: "loaded";
      view: AutonomousSourcingRoleBrainSuggestionsView;
    }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type ResolveAutonomousSourcingRoleBrainSuggestionCommand =
  AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      suggestionId: string;
      resolution: AutonomousSourcingRoleBrainSuggestionResolution;
      /** The lock version the Member read. */
      expectedLockVersion: bigint;
      idempotencyKey: string;
      correlationId: string;
    }>;

export type ResolveAutonomousSourcingRoleBrainSuggestionOutcome =
  | "resolved"
  | "replayed"
  | "already_resolved"
  | "stale"
  | "out_of_date"
  | "not_found"
  | "role_not_found"
  | "idempotency_conflict"
  | "actor_forbidden"
  | "invalid_request";

export type ResolveAutonomousSourcingRoleBrainSuggestionResult = Readonly<{
  outcome: ResolveAutonomousSourcingRoleBrainSuggestionOutcome;
  /** The suggestion's state after the call, or as a refusal found it. */
  status: AutonomousSourcingRoleBrainSuggestionStatus | null;
  /** The suggestion's lock version after the call, or as a refusal found it. */
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingRoleBrainSuggestionsPort {
  loadAutonomousSourcingRoleBrainSuggestions: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingRoleBrainSuggestionsPortResult>;
  /**
   * Closes an open suggestion as dismissed or done. A suggestion of another Role is
   * not found, and one the approved Role Brain version has left behind is closed as
   * out of date and the Member is told. It never writes the Role Brain.
   */
  resolveAutonomousSourcingRoleBrainSuggestion: (
    command: ResolveAutonomousSourcingRoleBrainSuggestionCommand,
  ) => Promise<ResolveAutonomousSourcingRoleBrainSuggestionResult>;
}

export async function loadAutonomousSourcingRoleBrainSuggestions(
  port: Pick<
    AutonomousSourcingRoleBrainSuggestionsPort,
    "loadAutonomousSourcingRoleBrainSuggestions"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingRoleBrainSuggestions(actor, roleId);
}

/**
 * A resolution that is neither dismissed nor done is refused here, before the
 * database is asked; the door refuses it too.
 */
export async function resolveAutonomousSourcingRoleBrainSuggestion(
  port: Pick<
    AutonomousSourcingRoleBrainSuggestionsPort,
    "resolveAutonomousSourcingRoleBrainSuggestion"
  >,
  command: ResolveAutonomousSourcingRoleBrainSuggestionCommand,
): Promise<ResolveAutonomousSourcingRoleBrainSuggestionResult> {
  if (
    !(
      autonomousSourcingRoleBrainSuggestionResolutions as readonly string[]
    ).includes(command.resolution)
  ) {
    return Object.freeze({
      lockVersion: null,
      outcome: "invalid_request" as const,
      status: null,
      wasReplayed: false,
    });
  }
  return port.resolveAutonomousSourcingRoleBrainSuggestion(command);
}

// ---------------------------------------------------------------------------
// Worker: the cron's sweep
// ---------------------------------------------------------------------------

/** What the sweep did for one Role it looked at. Counts and the Role only. */
export type RaisedAutonomousSourcingRoleBrainSuggestionsForRole = Readonly<{
  roleId: string;
  raisedCount: number;
  /** Decisions added to a suggestion that was already open. */
  evidenceAddedCount: number;
  outOfDateCount: number;
}>;

export interface AutonomousSourcingRoleBrainSuggestionsWorkerPort {
  /**
   * Looks at up to `batchSize` Roles that have something new to read. A Role another
   * session holds is left for the next call and is not in the answer.
   */
  raiseAutonomousSourcingRoleBrainSuggestions: (
    command: Readonly<{ batchSize: number; correlationId: string }>,
  ) => Promise<readonly RaisedAutonomousSourcingRoleBrainSuggestionsForRole[]>;
}

/** The most Roles one sweep looks at. */
export const autonomousSourcingRoleBrainSuggestionSweepBatch = 25;

/** What a sweep did, as counts only. */
export type RaiseAutonomousSourcingRoleBrainSuggestionsResult = Readonly<{
  /** Roles the sweep looked at. */
  rolesChecked: number;
  /** Suggestions opened. */
  raised: number;
  /** Decisions added to a suggestion that was already open. */
  evidenceAdded: number;
  /** Suggestions marked out of date because the approved version changed. */
  outOfDate: number;
}>;

/**
 * Looks at the Roles that have something new to read, once. Replaying a sweep raises
 * nothing twice: a decision is cited once per kind and subject, and a Role with nothing
 * new is not looked at. A throw from the door propagates, so the caller's retry runs
 * the sweep again from the decisions.
 */
export async function raiseAutonomousSourcingRoleBrainSuggestions(
  port: AutonomousSourcingRoleBrainSuggestionsWorkerPort,
  command: Readonly<{ correlationId: string; batchSize?: number }>,
): Promise<RaiseAutonomousSourcingRoleBrainSuggestionsResult> {
  const roles = await port.raiseAutonomousSourcingRoleBrainSuggestions({
    batchSize:
      command.batchSize ?? autonomousSourcingRoleBrainSuggestionSweepBatch,
    correlationId: command.correlationId,
  });
  let raised = 0;
  let evidenceAdded = 0;
  let outOfDate = 0;
  for (const role of roles) {
    raised += role.raisedCount;
    evidenceAdded += role.evidenceAddedCount;
    outOfDate += role.outOfDateCount;
  }
  return Object.freeze({
    evidenceAdded,
    outOfDate,
    raised,
    rolesChecked: roles.length,
  });
}
