import { slackEventCallbackSchema } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  routeSlackInboxEvent,
  slackInboxEventType,
} from "../src/slack-inbox.ts";

const envelope = (event: Record<string, unknown>) =>
  slackEventCallbackSchema.parse({
    event,
    event_id: "Ev0PROVENA01",
    event_time: 1759000000,
    team_id: "T0PROVENA",
    type: "event_callback",
  });

describe("slack inbox event type", () => {
  it("keeps a plain event's type and joins a message to its subtype", () => {
    expect(
      slackInboxEventType(
        envelope({ channel: "C0CHANNEL1", type: "channel_archive" }),
      ),
    ).toBe("channel_archive");
    expect(
      slackInboxEventType(
        envelope({
          channel: "C0CHANNEL1",
          ts: "1759000001.000100",
          type: "message",
        }),
      ),
    ).toBe("message");
    expect(
      slackInboxEventType(
        envelope({
          channel: "C0CHANNEL1",
          subtype: "channel_archive",
          ts: "1759000001.000100",
          type: "message",
        }),
      ),
    ).toBe("message:channel_archive");
  });
});

describe("slack inbox routing", () => {
  it("maps the seven channel and invitation events to their stored kinds", () => {
    const cases: [Record<string, unknown>, Record<string, unknown>][] = [
      [
        {
          accepting_user: { id: "U0CLIENT1", team_id: "T0WARP" },
          channel: { id: "C0CHANNEL1" },
          invite: { id: "I0INVITE1" },
          type: "shared_channel_invite_accepted",
        },
        {
          externalTeamId: "T0WARP",
          externalUserId: "U0CLIENT1",
          kind: "invite_accepted",
        },
      ],
      [
        {
          channel: { id: "C0CHANNEL1" },
          declining_user: { id: "U0CLIENT1" },
          invite: { id: "I0INVITE1" },
          type: "shared_channel_invite_declined",
        },
        {
          externalTeamId: null,
          externalUserId: "U0CLIENT1",
          kind: "invite_declined",
        },
      ],
      [
        {
          channel: "C0CHANNEL1",
          type: "member_joined_channel",
          user: "U0CLIENT1",
        },
        {
          externalTeamId: null,
          externalUserId: "U0CLIENT1",
          kind: "member_joined",
        },
      ],
      [
        {
          channel: "C0CHANNEL1",
          team: "T0WARP",
          type: "member_left_channel",
          user: "U0CLIENT1",
        },
        {
          externalTeamId: "T0WARP",
          externalUserId: "U0CLIENT1",
          kind: "member_left",
        },
      ],
      [
        {
          channel: "C0CHANNEL1",
          is_ext_shared: false,
          previously_connected_team_id: "T0WARP",
          type: "channel_unshared",
        },
        {
          externalTeamId: "T0WARP",
          externalUserId: null,
          kind: "channel_unshared",
        },
      ],
      [
        { channel: "C0CHANNEL1", type: "channel_archive", user: "U0CLIENT1" },
        {
          externalTeamId: null,
          externalUserId: "U0CLIENT1",
          kind: "channel_archived",
        },
      ],
      [
        { channel: "C0CHANNEL1", type: "channel_unarchive" },
        {
          externalTeamId: null,
          externalUserId: null,
          kind: "channel_unarchived",
        },
      ],
    ];
    for (const [event, expected] of cases) {
      expect(routeSlackInboxEvent(envelope(event))).toEqual({
        command: {
          channelExternalId: "C0CHANNEL1",
          installationTeamId: "T0PROVENA",
          ...expected,
        },
        kind: "invite_event",
      });
    }
  });

  it("refuses an id whose prefix does not fit its place, for good", () => {
    for (const event of [
      { channel: "U0CLIENT1", type: "channel_archive" },
      {
        channel: "C0CHANNEL1",
        type: "member_joined_channel",
        user: "C0CHANNEL1",
      },
      {
        channel: "C0CHANNEL1",
        team: "U0CLIENT1",
        type: "member_left_channel",
        user: "U0CLIENT1",
      },
    ]) {
      expect(routeSlackInboxEvent(envelope(event))).toEqual({
        kind: "invalid",
        reason: "slack_identifier_invalid",
      });
    }
    expect(
      routeSlackInboxEvent(
        slackEventCallbackSchema.parse({
          event: { channel: "C0CHANNEL1", type: "channel_archive" },
          event_id: "Ev0PROVENA01",
          event_time: 1759000000,
          team_id: "U0CLIENT1",
          type: "event_callback",
        }),
      ),
    ).toEqual({ kind: "invalid", reason: "slack_identifier_invalid" });
  });

  it("treats every message, the remaining known events and unknown events as informational", () => {
    for (const event of [
      {
        channel: "C0CHANNEL1",
        text: "hello",
        ts: "1759000001.000100",
        type: "message",
      },
      {
        channel: "C0CHANNEL1",
        subtype: "channel_archive",
        ts: "1759000001.000100",
        type: "message",
      },
      { channel: "C0CHANNEL1", type: "channel_shared" },
      {
        channel: { id: "C0CHANNEL1" },
        invite: { id: "I0INVITE1" },
        type: "shared_channel_invite_received",
      },
      { type: "pin_added" },
    ]) {
      expect(routeSlackInboxEvent(envelope(event))).toEqual({
        kind: "informational",
      });
    }
  });
});
