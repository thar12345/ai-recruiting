import type { SendingFactHandlerResult } from "./observation-fact-handler.ts";

/**
 * Complaint measurement has no source. Instantly's public webhook inventory
 * lists no complaint event and the provider spike observed none, so a complaint
 * rate is unavailable rather than zero, and no reader may present it as zero or
 * as a satisfied health threshold. `docs/plans/sending/architecture.md` §9 keeps
 * this a release gate: establishing a vendor-supported, attributable complaint
 * event with a retained schema is SND-20's work, not an assumption available to
 * a reducer.
 */
export const sendingComplaintCapability = Object.freeze({
  reasonCode: "complaint_source_unproven",
  status: "unavailable",
} as const);

/**
 * Record a complaint fact and change nothing.
 *
 * A complaint is the one fact that would write Company-scoped triggered
 * suppression, and suppression is irreversible for the people it names. Until an
 * attributable complaint contract exists there is no evidence that a given
 * observation belongs to a given Person at a given Company, so this reducer
 * holds no suppression, contact or membership capability at all: it takes no
 * dependencies, and there is no branch through which a complaint could mutate a
 * domain fact. The observation stays `pending`, which is a known fact waiting
 * for a consumer — durable evidence, and not a reduction anybody performed.
 */
export async function applySpamComplaintObservation(): Promise<SendingFactHandlerResult> {
  return {
    outcome: "pending_consumer",
    reasonCode: sendingComplaintCapability.reasonCode,
  };
}

/**
 * The reducer as the router registers it.
 *
 * No checked event name classifies to `spam_complaint` today. Registering the
 * refusal anyway is what makes the inactivity a named decision rather than the
 * incidental result of an empty registration: if a complaint event is ever
 * classified before its evidence contract is proven, the fact is recorded and
 * nothing is suppressed.
 */
export function createSpamComplaintFactHandler(): Readonly<{
  applyMatched: () => Promise<SendingFactHandlerResult>;
  factKind: "spam_complaint";
  unresolvedFactKind: null;
}> {
  return Object.freeze({
    applyMatched: () => applySpamComplaintObservation(),
    factKind: "spam_complaint" as const,
    unresolvedFactKind: null,
  });
}
