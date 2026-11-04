import { executeProviderEffect } from "./provider-effects.ts";
import type { SlackClientDecision } from "./slack-client-state.ts";
import type { SlackThreadStore } from "./slack-client-threads.ts";
import type { SlackSubmissionDelivery } from "./slack-submission-store.ts";
import {
  completedTs,
  deferred,
  effectReason,
  postCardCall,
  postEffect,
  withoutImages,
  type SlackSubmissionMessage,
  type SlackSubmissionPorts,
  type SlackSubmissionResult,
} from "./slack-submission-delivery.ts";

export interface SlackDecisionCardComposer {
  card(
    state: SlackSubmissionDelivery,
    decision: SlackClientDecision,
    deciderUserId: string,
  ): SlackSubmissionMessage;
  notice(state: SlackSubmissionDelivery, decision: SlackClientDecision): string;
}
export type SlackDecisionCardPorts = SlackSubmissionPorts &
  Readonly<{
    store: SlackSubmissionPorts["store"] & SlackThreadStore;
    decisionComposer: SlackDecisionCardComposer;
  }>;

/** Original decision facts are immutable even when a Member records a correction. */
export async function updateSubmissionDecisionCard(
  ports: SlackDecisionCardPorts,
  submissionId: string,
): Promise<SlackSubmissionResult> {
  if (!ports.enabled) return { outcome: "held", reasonCode: "gate_disabled" };
  const state = await ports.store.loadSubmissionDelivery(submissionId);
  if (state === null) return { outcome: "not_found", reasonCode: null };
  const wait = deferred(state, ports.now());
  if (wait !== null) return wait;
  const receipt = await ports.store.loadSubmissionDecisionCard({
    submissionId,
  });
  if (receipt.outcome === "not_found" || receipt.cardUpdatedAt !== null)
    return { outcome: "settled", reasonCode: null };
  if (state.cardMessageTs === null || state.channelExternalId === null)
    return { outcome: "retry", reasonCode: "card_unsettled" };
  const channelId = state.channelExternalId,
    cardMessageTs = state.cardMessageTs;
  let retryAfterSeconds: number | null = null;
  const updated = await executeProviderEffect(
    ports,
    {
      fingerprint: {
        provider: "slack",
        effectName: "slack_submission_decision",
        subjectId: submissionId,
      },
      requestFingerprintToken: receipt.decision.id,
      resourceType: "slack_message",
      perform: async () => {
        const bare = withoutImages(state);
        const called = await postCardCall(
          (message) =>
            ports.slack.updateMessage({
              channelId,
              ts: cardMessageTs,
              ...message,
              plainText: true,
            }),
          ports.decisionComposer.card(
            state,
            receipt.decision,
            receipt.deciderUserId,
          ),
          bare === null
            ? null
            : ports.decisionComposer.card(
                bare,
                receipt.decision,
                receipt.deciderUserId,
              ),
          (seconds) => {
            retryAfterSeconds = seconds;
          },
        );
        return called.outcome === "rejected"
          ? { ...called, retryable: true }
          : called;
      },
      // Replacing this exact root with the same immutable decision is repeatable.
      reconcile: async () => ({ state: "absent", observedAt: ports.now() }),
    },
    { leaseSeconds: 300, now: ports.now() },
  );
  if (retryAfterSeconds !== null && retryAfterSeconds > 0)
    await ports.store.deferSubmissionDelivery({
      submissionId,
      retryAfterSeconds,
      now: ports.now(),
    });
  if (completedTs(updated) === null)
    return {
      outcome: "retry",
      reasonCode: effectReason(updated),
      retryAfterSeconds,
    };
  const noticeText = ports.decisionComposer.notice(state, receipt.decision);
  const notice = await postEffect(ports, state, {
    effectName: "slack_submission_decision_notice",
    subjectId: submissionId,
    message: { text: noticeText },
    threadTs: state.cardMessageTs,
    plainText: true,
    retryDefiniteRejection: true,
    metadata: {
      eventType: "provena_submission_decided",
      eventPayload: {
        nonce: state.actionNonce,
        decisionId: receipt.decision.id,
      },
    },
  });
  const noticeTs = completedTs(notice);
  if (noticeTs === null)
    return {
      outcome: "retry",
      reasonCode: effectReason(notice),
      retryAfterSeconds: notice.retryAfterSeconds,
    };
  const marked = await ports.store.markSubmissionDecisionCardUpdated({
    submissionId,
    decisionId: receipt.decision.id,
    cardMessageTs: state.cardMessageTs,
    noticeTs,
    noticeText,
    now: ports.now(),
  });
  return marked.outcome === "recorded" || marked.outcome === "replayed"
    ? { outcome: "updated", reasonCode: null }
    : { outcome: "retry", reasonCode: "decision_receipt_refused" };
}
