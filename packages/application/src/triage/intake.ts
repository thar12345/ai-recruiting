import type { ReplyClassificationState } from "@provena/domain";

import type { ReplyHandoffAcknowledgementOutcome } from "../sending/reply-handoff.ts";

/**
 * `private.accept_reply_handoff`. The worker passes the classifier gate from
 * its own configuration because the database cannot read it, and the gate
 * decides only whether a classification job is requested, never whether the
 * reply is accepted.
 */
export type AcceptReplyHandoffCommand = Readonly<{
  classifierEnabled: boolean;
  correlationId: string;
  /**
   * Null only from the due list, when no generation of the handoff was ever
   * published: the reply is still accepted, nothing is acknowledged, and a
   * failed handoff becomes a Triage task.
   */
  dispatchGeneration: number | null;
  messageId: string;
  now: Date;
}>;

/**
 * Acceptance and acknowledgement are separate facts. A redelivered older
 * generation is `already_accepted` for Triage and `stale_generation` for the
 * handoff, and both are recorded rather than collapsed into one outcome.
 *
 * `acknowledgement` answers exactly `dispatchGeneration`, which is echoed so
 * a caller never pairs the answer with a generation it observed elsewhere.
 * `classificationState` is null only when the reply was not found.
 */
export type AcceptReplyHandoffOutcome = Readonly<{
  acknowledgement: ReplyHandoffAcknowledgementOutcome;
  classificationState: ReplyClassificationState | null;
  dispatchGeneration: number | null;
  outcome: "accepted" | "already_accepted" | "not_found";
}>;

export interface ReplyIntakeStorePort {
  readonly acceptReplyHandoff: (
    command: AcceptReplyHandoffCommand,
  ) => Promise<AcceptReplyHandoffOutcome>;
}

/**
 * `private.list_reply_handoffs_due_for_triage`: the handoffs no delivery
 * reached. A pending handoff is due only once Sending's recovery would
 * redeliver it; a failed one always is. Least recently attempted first. The
 * worker accepts each row with `acceptReplyHandoff` in its own transaction, so
 * no transaction locks more than one reply's candidacy.
 */
export type ListReplyHandoffsDueForTriageQuery = Readonly<{
  /** Between 1 and 50. */
  limit: number;
  now: Date;
}>;

/** `dispatchGeneration` is the highest published one, or null when none was. */
export type ReplyHandoffDueForTriage = Readonly<{
  dispatchGeneration: number | null;
  messageId: string;
}>;

export interface ReplyHandoffDuePort {
  readonly listReplyHandoffsDueForTriage: (
    query: ListReplyHandoffsDueForTriageQuery,
  ) => Promise<readonly ReplyHandoffDueForTriage[]>;
}
