import { z } from "zod";

/**
 * Boundary schemas for everything Slack sends Provena and everything Provena
 * reads back from Slack's Web API.
 *
 * Objects are plain `z.object`, which is tolerant of a key Slack adds and drops
 * it from the parsed value, so a parsed payload carries exactly the fields
 * named here: a recipient address on a shared-channel invite or the full
 * profile on a user record never reaches a caller that did not ask for it. A
 * field a caller reads is required, so a field Slack removes fails the parse
 * instead of producing a value with a hole in it.
 */

const maximumIdentifierLength = 64;
const maximumTextLength = 40_000;
const maximumFileNameLength = 255;
const maximumMimeTypeLength = 255;
const maximumUrlLength = 2_048;
const maximumActionValueLength = 2_000;
const maximumPrivateMetadataLength = 3_000;
const maximumStateEntries = 100;
const maximumSelectedOptions = 100;
const maximumActionsPerInteraction = 25;
const maximumFilesPerMessage = 100;
const maximumMessagesPerPage = 1_000;
const maximumUsersPerPage = 1_000;
const maximumChannelsPerPage = 1_000;
const maximumChallengeLength = 500;
export const maximumSlackRequestBodyBytes = 64 * 1_024;

export const slackApproveActionId = "submission.approve.v1" as const;
export const slackPassActionId = "submission.pass.v1" as const;
export const slackApproveModalCallbackId =
  "submission.approve_modal.v1" as const;
export const slackPassModalCallbackId = "submission.pass_modal.v1" as const;
export const slackPassReasonsBlockId = "pass_reasons" as const;
export const slackPassReasonsActionId = "reasons" as const;
export const slackPassNoteBlockId = "pass_note" as const;
export const slackPassNoteActionId = "note" as const;
export const slackApproveNoteBlockId = "approve_note" as const;
export const slackApproveNoteActionId = "note" as const;

/** Slack ids are alphanumeric with a type prefix: `T…`, `U…`, `C…`, `B…`, `Ev…`. */
const slackId = z
  .string()
  .min(2)
  .max(maximumIdentifierLength)
  .regex(/^[A-Za-z0-9]+$/);
/** A message timestamp doubles as its id: epoch seconds, a dot, six digits. */
const slackTs = z.string().regex(/^\d{1,16}\.\d{1,6}$/);
const slackToken = z
  .string()
  .min(1)
  .max(maximumIdentifierLength)
  .regex(/^[a-z][a-z0-9_]*$/);
const slackOpaque = z.string().min(1).max(maximumActionValueLength);
const slackText = z.string().max(maximumTextLength);
const slackUrl = z.string().max(maximumUrlLength).pipe(z.url());
/** Slack writes an empty string where a next page is absent. */
const responseMetadata = z
  .object({
    next_cursor: z
      .string()
      .max(maximumUrlLength)
      .optional()
      .transform((value) =>
        value === undefined || value === "" ? null : value,
      ),
  })
  .optional();

export const slackUrlVerificationSchema = z.object({
  challenge: z.string().min(1).max(maximumChallengeLength),
  type: z.literal("url_verification"),
});

export type SlackUrlVerification = z.infer<typeof slackUrlVerificationSchema>;

export const slackMessageSubtypes = Object.freeze([
  "bot_message",
  "channel_archive",
  "channel_join",
  "channel_leave",
  "channel_unarchive",
  "file_share",
  "message_changed",
  "message_deleted",
  "thread_broadcast",
] as const);

export type SlackMessageSubtype = (typeof slackMessageSubtypes)[number];

export function isKnownSlackMessageSubtype(
  value: string,
): value is SlackMessageSubtype {
  return slackMessageSubtypes.some((subtype) => subtype === value);
}

/**
 * Slack has more message subtypes than the ones a consumer acts on
 * (`pinned_item`, `channel_topic`, `huddle_thread`, …), and the Events API
 * delivers every one of them to a `message.*` subscriber. An unlisted subtype
 * parses as its own token rather than failing the whole message, so the
 * processor can finalise it as informational the way it does an unknown event.
 */
const slackMessageSubtype = z.union([z.enum(slackMessageSubtypes), slackToken]);

const slackFileSchema = z.object({
  mimetype: z.string().max(maximumMimeTypeLength).nullish(),
  name: z.string().max(maximumFileNameLength).nullish(),
  permalink: slackUrl.nullish(),
});

export type SlackFile = z.infer<typeof slackFileSchema>;

const slackEditedSchema = z.object({
  ts: slackTs,
  user: slackId.optional(),
});

/** The message body Slack nests under `message` and `previous_message`. */
const slackMessageBodySchema = z.object({
  metadata: z
    .object({
      event_type: z.string().max(256),
      event_payload: z.record(z.string(), z.unknown()),
    })
    .nullish(),
  bot_id: slackId.optional(),
  edited: slackEditedSchema.optional(),
  files: z.array(slackFileSchema).max(maximumFilesPerMessage).optional(),
  subtype: slackMessageSubtype.optional(),
  team: slackId.optional(),
  text: slackText.optional(),
  thread_ts: slackTs.optional(),
  ts: slackTs,
  user: slackId.optional(),
  user_team: slackId.optional(),
});

export type SlackMessageBody = z.infer<typeof slackMessageBodySchema>;

const slackMessageEventSchema = slackMessageBodySchema.extend({
  channel: slackId,
  deleted_ts: slackTs.optional(),
  message: slackMessageBodySchema.optional(),
  previous_message: slackMessageBodySchema.optional(),
  type: z.literal("message"),
});

const slackMembershipEventSchema = z.object({
  channel: slackId,
  inviter: slackId.optional(),
  team: slackId.optional(),
  user: slackId,
});

const slackChannelLifecycleEventSchema = z.object({
  channel: slackId,
  user: slackId.optional(),
});

/** Every Slack Connect invite event names the invite and the channel; the rest is people. */
const slackSharedChannelInviteEventSchema = z.object({
  accepting_user: z
    .object({ id: slackId, team_id: slackId.optional() })
    .optional(),
  approving_user: z
    .object({ id: slackId, team_id: slackId.optional() })
    .optional(),
  channel: z.object({ id: slackId }),
  declining_user: z
    .object({ id: slackId, team_id: slackId.optional() })
    .optional(),
  invite: z.object({ id: slackId }),
});

export const slackEventTypes = Object.freeze([
  "channel_archive",
  "channel_shared",
  "channel_unarchive",
  "channel_unshared",
  "member_joined_channel",
  "member_left_channel",
  "message",
  "shared_channel_invite_accepted",
  "shared_channel_invite_approved",
  "shared_channel_invite_declined",
  "shared_channel_invite_received",
] as const);

export type SlackEventType = (typeof slackEventTypes)[number];

export function isKnownSlackEventType(value: string): value is SlackEventType {
  return slackEventTypes.some((type) => type === value);
}

const slackKnownEventSchema = z.discriminatedUnion("type", [
  slackMessageEventSchema,
  slackMembershipEventSchema.extend({
    type: z.literal("member_joined_channel"),
  }),
  slackMembershipEventSchema.extend({ type: z.literal("member_left_channel") }),
  slackChannelLifecycleEventSchema.extend({
    type: z.literal("channel_archive"),
  }),
  slackChannelLifecycleEventSchema.extend({
    type: z.literal("channel_unarchive"),
  }),
  z.object({
    channel: slackId,
    connected_team_id: slackId.optional(),
    is_ext_shared: z.boolean().optional(),
    type: z.literal("channel_shared"),
  }),
  z.object({
    channel: slackId,
    is_ext_shared: z.boolean(),
    previously_connected_team_id: slackId.optional(),
    type: z.literal("channel_unshared"),
  }),
  slackSharedChannelInviteEventSchema.extend({
    type: z.literal("shared_channel_invite_accepted"),
  }),
  slackSharedChannelInviteEventSchema.extend({
    type: z.literal("shared_channel_invite_approved"),
  }),
  slackSharedChannelInviteEventSchema.extend({
    type: z.literal("shared_channel_invite_declined"),
  }),
  slackSharedChannelInviteEventSchema.extend({
    type: z.literal("shared_channel_invite_received"),
  }),
]);

export type SlackKnownEvent = z.infer<typeof slackKnownEventSchema>;

/**
 * The fallback refuses a known type on purpose: without that, a malformed
 * `message` would slide into this branch and be finalised as informational
 * instead of being refused.
 */
const slackUnknownEventSchema = z.object({
  type: slackToken.refine((value) => !isKnownSlackEventType(value)),
});

export type SlackUnknownEvent = z.infer<typeof slackUnknownEventSchema>;

export const slackEventSchema = z.union([
  slackKnownEventSchema,
  slackUnknownEventSchema,
]);

export type SlackEvent = z.infer<typeof slackEventSchema>;

export function isKnownSlackEvent(event: SlackEvent): event is SlackKnownEvent {
  return isKnownSlackEventType(event.type);
}

export const slackEventCallbackSchema = z.object({
  event: slackEventSchema,
  event_id: slackId,
  event_time: z.number().int().nonnegative(),
  is_ext_shared_channel: z.boolean().optional(),
  team_id: slackId,
  type: z.literal("event_callback"),
});

export type SlackEventCallback = z.infer<typeof slackEventCallbackSchema>;

const slackInteractionUserSchema = z.object({
  id: slackId,
  name: z.string().max(maximumIdentifierLength).optional(),
  team_id: slackId.optional(),
  username: z.string().max(maximumIdentifierLength).optional(),
});

const slackInteractionBaseSchema = z.object({
  enterprise: z.object({ id: slackId }).nullish(),
  is_ext_shared_channel: z.boolean().optional(),
  team: z.object({ id: slackId }).nullable(),
  user: slackInteractionUserSchema,
});

export const slackBlockActionsSchema = slackInteractionBaseSchema.extend({
  actions: z
    .array(
      z.object({
        action_id: slackOpaque,
        block_id: slackOpaque.optional(),
        type: slackToken.optional(),
        value: slackOpaque.optional(),
      }),
    )
    .min(1)
    .max(maximumActionsPerInteraction),
  channel: z.object({ id: slackId }).optional(),
  message: z.object({ thread_ts: slackTs.optional(), ts: slackTs }).optional(),
  trigger_id: slackOpaque,
  type: z.literal("block_actions"),
});

export type SlackBlockActions = z.infer<typeof slackBlockActionsSchema>;

/**
 * One input's submitted state. `value` is null when a text input was left
 * empty; `selected_options` is what a checkbox group submits.
 */
const slackViewStateValueSchema = z.object({
  selected_options: z
    .array(z.object({ value: slackOpaque }))
    .max(maximumSelectedOptions)
    .optional(),
  type: slackToken,
  value: z.string().max(maximumTextLength).nullish(),
});

export type SlackViewStateValue = z.infer<typeof slackViewStateValueSchema>;

const boundedRecord = <Value extends z.ZodType>(value: Value) =>
  z
    .record(z.string().max(maximumIdentifierLength), value)
    .refine((record) => Object.keys(record).length <= maximumStateEntries);

export const slackViewStateValuesSchema = boundedRecord(
  boundedRecord(slackViewStateValueSchema),
);

export type SlackViewStateValues = z.infer<typeof slackViewStateValuesSchema>;

export const slackViewSubmissionSchema = slackInteractionBaseSchema.extend({
  trigger_id: slackOpaque.optional(),
  type: z.literal("view_submission"),
  view: z.object({
    callback_id: slackOpaque,
    id: slackId,
    private_metadata: z.string().max(maximumPrivateMetadataLength).optional(),
    state: z.object({ values: slackViewStateValuesSchema }),
  }),
});

export type SlackViewSubmission = z.infer<typeof slackViewSubmissionSchema>;

export const slackInteractionTypes = Object.freeze([
  "block_actions",
  "view_submission",
] as const);

export type SlackInteractionType = (typeof slackInteractionTypes)[number];

export function isKnownSlackInteractionType(
  value: string,
): value is SlackInteractionType {
  return slackInteractionTypes.some((type) => type === value);
}

const slackUnknownInteractionSchema = z.object({
  type: slackToken.refine((value) => !isKnownSlackInteractionType(value)),
});

export type SlackUnknownInteraction = z.infer<
  typeof slackUnknownInteractionSchema
>;

export const slackInteractionPayloadSchema = z.union([
  slackBlockActionsSchema,
  slackViewSubmissionSchema,
  slackUnknownInteractionSchema,
]);

export type SlackInteractionPayload = z.infer<
  typeof slackInteractionPayloadSchema
>;

export const slackApiErrorSchema = z.object({
  error: slackToken,
  ok: z.literal(false),
});

export type SlackApiError = z.infer<typeof slackApiErrorSchema>;

const slackApiOkSchema = z.object({ ok: z.literal(true) });

export const slackAuthTestResponseSchema = slackApiOkSchema.extend({
  enterprise_id: slackId.nullish(),
  team: z.string().max(maximumFileNameLength).nullish(),
  team_id: slackId,
  user_id: slackId,
});

export type SlackAuthTestResponse = z.infer<typeof slackAuthTestResponseSchema>;

export const slackConversationsCreateResponseSchema = slackApiOkSchema.extend({
  channel: z.object({ id: slackId }),
});

export type SlackConversationsCreateResponse = z.infer<
  typeof slackConversationsCreateResponseSchema
>;

export const slackConversationsInviteSharedResponseSchema =
  slackApiOkSchema.extend({
    invite_id: slackId,
  });

export type SlackConversationsInviteSharedResponse = z.infer<
  typeof slackConversationsInviteSharedResponseSchema
>;

export const slackConversationsInviteResponseSchema = slackApiOkSchema;

export type SlackConversationsInviteResponse = z.infer<
  typeof slackConversationsInviteResponseSchema
>;

export const slackConversationsInfoResponseSchema = slackApiOkSchema.extend({
  channel: z.object({
    id: slackId,
    is_archived: z.boolean(),
    is_ext_shared: z.boolean(),
    is_private: z.boolean(),
    name: z.string().max(maximumFileNameLength).nullish(),
    shared_team_ids: z.array(slackId).optional(),
  }),
});

export type SlackConversationsInfoResponse = z.infer<
  typeof slackConversationsInfoResponseSchema
>;

export const slackConversationsUnarchiveResponseSchema = slackApiOkSchema;

export type SlackConversationsUnarchiveResponse = z.infer<
  typeof slackConversationsUnarchiveResponseSchema
>;

export const slackConversationsRepliesResponseSchema = slackApiOkSchema.extend({
  has_more: z.boolean().optional(),
  messages: z.array(slackMessageBodySchema).max(maximumMessagesPerPage),
  response_metadata: responseMetadata,
});

export const slackConversationsHistoryResponseSchema =
  slackConversationsRepliesResponseSchema;

export type SlackConversationsRepliesResponse = z.infer<
  typeof slackConversationsRepliesResponseSchema
>;

export const slackUsersInfoResponseSchema = slackApiOkSchema.extend({
  user: z.object({
    id: slackId,
    is_stranger: z.boolean().optional(),
    profile: z
      .object({
        display_name: z.string().max(maximumFileNameLength).nullish(),
        real_name: z.string().max(maximumFileNameLength).nullish(),
        title: z.string().max(maximumFileNameLength).nullish(),
      })
      .optional(),
    real_name: z.string().max(maximumFileNameLength).nullish(),
    team_id: slackId.optional(),
  }),
});

export type SlackUsersInfoResponse = z.infer<
  typeof slackUsersInfoResponseSchema
>;

export const slackUsersListResponseSchema = slackApiOkSchema.extend({
  members: z
    .array(
      z.object({
        deleted: z.boolean().optional(),
        id: slackId,
        team_id: slackId.optional(),
        is_bot: z.boolean().optional(),
        profile: z
          .object({
            display_name: z.string().max(maximumFileNameLength).nullish(),
            real_name: z.string().max(maximumFileNameLength).nullish(),
            title: z.string().max(maximumFileNameLength).nullish(),
          })
          .optional(),
        real_name: z.string().max(maximumFileNameLength).nullish(),
      }),
    )
    .max(maximumUsersPerPage),
  response_metadata: responseMetadata,
});

export type SlackUsersListResponse = z.infer<
  typeof slackUsersListResponseSchema
>;

export const slackChatPostMessageResponseSchema = slackApiOkSchema.extend({
  channel: slackId,
  ts: slackTs,
});

export type SlackChatPostMessageResponse = z.infer<
  typeof slackChatPostMessageResponseSchema
>;

export const slackChatUpdateResponseSchema = slackApiOkSchema.extend({
  channel: slackId,
  ts: slackTs,
});

export type SlackChatUpdateResponse = z.infer<
  typeof slackChatUpdateResponseSchema
>;

export const slackChatPostEphemeralResponseSchema = slackApiOkSchema.extend({
  message_ts: slackTs,
});

export type SlackChatPostEphemeralResponse = z.infer<
  typeof slackChatPostEphemeralResponseSchema
>;

export const slackViewsOpenResponseSchema = slackApiOkSchema.extend({
  view: z.object({ id: slackId }),
});

export type SlackViewsOpenResponse = z.infer<
  typeof slackViewsOpenResponseSchema
>;

export const slackChatGetPermalinkResponseSchema = slackApiOkSchema.extend({
  channel: slackId,
  permalink: slackUrl,
});

export type SlackChatGetPermalinkResponse = z.infer<
  typeof slackChatGetPermalinkResponseSchema
>;

export const slackConversationsListResponseSchema = slackApiOkSchema.extend({
  channels: z
    .array(
      z.object({
        id: slackId,
        is_private: z.boolean().optional(),
        name: z.string().max(maximumFileNameLength),
      }),
    )
    .max(maximumChannelsPerPage),
  response_metadata: responseMetadata,
});

export type SlackConversationsListResponse = z.infer<
  typeof slackConversationsListResponseSchema
>;
