import { isKnownSlackEvent, type SlackEventCallback } from "@provena/contracts";
import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
} from "@provena/domain";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";
import type { SlackThreadAttachment } from "./slack-client-state.ts";
import type {
  SlackThreadStore,
  SlackThreadWriteResult,
} from "./slack-client-threads.ts";
import type { ClaimedSlackEvent } from "./slack-inbox-port.ts";
import type { SlackPort } from "./slack-port.ts";
import { effectReason } from "./slack-submission-delivery.ts";

export interface SlackThreadCapturePorts {
  readonly store: SlackThreadStore;
  readonly slack: SlackPort;
  readonly idempotency: ProviderIdempotencyPort;
  readonly enabled: boolean;
  readonly now: () => Date;
}
export type SlackThreadCaptureResult = Readonly<{
  outcome: "applied" | "unmatched" | "informational" | "retry" | "invalid";
  reasonCode: string | null;
  retryAfterSeconds?: number | null;
}>;
export type SlackCapturedMessage = Readonly<{
  providerConnectionId: string;
  channelId: string;
  threadTs: string;
  messageTs: string;
  eventId: string;
  correlationId: string;
  userId: string | null;
  isBot: boolean;
  bodyText: string;
  attachments: readonly SlackThreadAttachment[];
  occurredAt: Date;
}>;
const idPattern = /^[A-Z][A-Z0-9]{1,63}$/u;
export function slackTimestampDate(ts: string): Date | null {
  const date = new Date(Number(ts) * 1000);
  return Number.isFinite(date.getTime()) ? date : null;
}
/** Event delivery and history catch-up must name the same immutable edit. */
export function slackEditRevisionEventId(
  messageTs: string,
  editedTs: string,
): string {
  return `edit:${messageTs}:${editedTs}`;
}
export function slackMessageAttachments(
  files:
    | readonly Readonly<{
        name?: string | null | undefined;
        mimetype?: string | null | undefined;
        permalink?: string | null | undefined;
      }>[]
    | undefined,
): readonly SlackThreadAttachment[] {
  return (files ?? [])
    .flatMap((file) => {
      const name = file.name?.trim(),
        url = file.permalink;
      if (
        !name ||
        name.length > 255 ||
        !url ||
        url.length > 2048 ||
        !/^https:\/\/[^\s]+$/u.test(url)
      )
        return [];
      return [
        {
          name,
          url,
          mediaType:
            file.mimetype && file.mimetype.length <= 100 ? file.mimetype : null,
        },
      ];
    })
    .slice(0, 20);
}
function written(result: SlackThreadWriteResult): SlackThreadCaptureResult {
  if (result.outcome === "unmatched")
    return { outcome: "unmatched", reasonCode: "slack_thread_unmatched" };
  if (result.outcome === "conflict")
    return { outcome: "invalid", reasonCode: "slack_message_conflict" };
  return { outcome: "applied", reasonCode: null };
}
/** This complete operation stays inside one sensitive worker step. */
export async function captureSlackThreadMessage(
  ports: SlackThreadCapturePorts,
  message: SlackCapturedMessage,
): Promise<SlackThreadCaptureResult> {
  if (!ports.enabled) return { outcome: "retry", reasonCode: "gate_disabled" };
  if (message.messageTs === message.threadTs)
    return { outcome: "informational", reasonCode: null };
  const context = await ports.store.loadSlackThreadContext({
    providerConnectionId: message.providerConnectionId,
    channelId: message.channelId,
    threadTs: message.threadTs,
    actorUserId: message.userId,
  });
  if (context.outcome === "unmatched")
    return { outcome: "unmatched", reasonCode: "slack_thread_unmatched" };
  // Slack's bot_id also appears on bots in the client's workspace. Only the
  // installation's known bot user can be attributed to Provena.
  const isBot = message.userId === context.botUserId;
  const record = (teamId: string | null, displayName: string | null) =>
    ports.store.recordSlackThreadMessage({
      providerConnectionId: message.providerConnectionId,
      channelId: message.channelId,
      threadTs: message.threadTs,
      messageTs: message.messageTs,
      eventId: message.eventId,
      correlationId: message.correlationId,
      occurredAt: message.occurredAt,
      bodyText: message.bodyText,
      attachments: message.attachments,
      isBot,
      actorTeamId: teamId,
      actorUserId: isBot ? context.botUserId : message.userId,
      displayName,
    });
  if (isBot) return written(await record(context.installationTeamId, null));
  if (message.userId === null || !idPattern.test(message.userId))
    return {
      outcome: message.isBot ? "retry" : "invalid",
      reasonCode: "slack_author_missing",
    };
  if (context.actor !== null)
    return written(
      await record(context.actor.teamId, context.actor.displayName),
    );
  const userId = message.userId;
  let retryAfterSeconds: number | null = null;
  // The profile is persisted via the message write before this effect completes.
  // Only its workspace identifier crosses the durable effect boundary.
  const result = await executeProviderEffect(
    ports,
    {
      fingerprint: {
        provider: "slack",
        effectName: "slack_thread_author",
        subjectId: deriveEffectSubject(provenaEffectSubjectNamespace, [
          message.providerConnectionId,
          message.eventId,
          userId,
        ]),
      },
      resourceType: "slack_workspace",
      perform: async () => {
        try {
          const response = await ports.slack.getUserInfo({ userId });
          if (!response.ok) {
            retryAfterSeconds = response.retryAfterSeconds ?? null;
            return {
              outcome: "rejected",
              errorCode: "slack_author_unavailable",
              kind: "transient",
              retryable: true,
            };
          }
          const team = response.value.teamId;
          if (team === null || !idPattern.test(team))
            return {
              outcome: "rejected",
              errorCode: "slack_author_workspace_unknown",
              kind: "transient",
              retryable: true,
            };
          const name =
            (
              response.value.displayName?.trim() ||
              response.value.realName?.trim() ||
              null
            )?.slice(0, 255) ?? null;
          const stored = await record(team, name);
          if (stored.outcome === "conflict" || stored.outcome === "unmatched")
            return {
              outcome: "rejected",
              errorCode: "slack_author_receipt_refused",
              kind: "transient",
              retryable: true,
            };
          return { outcome: "accepted", externalId: team };
        } catch {
          return {
            outcome: "rejected",
            errorCode: "slack_author_unavailable",
            kind: "transient",
            retryable: true,
          };
        }
      },
      // users.info is read-only; an expired attempt can safely repeat it.
      reconcile: async () => ({ state: "absent", observedAt: ports.now() }),
    },
    { leaseSeconds: 120, now: ports.now() },
  );
  if (
    (result.outcome === "accepted" || result.outcome === "confirmed") &&
    result.externalId !== null &&
    idPattern.test(result.externalId)
  )
    return written(await record(result.externalId, null));
  return {
    outcome: "retry",
    reasonCode: effectReason(result),
    retryAfterSeconds,
  };
}

export async function captureSlackInboxMessage(
  ports: SlackThreadCapturePorts,
  callback: SlackEventCallback,
  delivery: ClaimedSlackEvent,
): Promise<SlackThreadCaptureResult> {
  const event = callback.event;
  if (!isKnownSlackEvent(event) || event.type !== "message")
    return { outcome: "informational", reasonCode: null };
  if (!ports.enabled) return { outcome: "retry", reasonCode: "gate_disabled" };
  if (
    event.subtype === "message_changed" ||
    event.subtype === "message_deleted"
  ) {
    const deleted = event.subtype === "message_deleted";
    const messageTs = deleted
      ? (event.deleted_ts ?? event.previous_message?.ts)
      : event.message?.ts;
    const occurredAt = slackTimestampDate(
      event.message?.edited?.ts ?? event.ts,
    );
    if (!messageTs || !occurredAt || (!deleted && !event.message))
      return { outcome: "invalid", reasonCode: "slack_revision_invalid" };
    const threadTs =
      event.message?.thread_ts ?? event.previous_message?.thread_ts;
    if (threadTs === undefined)
      return { outcome: "unmatched", reasonCode: "slack_thread_unmatched" };
    // Decision updates edit the card at the thread root. The card is tracked
    // by its submission, not as a reply in app.messages, so it has no message
    // original for the revision ledger to update.
    if (!deleted && messageTs === threadTs)
      return { outcome: "informational", reasonCode: null };
    const context = await ports.store.loadSlackThreadContext({
      providerConnectionId: delivery.providerConnectionId,
      channelId: event.channel,
      threadTs,
      actorUserId: null,
    });
    if (context.outcome === "unmatched")
      return { outcome: "unmatched", reasonCode: "slack_thread_unmatched" };
    const editedTs = event.message?.edited?.ts;
    const revision = await ports.store.recordSlackMessageRevision({
      providerConnectionId: delivery.providerConnectionId,
      channelId: event.channel,
      messageTs,
      eventId:
        deleted || editedTs === undefined
          ? callback.event_id
          : slackEditRevisionEventId(messageTs, editedTs),
      correlationId: delivery.correlationId,
      revisionKind: deleted ? "deleted" : "edited",
      bodyText: deleted ? null : (event.message?.text ?? ""),
      attachments: deleted ? [] : slackMessageAttachments(event.message?.files),
      occurredAt,
    });
    // A deleted original may never be reconstructable from history. Keep the
    // delivery retryable; the inbox eventually dead-letters it for an operator
    // instead of claiming that the revision was captured.
    if (revision.outcome === "unmatched")
      return {
        outcome: "retry",
        reasonCode: "slack_revision_original_missing",
      };
    return written(revision);
  }
  if (
    event.subtype !== undefined &&
    ![
      "bot_message",
      "file_share",
      "thread_broadcast",
      "reply_broadcast",
    ].includes(event.subtype)
  )
    return { outcome: "informational", reasonCode: null };
  if (!event.thread_ts || event.thread_ts === event.ts)
    return { outcome: "unmatched", reasonCode: "slack_thread_unmatched" };
  const occurredAt = slackTimestampDate(event.ts);
  if (occurredAt === null)
    return { outcome: "invalid", reasonCode: "slack_message_invalid" };
  return captureSlackThreadMessage(ports, {
    providerConnectionId: delivery.providerConnectionId,
    channelId: event.channel,
    threadTs: event.thread_ts,
    messageTs: event.ts,
    eventId: callback.event_id,
    correlationId: delivery.correlationId,
    userId: event.user ?? null,
    isBot: event.bot_id !== undefined,
    bodyText: event.text ?? "",
    attachments: slackMessageAttachments(event.files),
    occurredAt,
  });
}
