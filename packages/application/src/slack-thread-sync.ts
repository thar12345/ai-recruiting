import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
} from "@provena/domain";
import { executeProviderEffect } from "./provider-effects.ts";
import {
  updateSubmissionDecisionCard,
  type SlackDecisionCardPorts,
} from "./slack-decision-card.ts";
import {
  captureSlackThreadMessage,
  slackEditRevisionEventId,
  slackMessageAttachments,
  slackTimestampDate,
} from "./slack-thread-capture.ts";

export type SlackThreadSyncResult = Readonly<{
  outcome: "disabled" | "completed" | "retry";
  threads: number;
  messages: number;
  updated: number;
  retryAfterSeconds: number;
}>;
/** Profile, message and attachment data never leave this sensitive operation. */
export async function syncSlackThreads(
  ports: SlackDecisionCardPorts,
  input: Readonly<{
    sweepId: string;
    correlationId: string;
    now: Date;
    limit: number;
  }>,
): Promise<SlackThreadSyncResult> {
  const summary = {
    outcome: "completed" as SlackThreadSyncResult["outcome"],
    threads: 0,
    messages: 0,
    updated: 0,
    retryAfterSeconds: 0,
  };
  if (!ports.enabled) return { ...summary, outcome: "disabled" };
  const listed = await ports.store.listSlackSubmissionThreads({
    limit: input.limit,
    now: input.now,
  });
  for (const thread of listed.rows) {
    // Selection bounds recently decided cards, but every selected thread is
    // read from its root: an old reply can be edited after a recent decision.
    const oldest = Number(thread.threadTs) * 1000;
    const state = await ports.store.loadSubmissionDelivery(thread.submissionId);
    if (
      state === null ||
      (state.resumeAfter !== null &&
        Date.parse(state.resumeAfter) > ports.now().getTime())
    )
      continue;
    if (thread.decision !== null && thread.cardUpdatedAt === null) {
      const updated = await updateSubmissionDecisionCard(
        ports,
        thread.submissionId,
      );
      if (updated.outcome === "updated") summary.updated++;
      if (updated.outcome === "retry") {
        summary.outcome = "retry";
        summary.retryAfterSeconds = Math.max(
          summary.retryAfterSeconds,
          updated.retryAfterSeconds ?? 0,
        );
        if ((updated.retryAfterSeconds ?? 0) > 0) continue;
      }
    }
    let delay = 0,
      observed = 0;
    const result = await executeProviderEffect(
      ports,
      {
        fingerprint: {
          provider: "slack",
          effectName: "slack_thread_catchup",
          subjectId: deriveEffectSubject(provenaEffectSubjectNamespace, [
            thread.submissionId,
            input.sweepId,
          ]),
        },
        resourceType: "slack_thread",
        perform: async () => {
          let cursor: string | undefined;
          const seen = new Set<string>();
          try {
            for (let page = 0; page < 100; page++) {
              const replies = await ports.slack.listThreadReplies({
                channelId: thread.channelId,
                threadTs: thread.threadTs,
                oldest: (oldest / 1000).toFixed(6),
                ...(cursor === undefined ? {} : { cursor }),
              });
              if (!replies.ok) {
                delay = replies.retryAfterSeconds ?? 0;
                return {
                  outcome: "rejected",
                  errorCode: "slack_thread_read_failed",
                  kind: "transient",
                  retryable: true,
                };
              }
              for (const message of replies.value.messages) {
                const occurredAt = slackTimestampDate(message.ts);
                if (
                  message.ts === thread.threadTs ||
                  message.threadTs !== thread.threadTs ||
                  occurredAt === null ||
                  occurredAt.getTime() < oldest
                )
                  continue;
                const eventId = `sync:${message.ts}:${message.editedAt ?? "original"}`;
                const captured = await captureSlackThreadMessage(ports, {
                  providerConnectionId: thread.connectionId,
                  channelId: thread.channelId,
                  threadTs: thread.threadTs,
                  messageTs: message.ts,
                  eventId,
                  correlationId: input.correlationId,
                  userId: message.userId,
                  isBot: message.botId !== null,
                  bodyText: message.text,
                  attachments: slackMessageAttachments(message.files),
                  occurredAt,
                });
                if (
                  captured.outcome === "retry" ||
                  captured.outcome === "invalid"
                ) {
                  delay = captured.retryAfterSeconds ?? 0;
                  return {
                    outcome: "rejected",
                    errorCode: "slack_thread_capture_failed",
                    kind: "transient",
                    retryable: true,
                  };
                }
                if (message.editedAt) {
                  const editedAt = slackTimestampDate(message.editedAt);
                  if (editedAt === null)
                    return {
                      outcome: "rejected",
                      errorCode: "slack_revision_invalid",
                      kind: "transient",
                      retryable: true,
                    };
                  const revision = await ports.store.recordSlackMessageRevision(
                    {
                      providerConnectionId: thread.connectionId,
                      channelId: thread.channelId,
                      messageTs: message.ts,
                      eventId: slackEditRevisionEventId(
                        message.ts,
                        message.editedAt,
                      ),
                      revisionKind: "edited",
                      bodyText: message.text,
                      attachments: slackMessageAttachments(message.files),
                      occurredAt: editedAt,
                      correlationId: input.correlationId,
                    },
                  );
                  if (
                    revision.outcome === "conflict" ||
                    revision.outcome === "unmatched"
                  )
                    return {
                      outcome: "rejected",
                      errorCode: "slack_revision_refused",
                      kind: "transient",
                      retryable: true,
                    };
                }
                if (captured.outcome === "applied") observed++;
              }
              const next = replies.value.nextCursor;
              if (next === null && !replies.value.hasMore)
                return { outcome: "accepted", externalId: thread.threadTs };
              if (next === null || seen.has(next)) break;
              seen.add(next);
              cursor = next;
            }
            return {
              outcome: "rejected",
              errorCode: "slack_thread_history_incomplete",
              kind: "transient",
              retryable: true,
            };
          } catch {
            return {
              outcome: "rejected",
              errorCode: "slack_thread_sync_failed",
              kind: "transient",
              retryable: true,
            };
          }
        },
        // Reads can repeat; protected message/revision writes dedupe every observation.
        reconcile: async () => ({ state: "absent", observedAt: ports.now() }),
      },
      { leaseSeconds: 300, now: ports.now() },
    );
    if (delay > 0)
      await ports.store.deferSubmissionDelivery({
        submissionId: thread.submissionId,
        retryAfterSeconds: delay,
        now: ports.now(),
      });
    summary.threads++;
    summary.messages += observed;
    if (result.outcome !== "accepted" && result.outcome !== "confirmed")
      summary.outcome = "retry";
    summary.retryAfterSeconds = Math.max(summary.retryAfterSeconds, delay);
  }
  return summary;
}
