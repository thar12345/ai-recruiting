// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  captureSlackInboxMessage,
  captureSlackThreadMessage,
  processSlackInboxBatch,
  syncSlackThreads,
  type ClaimedSlackEvent,
  type SlackInboxProcessingStore,
} from "@provena/application";
import { slackEventCallbackSchema } from "@provena/contracts";
import { testUuid } from "@provena/testkit";
import {
  slackThreadRig,
  threadConnectionId,
  threadRootTs,
} from "../../testkit/slack-thread-fixture";
import { submissionFixtureStart } from "../test/slack-submission-fixture";
const message = () => ({
  providerConnectionId: threadConnectionId,
  channelId: "C0SYNTHCHANNEL",
  threadTs: threadRootTs,
  messageTs: "1790154000.000002",
  eventId: "Ev0SYNTH11",
  correlationId: testUuid(0x1120),
  userId: "U0CLIENT",
  isBot: false,
  bodyText: "Synthetic private client message",
  attachments: [
    {
      name: "cv.pdf",
      mediaType: "application/pdf",
      url: "https://files.slack.com/synthetic",
    },
  ],
  occurredAt: submissionFixtureStart,
});
const delivery = (
  payload: unknown,
  eventType = "message",
): ClaimedSlackEvent => ({
  id: testUuid(0x1121),
  claimToken: testUuid(0x1122),
  correlationId: testUuid(0x1120),
  provider: "slack",
  providerConnectionId: threadConnectionId,
  attemptCount: 1,
  receivedAt: submissionFixtureStart,
  payload,
  eventType,
});
const callback = (event: Record<string, unknown>) =>
  slackEventCallbackSchema.parse({
    type: "event_callback",
    team_id: "T0PROVENA",
    event_id: "Ev0SYNTH11",
    event_time: 1790154000,
    event,
  });
describe("Slack thread capture", () => {
  it("checks the original thread before any users.info and leaves ordinary channel messages unmatched", async () => {
    const r = slackThreadRig();
    r.store.matched = false;
    expect((await captureSlackThreadMessage(r.ports, message())).outcome).toBe(
      "unmatched",
    );
    const payload = callback({
      type: "message",
      channel: "C0SYNTHCHANNEL",
      ts: "1790154000.000002",
      text: "Ordinary",
    });
    expect(
      (await captureSlackInboxMessage(r.ports, payload, delivery(payload)))
        .outcome,
    ).toBe("unmatched");
    expect(r.slack.calls).toEqual([]);
    expect(r.store.messages.size).toBe(0);
  });
  it("persists first-seen metadata inside a provider effect and reuses the actor for both orgs", async () => {
    const r = slackThreadRig();
    const getUserInfo = vi.fn(async () => ({
      ok: true as const,
      value: {
        teamId: "T0CLIENT",
        isStranger: true,
        displayName: "Synthetic Client",
        realName: null,
      },
    }));
    const ports = { ...r.ports, slack: { ...r.slack, getUserInfo } };
    for (let i = 0; i < 2; i++)
      expect((await captureSlackThreadMessage(ports, message())).outcome).toBe(
        "applied",
      );
    expect(getUserInfo).toHaveBeenCalledTimes(1);
    expect(r.store.messages.size).toBe(1);
    expect(r.store.messages.get(message().messageTs)).toMatchObject({
      actorTeamId: "T0CLIENT",
      displayName: "Synthetic Client",
      attachments: message().attachments,
    });
    r.store.actors.set("U0MEMBER", {
      teamId: "T0PROVENA",
      displayName: "Synthetic CPL",
    });
    await captureSlackThreadMessage(ports, {
      ...message(),
      messageTs: "1790154000.000003",
      eventId: "Ev0SYNTH12",
      userId: "U0MEMBER",
    });
    expect(getUserInfo).toHaveBeenCalledTimes(1);
    expect(r.store.messages.size).toBe(2);
    expect(JSON.stringify([...r.ledger.records.values()])).not.toContain(
      "Synthetic Client",
    );
  });
  it("records our own bot reply without user lookup or duplicate message", async () => {
    const r = slackThreadRig();
    const bot = { ...message(), userId: "U0PROVENABOT", isBot: true };
    await captureSlackThreadMessage(r.ports, bot);
    await captureSlackThreadMessage(r.ports, bot);
    expect(r.store.messages.size).toBe(1);
    expect(r.store.messages.get(bot.messageTs)?.isBot).toBe(true);
    expect(r.slack.calls).toEqual([]);
  });
  it("never substitutes installation team for an unknown external author", async () => {
    const r = slackThreadRig();
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        getUserInfo: async () => ({
          ok: true as const,
          value: {
            teamId: null,
            isStranger: true,
            displayName: "Hidden",
            realName: null,
          },
        }),
      },
    };
    expect((await captureSlackThreadMessage(ports, message())).outcome).toBe(
      "retry",
    );
    expect(r.store.messages.size).toBe(0);
  });
  it("routes edits and deletions using stored original author without user lookup", async () => {
    const r = slackThreadRig();
    await captureSlackThreadMessage(r.ports, {
      ...message(),
      isBot: true,
      userId: "U0PROVENABOT",
    });
    for (const deleted of [false, true]) {
      const payload = callback({
        type: "message",
        channel: "C0SYNTHCHANNEL",
        ts: "1790154001.000001",
        subtype: deleted ? "message_deleted" : "message_changed",
        ...(deleted
          ? {
              deleted_ts: message().messageTs,
              previous_message: {
                ts: message().messageTs,
                thread_ts: threadRootTs,
              },
            }
          : {
              message: {
                ts: message().messageTs,
                thread_ts: threadRootTs,
                text: "Edited synthetic text",
                edited: { ts: "1790154001.000001" },
              },
            }),
      });
      expect(
        (await captureSlackInboxMessage(r.ports, payload, delivery(payload)))
          .outcome,
      ).toBe("applied");
    }
    expect(r.slack.calls).toEqual([]);
    expect(r.store.revisions[0]).toMatchObject({
      revisionKind: "edited",
      bodyText: "Edited synthetic text",
    });
  });
  it("settles a decision card root edit without treating it as a missing reply", async () => {
    const r = slackThreadRig();
    const context = vi.spyOn(r.store, "loadSlackThreadContext");
    const payload = callback({
      type: "message",
      channel: "C0SYNTHCHANNEL",
      ts: "1790154100.000001",
      subtype: "message_changed",
      message: {
        ts: threadRootTs,
        thread_ts: threadRootTs,
        text: "Synthetic decision card updated",
        bot_id: "B0PROVENABOT",
        edited: { ts: "1790154100.000001" },
      },
    });
    expect(
      await captureSlackInboxMessage(
        r.ports,
        payload,
        delivery(payload, "message:message_changed"),
      ),
    ).toEqual({ outcome: "informational", reasonCode: null });
    expect(context).not.toHaveBeenCalled();
    expect(r.store.revisions).toHaveLength(0);
  });
  it("retries an edit to a known card until its original arrives, then dedupes the sweep", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic Client",
    });
    const editedAt = "1790154100.000001";
    const payload = callback({
      type: "message",
      channel: "C0SYNTHCHANNEL",
      ts: editedAt,
      subtype: "message_changed",
      message: {
        ts: message().messageTs,
        thread_ts: threadRootTs,
        text: "Edited synthetic text",
        edited: { ts: editedAt },
      },
    });
    expect(
      (await captureSlackInboxMessage(r.ports, payload, delivery(payload)))
        .outcome,
    ).toBe("retry");
    expect(r.store.revisions).toHaveLength(0);
    const finalizeSlackEvent = vi.fn(async () => "finalized" as const);
    const recordSlackEventFailure = vi.fn(async () => "recorded" as const);
    const inbox: SlackInboxProcessingStore = {
      claimSlackEvents: vi.fn(async () => [
        delivery(payload, "message:message_changed"),
      ]),
      finalizeSlackEvent,
      recordSlackEventFailure,
      recordSlackInviteEvent: vi.fn(),
      raise: vi.fn(),
    };
    expect(
      (
        await processSlackInboxBatch(
          inbox,
          {
            batchSize: 10,
            claimToken: testUuid(0x1122),
            leaseSeconds: 300,
            now: submissionFixtureStart,
            workerId: "synthetic",
          },
          vi.fn(),
          r.ports,
        )
      ).retried,
    ).toBe(1);
    expect(finalizeSlackEvent).not.toHaveBeenCalled();
    expect(recordSlackEventFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "slack_revision_original_missing",
        deadLetter: false,
      }),
    );
    await captureSlackThreadMessage(r.ports, message());
    expect(
      (await captureSlackInboxMessage(r.ports, payload, delivery(payload)))
        .outcome,
    ).toBe("applied");
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        listThreadReplies: async () => ({
          ok: true as const,
          value: {
            messages: [
              {
                ts: message().messageTs,
                threadTs: threadRootTs,
                userId: "U0CLIENT",
                botId: null,
                text: "Edited synthetic text",
                edited: true,
                editedAt,
                files: [],
              },
            ],
            nextCursor: null,
          },
        }),
      },
    };
    await syncSlackThreads(ports, {
      sweepId: "edit-catchup",
      correlationId: testUuid(0x1129),
      now: submissionFixtureStart,
      limit: 100,
    });
    expect(r.store.revisions).toHaveLength(1);
  });
  it("attributes an external client's bot through its own user and workspace", async () => {
    const r = slackThreadRig();
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        getUserInfo: async () => ({
          ok: true as const,
          value: {
            teamId: "T0CLIENT",
            isStranger: true,
            displayName: "Client bot",
            realName: null,
          },
        }),
      },
    };
    expect(
      (
        await captureSlackThreadMessage(ports, {
          ...message(),
          isBot: true,
          userId: "U0CLIENTBOT",
        })
      ).outcome,
    ).toBe("applied");
    expect(r.store.messages.get(message().messageTs)).toMatchObject({
      isBot: false,
      actorTeamId: "T0CLIENT",
      actorUserId: "U0CLIENTBOT",
    });
    expect(
      (
        await captureSlackThreadMessage(ports, {
          ...message(),
          messageTs: "1790154000.000004",
          eventId: "Ev0SYNTH14",
          isBot: true,
          userId: null,
        })
      ).outcome,
    ).toBe("retry");
    expect(r.store.messages.size).toBe(1);
  });
  it("keeps gate-off inbox rows unclaimed and stores Retry-After beyond the webhook backoff", async () => {
    const r = slackThreadRig();
    const payload = callback({
      type: "message",
      channel: "C0SYNTHCHANNEL",
      thread_ts: threadRootTs,
      ts: message().messageTs,
      user: "U0CLIENT",
      text: "Synthetic",
    });
    const claimSlackEvents = vi.fn(async () => [delivery(payload)]),
      recordSlackEventFailure = vi.fn<
        SlackInboxProcessingStore["recordSlackEventFailure"]
      >(async () => "recorded" as const);
    const store: SlackInboxProcessingStore = {
      claimSlackEvents,
      recordSlackEventFailure,
      finalizeSlackEvent: vi.fn(async () => "finalized" as const),
      recordSlackInviteEvent: vi.fn(),
      raise: vi.fn(),
    };
    const input = {
      batchSize: 10,
      claimToken: testUuid(0x1122),
      leaseSeconds: 300,
      now: submissionFixtureStart,
      workerId: "synthetic",
    };
    await processSlackInboxBatch(store, input, vi.fn(), {
      ...r.ports,
      enabled: false,
    });
    expect(claimSlackEvents).not.toHaveBeenCalled();
    const summary = await processSlackInboxBatch(store, input, vi.fn(), {
      ...r.ports,
      slack: {
        ...r.slack,
        getUserInfo: async () => ({
          ok: false,
          error: "ratelimited",
          retryAfterSeconds: 3600,
        }),
      },
    });
    expect(summary.retried).toBe(1);
    expect(recordSlackEventFailure.mock.calls[0]?.[0]).toMatchObject({
      nextAttemptAt: new Date(submissionFixtureStart.getTime() + 3600000),
    });
  });
});
