import {
  evaluateReplyHandoffAcknowledgement,
  planReplyHandoffRedispatch,
  replyHandoffDispatchBatchSize,
} from "@provena/domain";

/**
 * Re-announcing durable Triage work, and accepting Triage's answer.
 *
 * These are two halves of a contract with a consumer that does not exist. The
 * dispatch half exists so a reply recorded during an outage is not lost to one
 * failed publish; the acknowledgement half exists so that when a consumer does
 * arrive, its acceptance is fenced to the exact announcement it answered.
 *
 * The rule that shapes both: publication is not acknowledgement. Announcing work
 * says only that we tried to tell someone. Nothing in this module can move a
 * handoff to `accepted`, and the store port deliberately offers no path that
 * would let a dispatch outcome do so, because a queue that marks its own work
 * done is a queue that reports an empty backlog it never drained.
 */

export type PendingReplyHandoff = Readonly<{
  candidacyId: string;
  companyId: string;
  correlationId: string;
  /** The generation this claim just minted. The announcement names it. */
  dispatchAttempt: number;
  dispatchGeneration: number;
  messageId: string;
  roleId: string;
}>;

export type ReplyHandoffSettlement =
  | Readonly<{
      dispatchGeneration: number;
      messageId: string;
      outcome: "announced";
    }>
  | Readonly<{
      dispatchGeneration: number;
      errorCode: string;
      messageId: string;
      nextRetryAt: Date;
      outcome: "retry_scheduled";
    }>
  | Readonly<{
      dispatchGeneration: number;
      errorCode: string;
      messageId: string;
      outcome: "exhausted";
    }>;

export interface ReplyHandoffStorePort {
  /**
   * Acknowledge one handoff for an exact dispatch generation. The only path to
   * `accepted` anywhere in this slice.
   */
  readonly acknowledge: (
    command: Readonly<{
      dispatchGeneration: number;
      messageId: string;
      now: Date;
    }>,
  ) => Promise<ReplyHandoffAcknowledgementOutcome>;
  /**
   * Claim a bounded, fairly ordered page of handoffs that are due to be
   * announced, minting a new dispatch generation for each.
   */
  readonly claimDue: (
    request: Readonly<{ batchSize: number; now: Date }>,
  ) => Promise<readonly PendingReplyHandoff[]>;
  /**
   * Record the result of one announcement. Success records nothing beyond the
   * attempt already minted by the claim: the handoff stays pending, which is
   * what it is.
   */
  readonly settle: (
    settlement: ReplyHandoffSettlement & Readonly<{ now: Date }>,
  ) => Promise<void>;
}

export type ReplyHandoffAcknowledgementOutcome =
  "accepted" | "already_accepted" | "not_found" | "stale_generation";

/** Publishing one announcement. Failure is expected and is not an exception. */
export interface ReplyHandoffAnnouncerPort {
  readonly announce: (
    handoff: PendingReplyHandoff,
  ) => Promise<Readonly<{ ok: true } | { errorCode: string; ok: false }>>;
}

export type DispatchReplyHandoffsResult = Readonly<{
  announced: number;
  claimed: number;
  exhausted: number;
  retryScheduled: number;
}>;

/**
 * Announce one bounded page of pending handoffs.
 *
 * Bounded and fair are both the store's to enforce and this function's to
 * respect: the batch size caps the page, and the store orders it so the longest
 * waiting handoff goes first. One wedged reply cannot therefore hold the queue,
 * and a busy hour cannot push an old reply out of the scan.
 *
 * Every announcement is settled, including the ones that succeed, and the tally
 * is counted from the settlements actually performed rather than incremented
 * from an expectation formed before the loop ran.
 */
export async function dispatchReplyHandoffs(
  ports: Readonly<{
    announcer: ReplyHandoffAnnouncerPort;
    store: ReplyHandoffStorePort;
  }>,
  request: Readonly<{ batchSize?: number; now: Date }>,
): Promise<DispatchReplyHandoffsResult> {
  const batchSize = Math.min(
    request.batchSize ?? replyHandoffDispatchBatchSize,
    replyHandoffDispatchBatchSize,
  );

  const claimed = await ports.store.claimDue({ batchSize, now: request.now });

  const settlements: ReplyHandoffSettlement[] = [];

  for (const handoff of claimed) {
    let published: Awaited<ReturnType<ReplyHandoffAnnouncerPort["announce"]>>;
    try {
      published = await ports.announcer.announce(handoff);
    } catch {
      // A thrown publisher may carry transport detail in its message, so it
      // becomes an opaque class rather than a logged error object.
      published = Object.freeze({
        errorCode: "reply_handoff_announce_failed",
        ok: false,
      });
    }

    if (published.ok) {
      // Announced, and still pending. Saying anything stronger here would be
      // this module accepting work on Triage's behalf.
      const settlement: ReplyHandoffSettlement = Object.freeze({
        dispatchGeneration: handoff.dispatchGeneration,
        messageId: handoff.messageId,
        outcome: "announced",
      });
      await ports.store.settle({ ...settlement, now: request.now });
      settlements.push(settlement);
      continue;
    }

    const plan = planReplyHandoffRedispatch(
      handoff.dispatchAttempt,
      request.now,
    );
    const settlement: ReplyHandoffSettlement =
      plan.decision === "retry"
        ? Object.freeze({
            dispatchGeneration: handoff.dispatchGeneration,
            errorCode: published.errorCode,
            messageId: handoff.messageId,
            nextRetryAt: plan.nextRetryAt,
            outcome: "retry_scheduled",
          })
        : Object.freeze({
            dispatchGeneration: handoff.dispatchGeneration,
            errorCode: plan.reasonCode,
            messageId: handoff.messageId,
            outcome: "exhausted",
          });
    await ports.store.settle({ ...settlement, now: request.now });
    settlements.push(settlement);
  }

  return Object.freeze({
    announced: settlements.filter(({ outcome }) => outcome === "announced")
      .length,
    claimed: claimed.length,
    exhausted: settlements.filter(({ outcome }) => outcome === "exhausted")
      .length,
    retryScheduled: settlements.filter(
      ({ outcome }) => outcome === "retry_scheduled",
    ).length,
  });
}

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
 * Accept Triage's answer to one exact announcement.
 *
 * The generation is checked twice on purpose. Once here against the state the
 * caller loaded, so the refusal can be reported as a decision rather than
 * discovered as an outcome string, and once inside the database under a row
 * lock, which is the check that actually holds when two acknowledgements race.
 * The local check is a courtesy; the database's is the guarantee, and this
 * function returns whatever the database says even where the two disagree.
 */
export async function acknowledgeReplyHandoff(
  ports: Readonly<{ store: ReplyHandoffStorePort }>,
  command: Readonly<{
    dispatchGeneration: number;
    messageId: string;
    now: Date;
    /**
     * The handoff state the caller loaded, when it loaded one. Null means the
     * caller is acknowledging without a prior read, which is allowed: the
     * database decides either way.
     */
    observed: Readonly<{
      currentGeneration: number;
      state: "accepted" | "failed" | "pending";
    }> | null;
  }>,
): Promise<AcknowledgeReplyHandoffResult> {
  if (command.observed !== null) {
    const decision = evaluateReplyHandoffAcknowledgement({
      acknowledgedGeneration: command.dispatchGeneration,
      currentGeneration: command.observed.currentGeneration,
      state: command.observed.state,
    });
    if (decision.decision === "refuse") {
      return Object.freeze({
        outcome: "refused",
        reasonCode: decision.reasonCode,
      });
    }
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
