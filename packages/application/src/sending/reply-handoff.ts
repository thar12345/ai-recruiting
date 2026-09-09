/** Triage is the only capability allowed to accept a reply handoff. */
export interface ReplyHandoffAcknowledgementStorePort {
  readonly acknowledge: (
    command: Readonly<{
      dispatchGeneration: number;
      messageId: string;
      now: Date;
    }>,
  ) => Promise<ReplyHandoffAcknowledgementOutcome>;
}

export type ReplyHandoffAcknowledgementOutcome =
  "accepted" | "already_accepted" | "not_found" | "stale_generation";

export type AcknowledgeReplyHandoffResult =
  | Readonly<{ outcome: "accepted" }>
  | Readonly<{
      outcome: "refused";
      reasonCode:
        | "reply_handoff_already_accepted"
        | "reply_handoff_generation_stale"
        | "reply_handoff_not_found";
    }>;

/**
 * Accept Triage's answer to one exact durable outbox generation.
 *
 * The database is the authority. A caller's newer observation cannot reject a
 * prior generation delivered before recovery minted its successor.
 */
export async function acknowledgeReplyHandoff(
  ports: Readonly<{ store: ReplyHandoffAcknowledgementStorePort }>,
  command: Readonly<{
    dispatchGeneration: number;
    messageId: string;
    now: Date;
    observed: Readonly<{
      currentGeneration: number;
      state: "accepted" | "failed" | "pending";
    }> | null;
  }>,
): Promise<AcknowledgeReplyHandoffResult> {
  if (command.observed?.state === "accepted") {
    return Object.freeze({
      outcome: "refused",
      reasonCode: "reply_handoff_already_accepted",
    });
  }

  const outcome = await ports.store.acknowledge({
    dispatchGeneration: command.dispatchGeneration,
    messageId: command.messageId,
    now: command.now,
  });

  switch (outcome) {
    case "accepted":
      return Object.freeze({ outcome: "accepted" });
    case "already_accepted":
      return Object.freeze({
        outcome: "refused",
        reasonCode: "reply_handoff_already_accepted",
      });
    case "stale_generation":
      return Object.freeze({
        outcome: "refused",
        reasonCode: "reply_handoff_generation_stale",
      });
    default:
      return Object.freeze({
        outcome: "refused",
        reasonCode: "reply_handoff_not_found",
      });
  }
}
