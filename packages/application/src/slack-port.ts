/**
 * The Slack Web API as the workflows see it: one method per call the product
 * makes, each answering Slack's own `ok`/`error` shape rather than throwing.
 *
 * A failure carries Slack's error string verbatim (`name_taken`,
 * `channel_not_found`, `ratelimited`…) so the caller decides what is retried
 * and what is recorded; `retryAfterSeconds` is set only when Slack sent a
 * `Retry-After`. The adapter never retries on its own: durable intent and
 * retry budgets belong to the outbox that asked.
 */

export type SlackCallFailure = Readonly<{
  ok: false;
  error: string;
  retryAfterSeconds?: number;
}>;

export type SlackResult<T> =
  Readonly<{ ok: true; value: T }> | SlackCallFailure;

export type SlackThreadMessage = Readonly<{
  ts: string;
  userId: string | null;
  botId: string | null;
  text: string;
  edited: boolean;
  editedAt?: string | null;
  threadTs: string | null;
  metadata?: SlackMessageMetadata;
  files: readonly Readonly<{
    name: string;
    mimetype: string | null;
    permalink: string | null;
  }>[];
}>;

export type SlackAuthIdentity = Readonly<{
  teamId: string;
  enterpriseId: string | null;
  botUserId: string;
  teamName: string | null;
}>;

export type SlackChannelInfo = Readonly<{
  isPrivate: boolean;
  isExtShared: boolean;
  isArchived: boolean;
  sharedTeamIds: readonly string[];
  name: string | null;
}>;

export type SlackUserInfo = Readonly<{
  teamId: string | null;
  isStranger: boolean;
  displayName: string | null;
  realName: string | null;
}>;

/**
 * One person the installation workspace lists, with Slack's deleted accounts, bots and
 * Slackbot already left out; a person with neither name is left out too, so a
 * screen never has to show a raw id.
 */
export type SlackTeamUser = Readonly<{
  userId: string;
  teamId: string | null;
  realName: string | null;
  displayName: string | null;
  title: string | null;
}>;

export type SlackMessageMetadata = Readonly<{
  eventType: string;
  eventPayload: Readonly<Record<string, string>>;
}>;

export type SlackPort = Readonly<{
  authTest(): Promise<SlackResult<SlackAuthIdentity>>;
  createPrivateChannel(
    input: Readonly<{ name: string }>,
  ): Promise<SlackResult<Readonly<{ channelId: string }>>>;
  inviteSharedByEmail(
    input: Readonly<{ channelId: string; email: string }>,
  ): Promise<SlackResult<Readonly<{ inviteId: string }>>>;
  inviteSharedByUserIds(
    input: Readonly<{ channelId: string; userIds: readonly string[] }>,
  ): Promise<SlackResult<Readonly<{ inviteId: string }>>>;
  inviteMembers(
    input: Readonly<{ channelId: string; userIds: readonly string[] }>,
  ): Promise<SlackResult<Record<string, never>>>;
  getChannelInfo(
    input: Readonly<{ channelId: string }>,
  ): Promise<SlackResult<SlackChannelInfo>>;
  unarchiveChannel(
    input: Readonly<{ channelId: string }>,
  ): Promise<SlackResult<Record<string, never>>>;
  listChannelHistory(
    input: Readonly<{ channelId: string; cursor?: string }>,
  ): Promise<
    SlackResult<
      Readonly<{
        messages: readonly SlackThreadMessage[];
        nextCursor: string | null;
        hasMore: boolean;
      }>
    >
  >;
  listThreadReplies(
    input: Readonly<{
      channelId: string;
      threadTs: string;
      cursor?: string;
      oldest?: string;
    }>,
  ): Promise<
    SlackResult<
      Readonly<{
        messages: readonly SlackThreadMessage[];
        nextCursor: string | null;
        hasMore?: boolean;
      }>
    >
  >;
  getUserInfo(
    input: Readonly<{ userId: string }>,
  ): Promise<SlackResult<SlackUserInfo>>;
  listTeamUsers(
    input: Readonly<{ teamId: string; cursor?: string }>,
  ): Promise<
    SlackResult<
      Readonly<{ users: readonly SlackTeamUser[]; nextCursor: string | null }>
    >
  >;
  postMessage(
    input: Readonly<{
      channelId: string;
      text: string;
      blocks?: readonly unknown[];
      threadTs?: string;
      metadata?: SlackMessageMetadata;
      /** Explicitly disable Slack parsing for frozen email text. */
      plainText?: boolean;
    }>,
  ): Promise<SlackResult<Readonly<{ ts: string }>>>;
  updateMessage(
    input: Readonly<{
      channelId: string;
      ts: string;
      text: string;
      blocks?: readonly unknown[];
      plainText?: boolean;
    }>,
  ): Promise<SlackResult<Readonly<{ ts: string }>>>;
  postEphemeral(
    input: Readonly<{ channelId: string; userId: string; text: string }>,
  ): Promise<SlackResult<Record<string, never>>>;
  openView(
    input: Readonly<{ triggerId: string; view: unknown }>,
  ): Promise<SlackResult<Readonly<{ viewId: string }>>>;
  getPermalink(
    input: Readonly<{ channelId: string; ts: string }>,
  ): Promise<SlackResult<Readonly<{ permalink: string }>>>;
  /** `conversations.list` over private channels, so a crash after `conversations.create` can find what it made. */
  findChannelByName(
    input: Readonly<{ name: string }>,
  ): Promise<SlackResult<Readonly<{ channelId: string | null }>>>;
}>;

export type SlackPortMethod = keyof SlackPort;

export const slackPortMethods = Object.freeze([
  "authTest",
  "createPrivateChannel",
  "inviteSharedByEmail",
  "inviteSharedByUserIds",
  "inviteMembers",
  "getChannelInfo",
  "unarchiveChannel",
  "listChannelHistory",
  "listThreadReplies",
  "getUserInfo",
  "listTeamUsers",
  "postMessage",
  "updateMessage",
  "postEphemeral",
  "openView",
  "getPermalink",
  "findChannelByName",
] as const satisfies readonly SlackPortMethod[]);

export const slackProviderNotConfiguredError = "provider_not_configured";

const notConfigured = async (): Promise<SlackCallFailure> =>
  Object.freeze({ ok: false, error: slackProviderNotConfiguredError });

/** The port every composition injects until `SLACK_BOT_TOKEN` is configured. */
export const unavailableSlackPort: SlackPort = Object.freeze({
  authTest: notConfigured,
  createPrivateChannel: notConfigured,
  inviteSharedByEmail: notConfigured,
  inviteSharedByUserIds: notConfigured,
  inviteMembers: notConfigured,
  getChannelInfo: notConfigured,
  unarchiveChannel: notConfigured,
  listChannelHistory: notConfigured,
  listThreadReplies: notConfigured,
  getUserInfo: notConfigured,
  listTeamUsers: notConfigured,
  postMessage: notConfigured,
  updateMessage: notConfigured,
  postEphemeral: notConfigured,
  openView: notConfigured,
  getPermalink: notConfigured,
  findChannelByName: notConfigured,
});
