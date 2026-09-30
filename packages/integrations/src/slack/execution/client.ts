import type { SlackPort, SlackThreadMessage } from "@provena/application";
import {
  slackAuthTestResponseSchema,
  slackChatGetPermalinkResponseSchema,
  slackChatPostMessageResponseSchema,
  slackChatUpdateResponseSchema,
  slackConversationsCreateResponseSchema,
  slackConversationsInfoResponseSchema,
  slackConversationsHistoryResponseSchema,
  slackConversationsInviteResponseSchema,
  slackConversationsInviteSharedResponseSchema,
  slackConversationsListResponseSchema,
  slackConversationsRepliesResponseSchema,
  slackConversationsUnarchiveResponseSchema,
  slackUsersInfoResponseSchema,
} from "@provena/contracts";
import type { z } from "zod";

import {
  createSlackCall,
  emptyToNull,
  listTeamUsersWith,
  mapResult,
  openViewWith,
  postEphemeralWith,
  success,
  type SlackClientOptions,
} from "./call.ts";

/** Slack lists private channels a thousand at a time at most. */
const conversationsListPageSize = 1000;
const threadRepliesPageSize = 200;

function nextCursor(
  metadata: Readonly<{ next_cursor?: string | null }> | null | undefined,
): string | null {
  return emptyToNull(metadata?.next_cursor);
}

function mapThreadMessage(
  message: z.infer<
    typeof slackConversationsRepliesResponseSchema
  >["messages"][number],
): SlackThreadMessage {
  return Object.freeze({
    ts: message.ts,
    userId: emptyToNull(message.user),
    botId: emptyToNull(message.bot_id),
    text: message.text ?? "",
    edited: message.edited !== undefined && message.edited !== null,
    editedAt: message.edited?.ts ?? null,
    threadTs: emptyToNull(message.thread_ts),
    ...(message.metadata == null
      ? {}
      : {
          metadata: {
            eventType: message.metadata.event_type,
            eventPayload: Object.fromEntries(
              Object.entries(message.metadata.event_payload).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            ),
          },
        }),
    files: (message.files ?? []).map((file) =>
      Object.freeze({
        name: file.name ?? "",
        mimetype: emptyToNull(file.mimetype),
        permalink: emptyToNull(file.permalink),
      }),
    ),
  });
}

/**
 * `SlackPort` over Slack's Web API. Every method is one form-encoded POST,
 * parsed against the contracts schema for that method, with Slack's own
 * `{ ok: false, error }` answer carried through as the failure token. An HTTP
 * 429 answers `ratelimited` with Slack's `Retry-After`; nothing here retries,
 * because the worker owns the durable claim a retry has to respect.
 */
export function createSlackClient(options: SlackClientOptions): SlackPort {
  const call = createSlackCall(options);

  return Object.freeze({
    authTest: async () =>
      mapResult(
        await call("auth.test", {}, slackAuthTestResponseSchema),
        (value) => ({
          teamId: value.team_id,
          enterpriseId: emptyToNull(value.enterprise_id),
          botUserId: value.user_id,
          teamName: emptyToNull(value.team),
        }),
      ),

    createPrivateChannel: async (input) =>
      mapResult(
        await call(
          "conversations.create",
          { name: input.name, is_private: true },
          slackConversationsCreateResponseSchema,
        ),
        (value) => ({ channelId: value.channel.id }),
      ),

    // `external_limited` defaults to true, which would make the invited person
    // a limited guest rather than a full member of the shared channel.
    inviteSharedByEmail: async (input) =>
      mapResult(
        await call(
          "conversations.inviteShared",
          {
            channel: input.channelId,
            emails: [input.email],
            external_limited: false,
          },
          slackConversationsInviteSharedResponseSchema,
        ),
        (value) => ({ inviteId: value.invite_id }),
      ),

    inviteSharedByUserIds: async (input) =>
      mapResult(
        await call(
          "conversations.inviteShared",
          {
            channel: input.channelId,
            user_ids: [...input.userIds],
            external_limited: false,
          },
          slackConversationsInviteSharedResponseSchema,
        ),
        (value) => ({ inviteId: value.invite_id }),
      ),

    inviteMembers: async (input) =>
      mapResult(
        await call(
          "conversations.invite",
          { channel: input.channelId, users: input.userIds.join(",") },
          slackConversationsInviteResponseSchema,
        ),
        () => ({}),
      ),

    getChannelInfo: async (input) =>
      mapResult(
        await call(
          "conversations.info",
          { channel: input.channelId },
          slackConversationsInfoResponseSchema,
        ),
        (value) => ({
          isPrivate: value.channel.is_private ?? false,
          isExtShared: value.channel.is_ext_shared ?? false,
          isArchived: value.channel.is_archived ?? false,
          sharedTeamIds: [...(value.channel.shared_team_ids ?? [])],
          name: emptyToNull(value.channel.name),
        }),
      ),

    unarchiveChannel: async (input) =>
      mapResult(
        await call(
          "conversations.unarchive",
          { channel: input.channelId },
          slackConversationsUnarchiveResponseSchema,
        ),
        () => ({}),
      ),

    listChannelHistory: async (input) =>
      mapResult(
        await call(
          "conversations.history",
          {
            channel: input.channelId,
            limit: threadRepliesPageSize,
            include_all_metadata: true,
            ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
          },
          slackConversationsHistoryResponseSchema,
        ),
        (value) => ({
          messages: value.messages.map(mapThreadMessage),
          nextCursor: nextCursor(value.response_metadata),
          hasMore: value.has_more ?? false,
        }),
      ),

    listThreadReplies: async (input) =>
      mapResult(
        await call(
          "conversations.replies",
          {
            channel: input.channelId,
            ts: input.threadTs,
            ...(input.oldest === undefined
              ? {}
              : { oldest: input.oldest, inclusive: true }),
            include_all_metadata: true,
            limit: threadRepliesPageSize,
            ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
          },
          slackConversationsRepliesResponseSchema,
        ),
        (value) => ({
          messages: value.messages.map(mapThreadMessage),
          hasMore: value.has_more ?? false,
          nextCursor: nextCursor(value.response_metadata),
        }),
      ),

    getUserInfo: async (input) =>
      mapResult(
        await call(
          "users.info",
          { user: input.userId },
          slackUsersInfoResponseSchema,
        ),
        (value) => ({
          teamId: emptyToNull(value.user.team_id),
          isStranger: value.user.is_stranger ?? false,
          displayName: emptyToNull(value.user.profile?.display_name),
          realName: emptyToNull(value.user.real_name),
        }),
      ),

    listTeamUsers: listTeamUsersWith(call),

    postMessage: async (input) =>
      mapResult(
        await call(
          "chat.postMessage",
          {
            channel: input.channelId,
            text: input.text,
            ...(input.plainText === true
              ? {
                  mrkdwn: false,
                  parse: "none",
                  link_names: false,
                  unfurl_links: false,
                  unfurl_media: false,
                }
              : {}),
            ...(input.blocks === undefined ? {} : { blocks: input.blocks }),
            ...(input.threadTs === undefined
              ? {}
              : { thread_ts: input.threadTs }),
            ...(input.metadata === undefined
              ? {}
              : {
                  metadata: {
                    event_type: input.metadata.eventType,
                    event_payload: input.metadata.eventPayload,
                  },
                }),
          },
          slackChatPostMessageResponseSchema,
        ),
        (value) => ({ ts: value.ts }),
      ),

    updateMessage: async (input) =>
      mapResult(
        await call(
          "chat.update",
          {
            channel: input.channelId,
            ts: input.ts,
            text: input.text,
            ...(input.plainText === true
              ? { mrkdwn: false, parse: "none", link_names: false }
              : {}),
            ...(input.blocks === undefined ? {} : { blocks: input.blocks }),
          },
          slackChatUpdateResponseSchema,
        ),
        (value) => ({ ts: value.ts }),
      ),

    postEphemeral: postEphemeralWith(call),

    openView: openViewWith(call),

    getPermalink: async (input) =>
      mapResult(
        await call(
          "chat.getPermalink",
          { channel: input.channelId, message_ts: input.ts },
          slackChatGetPermalinkResponseSchema,
        ),
        (value) => ({ permalink: value.permalink }),
      ),

    // Crash recovery only: a channel was created but its identifier was not
    // stored. Slack lowercases channel names, so the comparison does too.
    findChannelByName: async (input) => {
      const wanted = input.name.toLowerCase();
      let cursor: string | undefined;
      for (;;) {
        const page = await call(
          "conversations.list",
          {
            types: "private_channel",
            exclude_archived: false,
            limit: conversationsListPageSize,
            ...(cursor === undefined ? {} : { cursor }),
          },
          slackConversationsListResponseSchema,
        );
        if (!page.ok) return page;
        const match = page.value.channels.find(
          (channel) => channel.name?.toLowerCase() === wanted,
        );
        if (match !== undefined) return success({ channelId: match.id });
        const next = nextCursor(page.value.response_metadata);
        if (next === null) return success({ channelId: null });
        cursor = next;
      }
    },
  });
}
