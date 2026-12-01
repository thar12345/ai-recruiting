import {
  validateAutonomousSourcingOneClickReasons,
  type AutonomousSourcingDecideOutcome,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewQueueSort,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingUndoOutcome,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";

/**
 * A Member decides a card of a Role of the persona mode in one call, and can take the decision back
 * while the policy's window is open. An approval needs no reason, a rejection exactly one. The
 * decision records what was on screen: the judgement, the willingness read (if any) and the sort of
 * the queue. An undo is a new row that supersedes the decision, so nothing is erased; an undone
 * approval closes its candidacy through the pipeline's own transition, only while nothing was
 * published, drafted or sent. Nothing here sends anything and no gate guards it: a Role reaches
 * the persona mode through the move that is gated.
 */

export type DecideAutonomousSourcingResultCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    resultId: string;
    decision: AutonomousSourcingReviewDecision;
    /** The result's newest judged judgement, the one the card on screen shows. */
    judgementId: string;
    /** The willingness read the card showed, or null when it showed none. */
    willingnessReadId: string | null;
    /** The sort the queue was in, or null when the client did not say. */
    queueSort: AutonomousSourcingReviewQueueSort | null;
    quickPicks: readonly AutonomousSourcingReviewReasonCode[];
    /** At most 2,000 characters. */
    note: string | null;
    /** How long the card was in front of the Member, 0 to one hour. */
    dwellMs: number | null;
    idempotencyKey: string;
    correlationId: string;
  }>;

/**
 * The decision id is the new decision, or for `already_decided` the one that holds the result. The
 * candidacy is the one an approval opened or reopened. A repeat of a finished request returns its
 * first outcome with `wasReplayed` set.
 */
export type DecideAutonomousSourcingResultResult = Readonly<{
  outcome: AutonomousSourcingDecideOutcome;
  decisionId: string | null;
  candidacyId: string | null;
  wasReplayed: boolean;
}>;

export type UndoAutonomousSourcingReviewDecisionCommand =
  AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      /** The decision to take back, which must be the one that holds its result now. */
      decisionId: string;
      idempotencyKey: string;
      correlationId: string;
    }>;

export type UndoAutonomousSourcingReviewDecisionResult = Readonly<{
  outcome: AutonomousSourcingUndoOutcome;
  undoDecisionId: string | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingReviewDecisionPort {
  /** Decides a card. A refusal is an answer, stored under the key, and writes no decision. */
  decideAutonomousSourcingResult: (
    command: DecideAutonomousSourcingResultCommand,
  ) => Promise<DecideAutonomousSourcingResultResult>;
  /** Takes a decision back. Web only. */
  undoAutonomousSourcingReviewDecision: (
    command: UndoAutonomousSourcingReviewDecisionCommand,
  ) => Promise<UndoAutonomousSourcingReviewDecisionResult>;
}

/**
 * Applies the reason rules the door applies, in the same order, so a form the Member can fix is
 * refused without a round trip, then decides.
 */
export async function decideAutonomousSourcingResult(
  port: Pick<
    AutonomousSourcingReviewDecisionPort,
    "decideAutonomousSourcingResult"
  >,
  command: DecideAutonomousSourcingResultCommand,
): Promise<DecideAutonomousSourcingResultResult> {
  const reasons = validateAutonomousSourcingOneClickReasons({
    decision: command.decision,
    note: command.note,
    picks: command.quickPicks,
  });
  if (reasons !== "ok") {
    return {
      candidacyId: null,
      decisionId: null,
      outcome: reasons,
      wasReplayed: false,
    };
  }
  return port.decideAutonomousSourcingResult(command);
}

export async function undoAutonomousSourcingReviewDecision(
  port: Pick<
    AutonomousSourcingReviewDecisionPort,
    "undoAutonomousSourcingReviewDecision"
  >,
  command: UndoAutonomousSourcingReviewDecisionCommand,
): Promise<UndoAutonomousSourcingReviewDecisionResult> {
  return port.undoAutonomousSourcingReviewDecision(command);
}
