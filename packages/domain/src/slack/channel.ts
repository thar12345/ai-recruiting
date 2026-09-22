/**
 * The closed sets a Company's Slack channel moves through.
 *
 * Each set is the allow-list its column carries and the vocabulary the OS
 * renders, so they live here rather than in the database or a screen alone.
 * A health reason has two voices: the short label spliced into a task
 * sentence ("— bot removed") and the whole sentence the channel card shows.
 */

export const slackChannelHealthReasons = Object.freeze([
  "bot_removed",
  "archived",
  "client_disconnected",
  "token_invalid",
] as const);

export type SlackChannelHealthReason =
  (typeof slackChannelHealthReasons)[number];

export const slackChannelHealthReasonLabels: Readonly<
  Record<SlackChannelHealthReason, string>
> = Object.freeze({
  bot_removed: "bot removed",
  archived: "channel archived",
  client_disconnected: "client disconnected",
  token_invalid: "token invalid",
});

export type SlackChannelHealthSentenceInput = Readonly<{
  bot_removed: Record<string, never>;
  archived: Record<string, never>;
  client_disconnected: Readonly<{ company: string }>;
  /** The error code Slack answered with, quoted as Slack wrote it. */
  token_invalid: Readonly<{ code: string }>;
}>;

const channelHealthSentences: Readonly<{
  [Reason in SlackChannelHealthReason]: (
    input: SlackChannelHealthSentenceInput[Reason],
  ) => string;
}> = Object.freeze({
  bot_removed: () => "Provena's bot was removed from the channel.",
  archived: () => "The channel was archived in Slack.",
  client_disconnected: (input) =>
    `${input.company} disconnected from the channel.`,
  token_invalid: (input) => `Slack refused the bot's token: ${input.code}.`,
});

export function composeChannelHealthSentence<
  Reason extends SlackChannelHealthReason,
>(reason: Reason, input: SlackChannelHealthSentenceInput[Reason]): string {
  return channelHealthSentences[reason](input);
}

export const slackInviteStates = Object.freeze([
  "sent",
  "accepted",
  "declined",
  "expired",
] as const);

export type SlackInviteState = (typeof slackInviteStates)[number];

export const submissionDeliveryHoldReasons = Object.freeze([
  "no_channel",
  "channel_unhealthy",
  "gate_off",
] as const);

export type SubmissionDeliveryHoldReason =
  (typeof submissionDeliveryHoldReasons)[number];

export const slackChannelRequestStatuses = Object.freeze([
  "requested",
  "created",
  "failed",
] as const);

export type SlackChannelRequestStatus =
  (typeof slackChannelRequestStatuses)[number];

export function isSlackChannelHealthReason(
  value: string,
): value is SlackChannelHealthReason {
  return (slackChannelHealthReasons as readonly string[]).includes(value);
}

export function isSlackInviteState(value: string): value is SlackInviteState {
  return (slackInviteStates as readonly string[]).includes(value);
}

export function isSubmissionDeliveryHoldReason(
  value: string,
): value is SubmissionDeliveryHoldReason {
  return (submissionDeliveryHoldReasons as readonly string[]).includes(value);
}

export function isSlackChannelRequestStatus(
  value: string,
): value is SlackChannelRequestStatus {
  return (slackChannelRequestStatuses as readonly string[]).includes(value);
}
