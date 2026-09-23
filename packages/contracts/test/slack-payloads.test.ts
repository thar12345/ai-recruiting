import { describe, expect, it } from "vitest";

import {
  isKnownSlackEvent,
  isKnownSlackEventType,
  isKnownSlackInteractionType,
  isKnownSlackMessageSubtype,
  maximumSlackRequestBodyBytes,
  slackApiErrorSchema,
  slackApproveActionId,
  slackApproveModalCallbackId,
  slackApproveNoteActionId,
  slackApproveNoteBlockId,
  slackAuthTestResponseSchema,
  slackBlockActionsSchema,
  slackChatGetPermalinkResponseSchema,
  slackChatPostEphemeralResponseSchema,
  slackChatPostMessageResponseSchema,
  slackChatUpdateResponseSchema,
  slackConversationsCreateResponseSchema,
  slackConversationsInfoResponseSchema,
  slackConversationsInviteResponseSchema,
  slackConversationsInviteSharedResponseSchema,
  slackConversationsListResponseSchema,
  slackConversationsRepliesResponseSchema,
  slackConversationsUnarchiveResponseSchema,
  slackEventCallbackSchema,
  slackEventSchema,
  slackInteractionPayloadSchema,
  slackPassActionId,
  slackPassModalCallbackId,
  slackPassNoteActionId,
  slackPassNoteBlockId,
  slackPassReasonsActionId,
  slackPassReasonsBlockId,
  slackUrlVerificationSchema,
  slackUsersInfoResponseSchema,
  slackUsersListResponseSchema,
  slackViewSubmissionSchema,
  slackViewsOpenResponseSchema,
} from "../src/index.ts";
import apiAuthTest from "./fixtures/slack/api-auth-test.json" with { type: "json" };
import apiChatGetPermalink from "./fixtures/slack/api-chat-get-permalink.json" with { type: "json" };
import apiChatPostEphemeral from "./fixtures/slack/api-chat-post-ephemeral.json" with { type: "json" };
import apiChatPostMessage from "./fixtures/slack/api-chat-post-message.json" with { type: "json" };
import apiChatUpdate from "./fixtures/slack/api-chat-update.json" with { type: "json" };
import apiConversationsCreate from "./fixtures/slack/api-conversations-create.json" with { type: "json" };
import apiConversationsInfo from "./fixtures/slack/api-conversations-info.json" with { type: "json" };
import apiConversationsInvite from "./fixtures/slack/api-conversations-invite.json" with { type: "json" };
import apiConversationsInviteShared from "./fixtures/slack/api-conversations-invite-shared.json" with { type: "json" };
import apiConversationsList from "./fixtures/slack/api-conversations-list.json" with { type: "json" };
import apiConversationsReplies from "./fixtures/slack/api-conversations-replies.json" with { type: "json" };
import apiConversationsUnarchive from "./fixtures/slack/api-conversations-unarchive.json" with { type: "json" };
import apiError from "./fixtures/slack/api-error.json" with { type: "json" };
import apiUsersInfo from "./fixtures/slack/api-users-info.json" with { type: "json" };
import apiUsersList from "./fixtures/slack/api-users-list.json" with { type: "json" };
import apiViewsOpen from "./fixtures/slack/api-views-open.json" with { type: "json" };
import blockActionsApprove from "./fixtures/slack/block-actions-approve.json" with { type: "json" };
import blockActionsPass from "./fixtures/slack/block-actions-pass.json" with { type: "json" };
import eventChannelArchive from "./fixtures/slack/event-channel-archive.json" with { type: "json" };
import eventChannelUnshared from "./fixtures/slack/event-channel-unshared.json" with { type: "json" };
import eventInviteAccepted from "./fixtures/slack/event-invite-accepted.json" with { type: "json" };
import eventMemberJoined from "./fixtures/slack/event-member-joined.json" with { type: "json" };
import eventMemberLeft from "./fixtures/slack/event-member-left.json" with { type: "json" };
import eventMessage from "./fixtures/slack/event-message.json" with { type: "json" };
import eventMessageChanged from "./fixtures/slack/event-message-changed.json" with { type: "json" };
import eventMessageDeleted from "./fixtures/slack/event-message-deleted.json" with { type: "json" };
import urlVerification from "./fixtures/slack/url-verification.json" with { type: "json" };
import viewSubmissionApprove from "./fixtures/slack/view-submission-approve.json" with { type: "json" };
import viewSubmissionPass from "./fixtures/slack/view-submission-pass.json" with { type: "json" };
import viewSubmissionPassEmpty from "./fixtures/slack/view-submission-pass-empty.json" with { type: "json" };

const eventFixtures = [
  ["event-channel-archive", eventChannelArchive, "channel_archive"],
  ["event-channel-unshared", eventChannelUnshared, "channel_unshared"],
  [
    "event-invite-accepted",
    eventInviteAccepted,
    "shared_channel_invite_accepted",
  ],
  ["event-member-joined", eventMemberJoined, "member_joined_channel"],
  ["event-member-left", eventMemberLeft, "member_left_channel"],
  ["event-message", eventMessage, "message"],
  ["event-message-changed", eventMessageChanged, "message"],
  ["event-message-deleted", eventMessageDeleted, "message"],
] as const;

function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([entry]) => entry !== key),
  );
}

describe("Slack request bodies", () => {
  it("bounds the body the way the Instantly intake does", () => {
    expect(maximumSlackRequestBodyBytes).toBe(65_536);
  });

  it("answers URL verification from the challenge alone", () => {
    const parsed = slackUrlVerificationSchema.parse(urlVerification);
    expect(parsed).toEqual({
      challenge: urlVerification.challenge,
      type: "url_verification",
    });
    expect(
      slackUrlVerificationSchema.safeParse({
        ...urlVerification,
        challenge: 12_345,
      }).success,
    ).toBe(false);
    expect(
      slackUrlVerificationSchema.safeParse(
        without(urlVerification, "challenge"),
      ).success,
    ).toBe(false);
  });

  describe.each(eventFixtures)("%s", (_, fixture, eventType) => {
    it("parses as an event callback of the expected type", () => {
      const parsed = slackEventCallbackSchema.parse(fixture);
      expect(parsed.type).toBe("event_callback");
      expect(parsed.event_id).toBe(fixture.event_id);
      expect(parsed.team_id).toBe("T0PROVENA");
      expect(parsed.event.type).toBe(eventType);
      expect(isKnownSlackEvent(parsed.event)).toBe(true);
    });

    it("refuses the callback without its event id", () => {
      expect(
        slackEventCallbackSchema.safeParse(without(fixture, "event_id"))
          .success,
      ).toBe(false);
    });

    it("keeps only the named fields of the event", () => {
      const parsed = slackEventCallbackSchema.parse(fixture);
      expect(parsed).not.toHaveProperty("token");
      expect(parsed).not.toHaveProperty("authorizations");
      expect(parsed.event).not.toHaveProperty("event_ts");
      expect(parsed.event).not.toHaveProperty("blocks");
    });
  });

  it("reads an external client's message with its files", () => {
    const parsed = slackEventCallbackSchema.parse(eventMessage);
    expect(parsed.is_ext_shared_channel).toBe(true);
    expect(parsed.event).toEqual({
      channel: "C0CHANNEL1",
      files: [
        {
          mimetype: "application/pdf",
          name: "synthetic-notes.pdf",
          permalink:
            "https://synthetic.slack.com/files/U0CLIENT1/F0FILE1/synthetic-notes.pdf",
        },
      ],
      subtype: "file_share",
      team: "T0WARP",
      text: "Thanks, we would like to meet this candidate next week.",
      thread_ts: "1758999000.000200",
      ts: "1759000001.000100",
      type: "message",
      user: "U0CLIENT1",
      user_team: "T0WARP",
    });
  });

  it("reads an edit through the nested message and its previous copy", () => {
    const { event } = slackEventCallbackSchema.parse(eventMessageChanged);
    // The fallback member types `type` as a string, so a consumer narrows
    // through the guard before switching on the literal.
    if (!isKnownSlackEvent(event) || event.type !== "message") {
      throw new Error("expected a message event");
    }
    expect(event.subtype).toBe("message_changed");
    expect(event.message).toMatchObject({
      edited: { ts: "1759000002.000000", user: "U0CLIENT1" },
      ts: "1759000001.000100",
      user_team: "T0WARP",
    });
    expect(event.previous_message?.ts).toBe("1759000001.000100");
  });

  it("reads a deletion by the deleted timestamp", () => {
    const { event } = slackEventCallbackSchema.parse(eventMessageDeleted);
    if (!isKnownSlackEvent(event) || event.type !== "message") {
      throw new Error("expected a message event");
    }
    expect(event.subtype).toBe("message_deleted");
    expect(event.deleted_ts).toBe("1759000001.000100");
    expect(event.previous_message?.ts).toBe("1759000001.000100");
  });

  it("refuses a message without its channel rather than reading it as unknown", () => {
    const event = without(eventMessage.event, "channel");
    expect(slackEventSchema.safeParse(event).success).toBe(false);
    expect(
      slackEventSchema.safeParse({ ...eventMessage.event, ts: "not-a-ts" })
        .success,
    ).toBe(false);
  });

  it("tolerates a message subtype it does not act on", () => {
    const parsed = slackEventSchema.parse({
      ...eventMessage.event,
      subtype: "pinned_item",
    });
    expect(parsed.type).toBe("message");
    expect(isKnownSlackMessageSubtype("pinned_item")).toBe(false);
    expect(isKnownSlackMessageSubtype("message_changed")).toBe(true);
    expect(
      slackEventSchema.safeParse({
        ...eventMessage.event,
        subtype: "Not A Type",
      }).success,
    ).toBe(false);
  });

  it("reads a Slack Connect acceptance by its ids and drops the recipient address", () => {
    const parsed = slackEventCallbackSchema.parse(eventInviteAccepted);
    expect(parsed.is_ext_shared_channel).toBeUndefined();
    expect(parsed.event).toEqual({
      accepting_user: { id: "U0CLIENT1", team_id: "T0WARP" },
      channel: { id: "C0CHANNEL1" },
      invite: { id: "I0INVITE1" },
      type: "shared_channel_invite_accepted",
    });
    expect(JSON.stringify(parsed)).not.toContain("example.invalid");
    expect(JSON.stringify(parsed)).not.toContain("Client Synthetic");
  });

  it("reads an unsharing by the team that left", () => {
    const parsed = slackEventCallbackSchema.parse(eventChannelUnshared);
    expect(parsed.event).toEqual({
      channel: "C0CHANNEL1",
      is_ext_shared: false,
      previously_connected_team_id: "T0WARP",
      type: "channel_unshared",
    });
  });

  it("reads membership changes with the team the person belongs to", () => {
    expect(slackEventCallbackSchema.parse(eventMemberJoined).event).toEqual({
      channel: "C0CHANNEL1",
      inviter: "U0PROVENA1",
      team: "T0WARP",
      type: "member_joined_channel",
      user: "U0CLIENT1",
    });
    expect(slackEventCallbackSchema.parse(eventMemberLeft).event).toEqual({
      channel: "C0CHANNEL1",
      team: "T0PROVENA",
      type: "member_left_channel",
      user: "U0PROVENA1",
    });
  });

  it("parses an unknown event type into its bare type so it can be finalised as informational", () => {
    const parsed = slackEventCallbackSchema.parse({
      ...eventMessage,
      event: {
        channel: "C0CHANNEL1",
        event_ts: "1759000020.000100",
        type: "reaction_added",
        user: "U0CLIENT1",
      },
    });
    expect(parsed.event).toEqual({ type: "reaction_added" });
    expect(isKnownSlackEvent(parsed.event)).toBe(false);
    expect(isKnownSlackEventType("reaction_added")).toBe(false);
    expect(slackEventSchema.safeParse({ type: "Reaction Added" }).success).toBe(
      false,
    );
    expect(slackEventSchema.safeParse({ type: "" }).success).toBe(false);
  });
});

describe("Slack interactions", () => {
  it("pins the action and callback ids the card and modals use", () => {
    expect(slackApproveActionId).toBe("submission.approve.v1");
    expect(slackPassActionId).toBe("submission.pass.v1");
    expect(slackApproveModalCallbackId).toBe("submission.approve_modal.v1");
    expect(slackPassModalCallbackId).toBe("submission.pass_modal.v1");
    expect([slackPassReasonsBlockId, slackPassReasonsActionId]).toEqual([
      "pass_reasons",
      "reasons",
    ]);
    expect([slackPassNoteBlockId, slackPassNoteActionId]).toEqual([
      "pass_note",
      "note",
    ]);
    expect([slackApproveNoteBlockId, slackApproveNoteActionId]).toEqual([
      "approve_note",
      "note",
    ]);
  });

  it.each([
    ["approve", blockActionsApprove, slackApproveActionId],
    ["pass", blockActionsPass, slackPassActionId],
  ] as const)("reads the %s button press", (_, fixture, actionId) => {
    const parsed = slackBlockActionsSchema.parse(fixture);
    expect(parsed).toEqual({
      actions: [
        {
          action_id: actionId,
          block_id: "decision",
          type: "button",
          value: fixture.actions[0]?.value,
        },
      ],
      channel: { id: "C0CHANNEL1" },
      enterprise: null,
      is_ext_shared_channel: true,
      message: { ts: "1758999000.000200" },
      team: { id: "T0PROVENA" },
      trigger_id: fixture.trigger_id,
      type: "block_actions",
      user: {
        id: "U0CLIENT1",
        name: "client.synthetic",
        team_id: "T0WARP",
        username: "client.synthetic",
      },
    });
    expect(slackInteractionPayloadSchema.parse(fixture)).toEqual(parsed);
  });

  it("refuses an action without its action id and a press without a trigger", () => {
    const [action] = blockActionsApprove.actions;
    expect(
      slackBlockActionsSchema.safeParse({
        ...blockActionsApprove,
        actions: [without(action ?? {}, "action_id")],
      }).success,
    ).toBe(false);
    expect(
      slackBlockActionsSchema.safeParse({ ...blockActionsApprove, actions: [] })
        .success,
    ).toBe(false);
    expect(
      slackBlockActionsSchema.safeParse(
        without(blockActionsApprove, "trigger_id"),
      ).success,
    ).toBe(false);
    expect(
      slackBlockActionsSchema.safeParse(without(blockActionsApprove, "user"))
        .success,
    ).toBe(false);
  });

  it("reads an approve modal submission by callback id and typed state", () => {
    const parsed = slackViewSubmissionSchema.parse(viewSubmissionApprove);
    expect(parsed.view.callback_id).toBe(slackApproveModalCallbackId);
    expect(parsed.view.id).toBe("V0VIEW1");
    expect(parsed.view.private_metadata).toBe(
      viewSubmissionApprove.view.private_metadata,
    );
    expect(parsed.view.state.values).toEqual({
      approve_note: {
        note: {
          type: "plain_text_input",
          value: "Please set up a call for Thursday afternoon.",
        },
      },
    });
    expect(parsed.view).not.toHaveProperty("blocks");
    expect(parsed.view).not.toHaveProperty("hash");
  });

  it("reads a pass modal's reasons and note, and an empty one as empty", () => {
    const parsed = slackViewSubmissionSchema.parse(viewSubmissionPass);
    expect(parsed.view.callback_id).toBe(slackPassModalCallbackId);
    expect(
      parsed.view.state.values[slackPassReasonsBlockId]?.[
        slackPassReasonsActionId
      ],
    ).toEqual({
      selected_options: [{ value: "too_senior" }, { value: "already_known" }],
      type: "checkboxes",
    });
    expect(
      parsed.view.state.values[slackPassNoteBlockId]?.[slackPassNoteActionId],
    ).toEqual({
      type: "plain_text_input",
      value: "We interviewed this person last year.",
    });

    const empty = slackViewSubmissionSchema.parse(viewSubmissionPassEmpty);
    expect(
      empty.view.state.values[slackPassReasonsBlockId]?.[
        slackPassReasonsActionId
      ],
    ).toEqual({ selected_options: [], type: "checkboxes" });
    expect(
      empty.view.state.values[slackPassNoteBlockId]?.[slackPassNoteActionId],
    ).toEqual({ type: "plain_text_input", value: null });
  });

  it("refuses a view without its callback id or its state", () => {
    expect(
      slackViewSubmissionSchema.safeParse({
        ...viewSubmissionPass,
        view: without(viewSubmissionPass.view, "callback_id"),
      }).success,
    ).toBe(false);
    expect(
      slackViewSubmissionSchema.safeParse({
        ...viewSubmissionPass,
        view: without(viewSubmissionPass.view, "state"),
      }).success,
    ).toBe(false);
    expect(
      slackViewSubmissionSchema.safeParse({
        ...viewSubmissionPass,
        view: {
          ...viewSubmissionPass.view,
          state: { values: { pass_note: { note: { value: "no type" } } } },
        },
      }).success,
    ).toBe(false);
  });

  it("parses an unknown interaction type into its bare type", () => {
    const parsed = slackInteractionPayloadSchema.parse({
      ...viewSubmissionPass,
      type: "view_closed",
    });
    expect(parsed).toEqual({ type: "view_closed" });
    expect(isKnownSlackInteractionType("view_closed")).toBe(false);
    expect(isKnownSlackInteractionType("block_actions")).toBe(true);
    // A malformed known interaction is refused, not read as unknown.
    expect(
      slackInteractionPayloadSchema.safeParse({
        ...viewSubmissionPass,
        view: without(viewSubmissionPass.view, "callback_id"),
      }).success,
    ).toBe(false);
  });
});

describe("Slack Web API responses", () => {
  it("reads an error by its code alone", () => {
    expect(slackApiErrorSchema.parse(apiError)).toEqual({
      error: "name_taken",
      ok: false,
    });
    expect(slackApiErrorSchema.safeParse(apiAuthTest).success).toBe(false);
    expect(
      slackApiErrorSchema.safeParse({ error: "Name Taken", ok: false }).success,
    ).toBe(false);
  });

  it.each([
    ["auth.test", slackAuthTestResponseSchema, apiAuthTest],
    [
      "conversations.create",
      slackConversationsCreateResponseSchema,
      apiConversationsCreate,
    ],
    [
      "conversations.inviteShared",
      slackConversationsInviteSharedResponseSchema,
      apiConversationsInviteShared,
    ],
    [
      "conversations.invite",
      slackConversationsInviteResponseSchema,
      apiConversationsInvite,
    ],
    [
      "conversations.info",
      slackConversationsInfoResponseSchema,
      apiConversationsInfo,
    ],
    [
      "conversations.unarchive",
      slackConversationsUnarchiveResponseSchema,
      apiConversationsUnarchive,
    ],
    [
      "conversations.replies",
      slackConversationsRepliesResponseSchema,
      apiConversationsReplies,
    ],
    ["users.info", slackUsersInfoResponseSchema, apiUsersInfo],
    ["users.list", slackUsersListResponseSchema, apiUsersList],
    [
      "chat.postMessage",
      slackChatPostMessageResponseSchema,
      apiChatPostMessage,
    ],
    ["chat.update", slackChatUpdateResponseSchema, apiChatUpdate],
    [
      "chat.postEphemeral",
      slackChatPostEphemeralResponseSchema,
      apiChatPostEphemeral,
    ],
    ["views.open", slackViewsOpenResponseSchema, apiViewsOpen],
    [
      "chat.getPermalink",
      slackChatGetPermalinkResponseSchema,
      apiChatGetPermalink,
    ],
    [
      "conversations.list",
      slackConversationsListResponseSchema,
      apiConversationsList,
    ],
  ] as const)(
    "parses the %s fixture and refuses the error shape",
    (_, schema, fixture) => {
      expect(schema.safeParse(fixture).success).toBe(true);
      expect(schema.safeParse(apiError).success).toBe(false);
      expect(schema.safeParse({ ...fixture, ok: false }).success).toBe(false);
    },
  );

  it("reads the identity auth.test answers with", () => {
    expect(slackAuthTestResponseSchema.parse(apiAuthTest)).toEqual({
      ok: true,
      team: "Provena Synthetic",
      team_id: "T0PROVENA",
      user_id: "U0PROVENA1",
    });
  });

  it("reads a channel's sharing state", () => {
    expect(
      slackConversationsInfoResponseSchema.parse(apiConversationsInfo),
    ).toEqual({
      channel: {
        id: "C0CHANNEL1",
        is_archived: false,
        is_ext_shared: true,
        is_private: true,
        name: "warp-provena",
        shared_team_ids: ["T0PROVENA", "T0WARP"],
      },
      ok: true,
    });
    expect(
      slackConversationsInfoResponseSchema.safeParse({
        ok: true,
        channel: { id: "C0CHANNEL1", name: "warp-provena" },
      }).success,
    ).toBe(false);
  });

  it("reads a thread page with its cursor and each message's files", () => {
    const parsed = slackConversationsRepliesResponseSchema.parse(
      apiConversationsReplies,
    );
    expect(parsed.has_more).toBe(true);
    expect(parsed.response_metadata?.next_cursor).toBe(
      "bmV4dF90czoxNzU5MDAwMDEyMDAwMTAw",
    );
    expect(parsed.messages.map((message) => message.ts)).toEqual([
      "1758999000.000200",
      "1759000001.000100",
      "1759000012.000100",
    ]);
    expect(parsed.messages[0]).toEqual({
      bot_id: "B0BOT1",
      subtype: "bot_message",
      text: "Synthetic Candidate for Staff Engineer",
      thread_ts: "1758999000.000200",
      ts: "1758999000.000200",
    });
    expect(parsed.messages[1]?.edited).toEqual({
      ts: "1759000002.000000",
      user: "U0CLIENT1",
    });
    expect(parsed.messages[2]?.files).toEqual([
      {
        mimetype: "application/pdf",
        name: "synthetic-notes.pdf",
        permalink:
          "https://synthetic.slack.com/files/U0CLIENT1/F0FILE1/synthetic-notes.pdf",
      },
    ]);
  });

  it("reads a user's team and stranger flag and drops the address on the profile", () => {
    const parsed = slackUsersInfoResponseSchema.parse(apiUsersInfo);
    expect(parsed.user).toEqual({
      id: "U0CLIENT1",
      is_stranger: true,
      profile: {
        display_name: "client.synthetic",
        real_name: "Client Synthetic",
        title: "Head of Talent",
      },
      real_name: "Client Synthetic",
      team_id: "T0WARP",
    });
    expect(JSON.stringify(parsed)).not.toContain("example.invalid");
  });

  it("reads a team's members and an empty cursor as the last page", () => {
    const parsed = slackUsersListResponseSchema.parse(apiUsersList);
    expect(parsed.members.map((member) => member.id)).toEqual([
      "U0PROVENA1",
      "U0PROVENA2",
      "U0PROVENA3",
    ]);
    expect(parsed.members[1]?.is_bot).toBe(true);
    expect(parsed.members[2]?.deleted).toBe(true);
    expect(parsed.response_metadata?.next_cursor).toBeNull();
    expect(JSON.stringify(parsed)).not.toContain("example.invalid");
  });

  it("reads the timestamps and ids the posting methods answer with", () => {
    expect(
      slackChatPostMessageResponseSchema.parse(apiChatPostMessage),
    ).toEqual({
      channel: "C0CHANNEL1",
      ok: true,
      ts: "1758999000.000200",
    });
    expect(slackChatUpdateResponseSchema.parse(apiChatUpdate)).toEqual({
      channel: "C0CHANNEL1",
      ok: true,
      ts: "1758999000.000200",
    });
    expect(
      slackChatPostEphemeralResponseSchema.parse(apiChatPostEphemeral),
    ).toEqual({
      message_ts: "1759000014.000100",
      ok: true,
    });
    expect(slackViewsOpenResponseSchema.parse(apiViewsOpen)).toEqual({
      ok: true,
      view: { id: "V0VIEW1" },
    });
    expect(
      slackChatGetPermalinkResponseSchema.parse(apiChatGetPermalink),
    ).toEqual({
      channel: "C0CHANNEL1",
      ok: true,
      permalink:
        "https://provena-synthetic.slack.com/archives/C0CHANNEL1/p1758999000000200",
    });
    expect(
      slackConversationsCreateResponseSchema.parse(apiConversationsCreate),
    ).toEqual({
      channel: { id: "C0CHANNEL1" },
      ok: true,
    });
    expect(
      slackConversationsInviteSharedResponseSchema.parse(
        apiConversationsInviteShared,
      ),
    ).toEqual({ invite_id: "I0INVITE1", ok: true });
  });

  it("reads a channel listing by id and name with its cursor", () => {
    const parsed =
      slackConversationsListResponseSchema.parse(apiConversationsList);
    expect(parsed.channels).toEqual([
      { id: "C0CHANNEL1", is_private: true, name: "warp-provena" },
      { id: "C0CHANNEL2", is_private: true, name: "acme-provena" },
    ]);
    expect(parsed.response_metadata?.next_cursor).toBe("dGVhbTpDMENIQU5ORUwy");
  });
});
