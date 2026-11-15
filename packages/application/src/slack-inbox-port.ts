import type { ClaimedWebhookDelivery } from "./webhook-inbox.ts";

/**
 * The Slack inbox: the route stores a verified Events API envelope through
 * `private.accept_slack_event`, and the processor claims it back through the
 * provider-filtered `private.claim_webhook_deliveries('slack', …)` overload.
 * Both sit on the same `app.webhook_inbox` rows the Instantly intake uses, so
 * the claim, finalize and failure shapes are the generic webhook ones.
 */

export type AcceptSlackEventCommand = Readonly<{
  correlationId: string;
  /** `event.type`, with the message subtype appended as `message:<subtype>`. */
  eventType: string;
  /** Slack's `event_id`, the dedupe identity of a retried delivery. */
  externalEventId: string;
  /** The whole verified body. Stored; never logged and never put in an event. */
  payload: unknown;
  payloadSha256: string;
  receivedAt: Date;
}>;

export type AcceptSlackEventResult =
  | Readonly<{
      outboxEventId: string;
      outcome: "accepted";
      webhookInboxId: string;
    }>
  | Readonly<{ outcome: "duplicate"; webhookInboxId: string }>
  /** The global Slack connection row is revoked; nothing was stored. */
  | Readonly<{ outcome: "connection_not_found" }>
  /** A message outside every client channel; nothing was stored. */
  | Readonly<{ outcome: "not_client_channel" }>;

export interface SlackInboxIntakePort {
  readonly acceptSlackEvent: (
    command: AcceptSlackEventCommand,
  ) => Promise<AcceptSlackEventResult>;
}

export type ClaimedSlackEvent = ClaimedWebhookDelivery &
  Readonly<{
    correlationId: string;
    provider: "slack";
    receivedAt: Date;
  }>;

export const slackInviteEventKinds = Object.freeze([
  "invite_accepted",
  "invite_declined",
  "member_joined",
  "member_left",
  "channel_unshared",
  "channel_archived",
  "channel_unarchived",
] as const);

export type SlackInviteEventKind = (typeof slackInviteEventKinds)[number];

export type RecordSlackInviteEventCommand = Readonly<{
  /** Slack's `channel` id, never a Provena row id. */
  channelExternalId: string;
  correlationId: string;
  /** The team the person belongs to, when the event says. */
  externalTeamId: string | null;
  /** The person the event is about; the function answers `ignored_bot` for the app's own user. */
  externalUserId: string | null;
  /** The envelope's `team_id`: the workspace the app is installed in. */
  installationTeamId: string;
  kind: SlackInviteEventKind;
}>;

export type SlackInviteEventOutcome =
  "ignored_bot" | "ignored_retired" | "recorded" | "unmatched";

export type RecordSlackInviteEventResult = Readonly<{
  outcome: SlackInviteEventOutcome;
  slackChannelId: string | null;
}>;

export interface SlackInboxProcessingPort {
  readonly claimSlackEvents: (
    request: Readonly<{
      batchSize: number;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ) => Promise<readonly ClaimedSlackEvent[]>;
  readonly finalizeSlackEvent: (
    request: Readonly<{
      claimToken: string;
      id: string;
      now: Date;
      outcome: "applied" | "informational" | "unknown_event" | "unmatched";
    }>,
  ) => Promise<"claim_lost" | "finalized">;
  readonly recordSlackEventFailure: (
    request: Readonly<{
      claimToken: string;
      deadLetter: boolean;
      errorCode: string;
      id: string;
      nextAttemptAt: Date | null;
      now: Date;
    }>,
  ) => Promise<"claim_lost" | "recorded">;
  readonly recordSlackInviteEvent: (
    command: RecordSlackInviteEventCommand,
  ) => Promise<RecordSlackInviteEventResult>;
}
