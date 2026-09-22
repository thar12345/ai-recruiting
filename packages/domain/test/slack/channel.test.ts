import { describe, expect, it } from "vitest";

import {
  composeChannelHealthSentence,
  isSlackChannelHealthReason,
  isSlackChannelRequestStatus,
  isSlackInviteState,
  isSubmissionDeliveryHoldReason,
  slackChannelHealthReasonLabels,
  slackChannelHealthReasons,
  slackChannelRequestStatuses,
  slackInviteStates,
  submissionDeliveryHoldReasons,
} from "../../src/index.js";

describe("Slack channel sets", () => {
  it("pins every closed set and freezes it", () => {
    expect(slackChannelHealthReasons).toStrictEqual([
      "bot_removed",
      "archived",
      "client_disconnected",
      "token_invalid",
    ]);
    expect(slackInviteStates).toStrictEqual([
      "sent",
      "accepted",
      "declined",
      "expired",
    ]);
    expect(submissionDeliveryHoldReasons).toStrictEqual([
      "no_channel",
      "channel_unhealthy",
      "gate_off",
    ]);
    expect(slackChannelRequestStatuses).toStrictEqual([
      "requested",
      "created",
      "failed",
    ]);
    for (const set of [
      slackChannelHealthReasons,
      slackInviteStates,
      submissionDeliveryHoldReasons,
      slackChannelRequestStatuses,
      slackChannelHealthReasonLabels,
    ]) {
      expect(Object.isFrozen(set)).toBe(true);
    }
  });

  it("labels every health reason", () => {
    expect(slackChannelHealthReasonLabels).toStrictEqual({
      bot_removed: "bot removed",
      archived: "channel archived",
      client_disconnected: "client disconnected",
      token_invalid: "token invalid",
    });
  });

  it.each([
    ["bot_removed", {}, "Provena's bot was removed from the channel."],
    ["archived", {}, "The channel was archived in Slack."],
    [
      "client_disconnected",
      { company: "Warp" },
      "Warp disconnected from the channel.",
    ],
    [
      "token_invalid",
      { code: "invalid_auth" },
      "Slack refused the bot's token: invalid_auth.",
    ],
  ] as const)("composes the OS sentence for %s", (reason, input, sentence) => {
    expect(composeChannelHealthSentence(reason, input)).toBe(sentence);
  });

  // Each guard admits exactly its own set: every member of every other set,
  // and the usual near-misses, are refused.
  it("admits only its own members through each guard", () => {
    const guards = [
      { guard: isSlackChannelHealthReason, set: slackChannelHealthReasons },
      { guard: isSlackInviteState, set: slackInviteStates },
      {
        guard: isSubmissionDeliveryHoldReason,
        set: submissionDeliveryHoldReasons,
      },
      { guard: isSlackChannelRequestStatus, set: slackChannelRequestStatuses },
    ];
    const everyValue = [
      ...guards.flatMap(({ set }) => [...set]),
      "",
      "Sent",
      " sent",
      "bot_removed ",
      "unknown",
    ];
    for (const { guard, set } of guards) {
      for (const value of everyValue) {
        expect(guard(value)).toBe((set as readonly string[]).includes(value));
      }
    }
  });
});
