import {
  isKnownSlackEvent,
  slackEventCallbackSchema,
  type SlackEventCallback,
  type SlackKnownEvent,
} from "@provena/contracts";
import { planWebhookFailure } from "@provena/domain";

import type { SlackThreadCapturePorts } from "./slack-thread-capture.ts";
import { captureSlackInboxMessage } from "./slack-thread-capture.ts";
import type { OperatorAlertPort } from "./operator-alerts.ts";
import type {
  ClaimedSlackEvent,
  RecordSlackInviteEventCommand,
  SlackInboxProcessingPort,
  SlackInviteEventKind,
} from "./slack-inbox-port.ts";
import { webhookDeliveryTelemetry, type TelemetryRecord } from "./telemetry.ts";
import type { ProcessWebhookDeliveryResult } from "./webhook-inbox.ts";

/**
 * The stored `event_type` of a Slack delivery. A `message` carries its
 * subtype because `channel_archive` is both an event type and a message
 * subtype, and the two must not route the same way.
 */
export function slackInboxEventType(callback: SlackEventCallback): string {
  const event = callback.event;
  if (
    isKnownSlackEvent(event) &&
    event.type === "message" &&
    event.subtype !== undefined
  ) {
    return `message:${event.subtype}`;
  }
  return event.type;
}

export type SlackInboxRoute =
  | Readonly<{
      kind: "invite_event";
      command: Omit<RecordSlackInviteEventCommand, "correlationId">;
    }>
  | Readonly<{ kind: "informational" }>
  | Readonly<{ kind: "invalid"; reason: "slack_identifier_invalid" }>;

/**
 * The shapes `private.record_slack_invite_event` enforces. The contracts
 * schema admits any alphanumeric Slack id; an id of the wrong kind in the
 * wrong place is a malformed delivery, refused for good here rather than
 * retried against a database that will refuse it every time.
 */
export const slackTeamIdPattern = /^[TE][A-Z0-9]{1,31}$/u;
export const slackChannelIdPattern = /^[CG][A-Z0-9]{1,31}$/u;
export const slackUserIdPattern = /^[UW][A-Z0-9]{1,31}$/u;

const inviteKindByEventType: Readonly<
  Partial<Record<SlackKnownEvent["type"], SlackInviteEventKind>>
> = Object.freeze({
  channel_archive: "channel_archived",
  channel_unarchive: "channel_unarchived",
  channel_unshared: "channel_unshared",
  member_joined_channel: "member_joined",
  member_left_channel: "member_left",
  shared_channel_invite_accepted: "invite_accepted",
  shared_channel_invite_declined: "invite_declined",
});

/**
 * Which stored command, if any, a verified Events API envelope becomes. The
 * seven channel and invitation events are recorded against the channel; every
 * `message` and every other event is informational here, because thread
 * messages belong to a later phase and nothing else changes stored state.
 */
export function routeSlackInboxEvent(
  callback: SlackEventCallback,
): SlackInboxRoute {
  const event = callback.event;
  if (!isKnownSlackEvent(event))
    return Object.freeze({ kind: "informational" });
  const kind = inviteKindByEventType[event.type];
  if (kind === undefined) return Object.freeze({ kind: "informational" });
  const command = {
    channelExternalId: "",
    externalTeamId: null as string | null,
    externalUserId: null as string | null,
    installationTeamId: callback.team_id,
    kind,
  };
  switch (event.type) {
    case "shared_channel_invite_accepted":
      command.channelExternalId = event.channel.id;
      command.externalUserId = event.accepting_user?.id ?? null;
      command.externalTeamId = event.accepting_user?.team_id ?? null;
      break;
    case "shared_channel_invite_declined":
      command.channelExternalId = event.channel.id;
      command.externalUserId = event.declining_user?.id ?? null;
      command.externalTeamId = event.declining_user?.team_id ?? null;
      break;
    case "member_joined_channel":
    case "member_left_channel":
      command.channelExternalId = event.channel;
      command.externalUserId = event.user;
      command.externalTeamId = event.team ?? null;
      break;
    case "channel_unshared":
      command.channelExternalId = event.channel;
      command.externalTeamId = event.previously_connected_team_id ?? null;
      break;
    case "channel_archive":
    case "channel_unarchive":
      command.channelExternalId = event.channel;
      command.externalUserId = event.user ?? null;
      break;
    default:
      return Object.freeze({ kind: "informational" });
  }
  if (
    !slackTeamIdPattern.test(command.installationTeamId) ||
    !slackChannelIdPattern.test(command.channelExternalId) ||
    (command.externalUserId !== null &&
      !slackUserIdPattern.test(command.externalUserId)) ||
    (command.externalTeamId !== null &&
      !slackTeamIdPattern.test(command.externalTeamId))
  ) {
    return Object.freeze({
      kind: "invalid",
      reason: "slack_identifier_invalid",
    });
  }
  return Object.freeze({
    command: Object.freeze(command),
    kind: "invite_event",
  });
}

export type ProcessSlackInboxSummary = Readonly<{
  applied: number;
  claimLost: number;
  deadLettered: number;
  informational: number;
  retried: number;
  unmatched: number;
}>;

export type SlackInboxProcessingStore = SlackInboxProcessingPort &
  OperatorAlertPort;

export type ProcessSlackInboxBatchInput = Readonly<{
  batchSize: number;
  claimToken: string;
  leaseSeconds: number;
  now: Date;
  workerId: string;
}>;

type DeliveryResult = Readonly<{
  reasonCode: string | null;
  summary: keyof ProcessSlackInboxSummary;
}>;

type MutableSummary = {
  -readonly [
    Key in keyof ProcessSlackInboxSummary
  ]: ProcessSlackInboxSummary[Key];
};

function failureSummary(
  outcome: "claim_lost" | "dead_lettered" | "retried",
): DeliveryResult["summary"] {
  return outcome === "claim_lost"
    ? "claimLost"
    : outcome === "dead_lettered"
      ? "deadLettered"
      : "retried";
}

async function failDelivery(
  store: SlackInboxProcessingStore,
  delivery: ClaimedSlackEvent,
  now: Date,
  errorCode: string,
  permanent: boolean,
  retryAfterSeconds = 0,
): Promise<"claim_lost" | "dead_lettered" | "retried"> {
  // The SQL claim increments before returning. The domain planner accepts the
  // number of already-failed attempts, so subtract the in-flight one.
  const plan = planWebhookFailure(
    Math.max(0, delivery.attemptCount - 1),
    { errorCode, permanent },
    now,
  );
  if (plan.decision === "dead_letter") {
    // Open the idempotent task before clearing the claim, as the Instantly
    // processor does: a dead-lettered row with no task has no path to an
    // operator, while a task without the clear is reclaimed by recovery.
    await store.raise({
      dedupeKey: `webhook_inbox:${delivery.id}`,
      reasonCode: permanent ? errorCode : plan.reason,
      subjectId: delivery.id,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
  }
  const recorded = await store.recordSlackEventFailure({
    claimToken: delivery.claimToken,
    deadLetter: plan.decision === "dead_letter",
    errorCode,
    id: delivery.id,
    nextAttemptAt:
      plan.decision === "retry"
        ? new Date(
            Math.max(
              plan.nextAttemptAt.getTime(),
              now.getTime() + retryAfterSeconds * 1000,
            ),
          )
        : null,
    now,
  });
  if (recorded === "claim_lost") return "claim_lost";
  return plan.decision === "retry" ? "retried" : "dead_lettered";
}

async function finalize(
  store: SlackInboxProcessingStore,
  delivery: ClaimedSlackEvent,
  now: Date,
  outcome: "applied" | "informational" | "unmatched",
  reasonCode: string | null,
): Promise<DeliveryResult> {
  const finalized = await store.finalizeSlackEvent({
    claimToken: delivery.claimToken,
    id: delivery.id,
    now,
    outcome,
  });
  if (finalized === "claim_lost") {
    return { reasonCode: "webhook_claim_lost", summary: "claimLost" };
  }
  return { reasonCode, summary: outcome };
}

async function processOne(
  store: SlackInboxProcessingStore,
  delivery: ClaimedSlackEvent,
  now: Date,
  capture?: SlackThreadCapturePorts,
): Promise<DeliveryResult> {
  const parsed = slackEventCallbackSchema.safeParse(delivery.payload);
  const route =
    parsed.success && slackInboxEventType(parsed.data) === delivery.eventType
      ? routeSlackInboxEvent(parsed.data)
      : ({ kind: "invalid", reason: "invalid_slack_payload" } as const);
  if (route.kind === "invalid") {
    const failed = await failDelivery(store, delivery, now, route.reason, true);
    return { reasonCode: route.reason, summary: failureSummary(failed) };
  }
  if (capture && parsed.success && parsed.data.event.type === "message") {
    const captured = await captureSlackInboxMessage(
      capture,
      parsed.data,
      delivery,
    );
    if (captured.outcome === "retry" || captured.outcome === "invalid") {
      const reason = captured.reasonCode ?? "slack_capture_failed";
      const failed = await failDelivery(
        store,
        delivery,
        now,
        reason,
        captured.outcome === "invalid",
        captured.retryAfterSeconds ?? 0,
      );
      return { reasonCode: reason, summary: failureSummary(failed) };
    }
    return finalize(
      store,
      delivery,
      now,
      captured.outcome,
      captured.reasonCode,
    );
  }
  if (route.kind === "informational") {
    return finalize(store, delivery, now, "informational", "informational");
  }
  const recorded = await store.recordSlackInviteEvent({
    ...route.command,
    correlationId: delivery.correlationId,
  });
  switch (recorded.outcome) {
    case "recorded":
      return finalize(store, delivery, now, "applied", null);
    case "unmatched":
      return finalize(
        store,
        delivery,
        now,
        "unmatched",
        "slack_channel_unmatched",
      );
    case "ignored_bot":
    case "ignored_retired":
      return finalize(store, delivery, now, "informational", recorded.outcome);
    default:
      return unreachable(recorded.outcome);
  }
}

function unreachable(value: never): never {
  throw new Error(`Unhandled Slack invite outcome: ${String(value)}`);
}

function telemetryResult(
  delivery: ClaimedSlackEvent,
  result: DeliveryResult,
): ProcessWebhookDeliveryResult {
  const outcome: ProcessWebhookDeliveryResult["outcome"] =
    result.summary === "applied"
      ? "applied"
      : result.summary === "claimLost"
        ? "claim_lost"
        : result.summary === "deadLettered"
          ? "dead_lettered"
          : result.summary === "retried"
            ? "retry_scheduled"
            : "accepted_without_state_change";
  return Object.freeze({
    outcome,
    reasonCode: result.reasonCode,
    webhookInboxId: delivery.id,
  });
}

/**
 * Claim one batch of stored Slack deliveries and settle each: the seven
 * channel and invitation events through `record_slack_invite_event`,
 * everything else as informational. A throw from the store records a
 * retryable failure under the bounded webhook budget rather than leaving the
 * lease to expire, and every delivery emits the content-free webhook
 * telemetry projection.
 */
export async function processSlackInboxBatch(
  store: SlackInboxProcessingStore,
  input: ProcessSlackInboxBatchInput,
  record: (fields: TelemetryRecord) => void,
  capture?: SlackThreadCapturePorts,
): Promise<ProcessSlackInboxSummary> {
  if (capture && !capture.enabled)
    return {
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      retried: 0,
      unmatched: 0,
    };
  const deliveries = await store.claimSlackEvents(input);
  const summary: MutableSummary = {
    applied: 0,
    claimLost: 0,
    deadLettered: 0,
    informational: 0,
    retried: 0,
    unmatched: 0,
  };
  for (const delivery of deliveries) {
    let result: DeliveryResult;
    try {
      result = await processOne(store, delivery, input.now, capture);
    } catch {
      const failed = await failDelivery(
        store,
        delivery,
        input.now,
        "slack_inbox_processor_failed",
        false,
      );
      result = {
        reasonCode: "slack_inbox_processor_failed",
        summary: failureSummary(failed),
      };
    }
    record(
      webhookDeliveryTelemetry(delivery, telemetryResult(delivery, result)),
    );
    summary[result.summary] += 1;
  }
  return Object.freeze(summary);
}
