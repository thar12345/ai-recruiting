import type {
  SlackChannelHealthReason,
  SlackChannelRequestStatus,
  SlackInviteState,
} from "@provena/domain";

/**
 * What the Company page's Slack channel card and the Settings Slack card
 * read and write in PostgreSQL. Every member is one `private.*` function the
 * web role may call, each of which checks the Member pair itself; the
 * adapter answers with what the function returned and refuses a document it
 * cannot describe.
 *
 * A live channel keeps `app.connection_status` with these meanings: `pending`
 * is invited and waiting for the client, `connected` has a client-side person
 * in and a healthy last check, and `disconnected` is unhealthy with
 * `healthReason`. A retired channel is not read.
 */

export type SlackChannelWebActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type CompanySlackChannelStatus =
  "pending" | "connected" | "disconnected";

export type CompanySlackChannelView = Readonly<{
  id: string;
  channelName: string;
  status: CompanySlackChannelStatus;
  inviteState: SlackInviteState | null;
  /** Personal data: shown on the card, never logged. */
  invitedEmail: string | null;
  inviteSentAt: Date | null;
  inviteLastSentAt: Date | null;
  /** The later of the last send and the last invitation event Slack delivered. */
  inviteStateChangedAt: Date | null;
  healthReason: SlackChannelHealthReason | null;
  lastCheckedAt: Date | null;
  remoteTeamCount: number;
  clientJoinedAt: Date | null;
  pendingInviteUserCount: number;
  /** Slack's own channel id, for the permalink. */
  permalinkChannelId: string | null;
  /** The Provena workspace's team id; null until the first probe records it. */
  installationTeamId: string | null;
  /** The client-side teams Slack lists on the shared channel, first joined first. */
  remoteTeamIds: readonly string[];
}>;

export type CompanySlackChannelRequestView = Readonly<{
  id: string;
  status: SlackChannelRequestStatus;
  failureCode: string | null;
  requestedName: string;
  createdAt: Date;
}>;

export type CompanySlackChannelSnapshot = Readonly<{
  channel: CompanySlackChannelView | null;
  /** The newest request for the Company, settled or not. */
  request: CompanySlackChannelRequestView | null;
  suggestedName: string | null;
  /** The newest active Role's hiring manager address, offered as the invite. */
  suggestedInviteEmail: string | null;
}>;

export type CompanySlackChannelLoadResult =
  | Readonly<{ outcome: "loaded"; snapshot: CompanySlackChannelSnapshot }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type SlackConnectionStatus =
  "pending" | "connected" | "degraded" | "disconnected" | "revoked";

export type SlackConnectionView = Readonly<{
  status: SlackConnectionStatus;
  lastCheckedAt: Date | null;
  lastErrorCode: string | null;
  teamName: string | null;
}>;

export type SlackConnectionChannelView = Readonly<{
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  channelName: string;
  status: CompanySlackChannelStatus;
  healthReason: SlackChannelHealthReason | null;
  inviteState: SlackInviteState | null;
}>;

export type SlackConnectionSummary = Readonly<{
  /** Null until the first probe creates the global row. */
  connection: SlackConnectionView | null;
  channels: readonly SlackConnectionChannelView[];
}>;

export type SlackConnectionSummaryLoadResult =
  | Readonly<{ outcome: "loaded"; summary: SlackConnectionSummary }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type RequestSlackChannelCommand = SlackChannelWebActor &
  Readonly<{
    companyId: string;
    channelName: string;
    /** Personal data: crosses to the function and the request row only. */
    inviteEmail: string;
    replacesChannelId: string | null;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type RequestSlackChannelResult =
  | Readonly<{
      outcome: "requested";
      requestId: string;
      outboxEventId: string;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "company_not_found"
        | "idempotency_conflict"
        | "company_archived"
        | "channel_request_open"
        | "name_claimed"
        | "channel_live";
    }>;

export type ResendSlackInvitationCommand = SlackChannelWebActor &
  Readonly<{
    channelId: string;
    /** A new address replaces the stored one; null sends to the stored one again. */
    inviteEmail: string | null;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type ResendSlackInvitationResult =
  | Readonly<{
      outcome: "requested";
      outboxEventId: string;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "idempotency_conflict"
        | "not_pending"
        | "too_soon";
    }>;

export type RequestSlackChannelMemberCommand = SlackChannelWebActor &
  Readonly<{
    channelId: string;
    externalUserId: string;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type RequestSlackChannelMemberResult =
  | Readonly<{
      outcome: "requested";
      outboxEventId: string;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "idempotency_conflict"
        | "not_connected";
    }>;

export type RequestSlackChannelCheckCommand = SlackChannelWebActor &
  Readonly<{ channelId: string; correlationId: string }>;

export type RequestSlackChannelCheckResult =
  | Readonly<{ outcome: "requested"; outboxEventId: string }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type SlackChannelWebPort = Readonly<{
  loadCompanySlackChannel(
    actor: SlackChannelWebActor,
    companyId: string,
  ): Promise<CompanySlackChannelLoadResult>;
  loadSlackConnectionSummary(
    actor: SlackChannelWebActor,
  ): Promise<SlackConnectionSummaryLoadResult>;
  requestSlackChannel(
    command: RequestSlackChannelCommand,
  ): Promise<RequestSlackChannelResult>;
  resendSlackInvitation(
    command: ResendSlackInvitationCommand,
  ): Promise<ResendSlackInvitationResult>;
  requestSlackChannelMember(
    command: RequestSlackChannelMemberCommand,
  ): Promise<RequestSlackChannelMemberResult>;
  requestSlackChannelCheck(
    command: RequestSlackChannelCheckCommand,
  ): Promise<RequestSlackChannelCheckResult>;
}>;

/** How long a sent invitation must stand before it may be resent, as the resend command enforces it. */
export const slackInvitationResendIntervalMs = 60 * 60 * 1000;

/** True while the resend command would answer `too_soon` for this channel. */
export function slackInvitationResendTooSoon(
  inviteLastSentAt: Date | null,
  now: Date,
): boolean {
  return (
    inviteLastSentAt !== null &&
    inviteLastSentAt.getTime() > now.getTime() - slackInvitationResendIntervalMs
  );
}
