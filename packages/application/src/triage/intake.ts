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
  dispatchGeneration: number;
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
  dispatchGeneration: number;
  outcome: "accepted" | "already_accepted" | "not_found";
}>;

export interface ReplyIntakeStorePort {
  readonly acceptReplyHandoff: (
    command: AcceptReplyHandoffCommand,
  ) => Promise<AcceptReplyHandoffOutcome>;
}
