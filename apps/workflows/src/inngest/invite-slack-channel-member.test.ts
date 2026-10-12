// @vitest-environment node

import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged: { fields: unknown; level: string; message: string }[] = [];

vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: unknown, message: string) => {
      logged.push({ fields, level: "info", message });
    }),
    warn: vi.fn((fields: unknown, message: string) => {
      logged.push({ fields, level: "warn", message });
    }),
  },
}));

import {
  createFakeSlackPort,
  fakeSlackFailures,
  unavailableSlackPort,
  type SlackPort,
} from "@provena/application";
import {
  assertNoPersonalData,
  InMemoryProviderIdempotency,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import { FakeSlackChannelDatabase } from "../test/slack-channel-fixture";
import {
  createInviteSlackChannelMember,
  inviteSlackChannelMemberRetries,
} from "./invite-slack-channel-member";

const start = new Date("2026-09-23T09:00:00.000Z");
const companyId = testUuid(0x5200);
const correlationId = testUuid(0x5201);
const channelId = testUuid(0x5202);
const outboxEventId = testUuid(0x5203);
const channelExternalId = "C0FIXTURE01";
const invitedEmail = "hiring.manager@fixture-client.invalid";
const pendingUserIds = Object.freeze(["U0CLIENT01", "W0CLIENT02"]);
const eventName = "provena/slack-channel.invite.requested.v1";

function envelope(inviteKind: "email" | "user", recordId: string = channelId) {
  return {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    inviteKind,
    outboxEventId,
    recordId,
    roleId: null,
    schemaVersion: 1,
  };
}

const emailEvent = Object.freeze({ data: envelope("email"), name: eventName });
const userEvent = Object.freeze({ data: envelope("user"), name: eventName });

describe("invite Slack channel member", () => {
  let clock: TestClock;
  let database: FakeSlackChannelDatabase<{
    alerts: RecordingOperatorAlerts;
    idempotency: InMemoryProviderIdempotency;
  }>;

  beforeEach(() => {
    logged.length = 0;
    clock = new TestClock(start);
    database = new FakeSlackChannelDatabase({
      alerts: new RecordingOperatorAlerts(),
      idempotency: new InMemoryProviderIdempotency(),
    });
    database.addChannel({
      channelId,
      externalId: channelExternalId,
      inviteId: "I0FIRST",
      invitedEmail,
      pendingMemberUserIds: pendingUserIds,
      status: "connected",
    });
  });

  function inviter(slack: SlackPort) {
    return createInviteSlackChannelMember(
      new Inngest({ id: "invite-slack-channel-member-test", isDev: true }),
      database,
      slack,
      { now: () => clock.now() },
    );
  }

  let stepErrors: unknown[];

  async function run(
    fn: ReturnType<typeof inviter>,
    event: { data: unknown; name: string },
    attempt = 0,
  ) {
    stepErrors = [];
    return new InngestTestEngine({ function: fn }).execute({
      events: [event],
      transformCtx: (ctx) => {
        const mocked = mockCtx(ctx);
        const original = mocked.step.run;
        const capturing: typeof original = Object.assign(
          (
            id: Parameters<typeof original>[0],
            handler: Parameters<typeof original>[1],
          ) =>
            original(id, async () => {
              try {
                return await handler();
              } catch (error) {
                stepErrors.push(error);
                throw error;
              }
            }),
          original,
        );
        return { ...mocked, attempt, step: { ...mocked.step, run: capturing } };
      },
    });
  }

  it("declares the ordering policy the contract names", () => {
    const fn = inviter(unavailableSlackPort);

    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "invite-slack-channel-member-v1",
      retries: 8,
      triggers: [{ event: eventName }],
    });
    expect(inviteSlackChannelMemberRetries).toBe(8);
  });

  it("resends the email invite to the row's address and records the new invite id", async () => {
    const slack = createFakeSlackPort();

    const result = await run(inviter(slack), emailEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: null,
      inviteKind: "email",
      invitedCount: 1,
      outcome: "invited",
      reasonCode: null,
      replayed: false,
    });
    expect(slack.calls).toEqual([
      {
        input: { channelId: channelExternalId, email: invitedEmail },
        method: "inviteSharedByEmail",
      },
    ]);
    expect(database.resent).toEqual([{ channelId, inviteId: "I0FAKE0001" }]);
    expect(database.channels.get(channelId)?.inviteId).toBe("I0FAKE0001");
    expect(database.memberSettlements).toEqual([]);
    expect(database.alerts.alerts).toEqual([]);
    assertNoPersonalData("invite logs", logged);
    assertNoPersonalData("invite result", result.result);
  });

  it("invites the pending Slack users from the row and settles them invited", async () => {
    const slack = createFakeSlackPort();

    const result = await run(inviter(slack), userEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      inviteKind: "user",
      invitedCount: 2,
      outcome: "invited",
    });
    expect(slack.calls).toEqual([
      ...pendingUserIds.map((userId) => ({
        input: { userId },
        method: "getUserInfo",
      })),
      ...pendingUserIds.map((userId) => ({
        input: { channelId: channelExternalId, userIds: [userId] },
        method: "inviteMembers",
      })),
    ]);
    expect(database.memberSettlements).toEqual([
      {
        channelId,
        correlationId,
        externalUserIds: pendingUserIds,
        failureCode: null,
        outcome: "invited",
      },
    ]);
    expect(database.resent).toEqual([]);
    assertNoPersonalData("invite logs", logged);
  });

  it.each(["T0CLIENT", null])(
    "refuses a user from workspace %s before inviting anyone",
    async (teamId) => {
      const slack = createFakeSlackPort();
      const getUserInfo = vi.fn().mockResolvedValue({
        ok: true,
        value: { teamId, isStranger: false, displayName: null, realName: null },
      });
      const result = await run(inviter({ ...slack, getUserInfo }), userEvent);
      expect(result.result).toMatchObject({
        outcome: "failed",
        failureCode: "user_workspace_mismatch",
      });
      expect(slack.calls).toEqual([]);
      expect(database.memberSettlements).toEqual([
        expect.objectContaining({
          outcome: "failed",
          failureCode: "user_workspace_mismatch",
        }),
      ]);
    },
  );

  it("continues adding teammates when one is already a channel member", async () => {
    const slack = createFakeSlackPort();
    const inviteMembers = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "already_in_channel" })
      .mockResolvedValueOnce({ ok: true, value: {} });
    const result = await run(inviter({ ...slack, inviteMembers }), userEvent);
    expect(result.result).toMatchObject({
      outcome: "invited",
      invitedCount: 2,
    });
    expect(inviteMembers.mock.calls.map(([input]) => input)).toEqual(
      pendingUserIds.map((userId) => ({
        channelId: channelExternalId,
        userIds: [userId],
      })),
    );
    expect(slack.calls.every((call) => call.method === "getUserInfo")).toBe(
      true,
    );
  });

  it("recovers a partial addition without treating existing membership as a failure", async () => {
    const slack = createFakeSlackPort();
    const inviteMembers = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: {} })
      .mockResolvedValueOnce(fakeSlackFailures.ratelimited)
      .mockResolvedValueOnce({ ok: false, error: "already_in_channel" })
      .mockResolvedValueOnce({ ok: true, value: {} });
    const fn = inviter({ ...slack, inviteMembers });
    const first = await run(fn, userEvent);
    expect(first.error).toMatchObject({ name: "RetryAfterError" });
    expect(database.memberSettlements).toEqual([]);
    const second = await run(fn, userEvent, 1);
    expect(second.result).toMatchObject({
      outcome: "invited",
      invitedCount: 2,
    });
    expect(inviteMembers.mock.calls.map(([input]) => input.userIds)).toEqual([
      [pendingUserIds[0]],
      [pendingUserIds[1]],
      [pendingUserIds[0]],
      [pendingUserIds[1]],
    ]);
    expect(database.memberSettlements).toHaveLength(1);
  });

  it("records a permission refusal without reporting the teammate added", async () => {
    const slack = createFakeSlackPort();
    const inviteMembers = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "no_permission" });
    const result = await run(inviter({ ...slack, inviteMembers }), userEvent);
    expect(result.result).toMatchObject({
      outcome: "failed",
      failureCode: "no_permission",
    });
    expect(database.memberSettlements).toEqual([
      expect.objectContaining({
        outcome: "failed",
        failureCode: "no_permission",
      }),
    ]);
    expect(inviteMembers).toHaveBeenCalledTimes(1);
  });

  it("retries a workspace lookup failure without inviting anyone", async () => {
    const slack = createFakeSlackPort({
      getUserInfo: fakeSlackFailures.ratelimited,
    });
    const result = await run(inviter(slack), userEvent);
    expect(result.error).toMatchObject({ name: "RetryAfterError" });
    expect(slack.calls.map((call) => call.method)).toEqual(["getUserInfo"]);
    expect(database.memberSettlements).toEqual([]);
  });

  it("settles exactly the ids the effect carried, leaving one added between attempts pending", async () => {
    const slack = createFakeSlackPort();
    const settle = database.settleSlackChannelMemberInvite;
    let refused = false;
    database.settleSlackChannelMemberInvite = async (settlement) => {
      if (!refused) {
        refused = true;
        throw new Error("database_unavailable");
      }
      return settle(settlement);
    };
    const fn = inviter(slack);
    const first = await run(fn, userEvent);
    expect(first.error).toMatchObject({
      message: "invite_slack_channel_member_failed",
    });
    // A Member asks for one more before the retry; its own event follows.
    database.addChannel({
      channelId,
      externalId: channelExternalId,
      invitedEmail,
      pendingMemberUserIds: [...pendingUserIds, "U0LATE03"],
      status: "connected",
    });

    // The load step is memoised by Inngest across attempts, so the retry
    // sees the ids the first attempt pinned, not the list as it is now.
    stepErrors = [];
    const second = await new InngestTestEngine({ function: fn }).execute({
      events: [userEvent],
      steps: [
        {
          handler: () => ({
            pendingMemberUserIds: pendingUserIds,
            retired: false,
            status: "connected",
          }),
          id: "load-channel",
        },
      ],
      transformCtx: (ctx) => ({ ...mockCtx(ctx), attempt: 1 }),
    });

    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({
      invitedCount: 2,
      outcome: "invited",
      replayed: true,
    });
    expect(slack.calls).toHaveLength(4);
    expect(database.memberSettlements).toEqual([
      expect.objectContaining({
        externalUserIds: pendingUserIds,
        outcome: "invited",
      }),
    ]);
    expect(database.channels.get(channelId)?.pendingMemberUserIds).toEqual([
      "U0LATE03",
    ]);
  });

  it("refuses to settle a replayed effect against a different set of ids", async () => {
    const slack = createFakeSlackPort();
    const fn = inviter(slack);
    await run(fn, userEvent);

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [userEvent],
      steps: [
        {
          handler: () => ({
            pendingMemberUserIds: [...pendingUserIds, "U0LATE03"],
            retired: false,
            status: "connected",
          }),
          id: "load-channel",
        },
      ],
      transformCtx: (ctx) => ({ ...mockCtx(ctx), attempt: 1 }),
    });

    expect(result.result).toMatchObject({
      failureCode: "fingerprint_conflict",
      outcome: "failed",
    });
    expect(slack.calls).toHaveLength(4);
    expect(database.alerts.openDedupeKeys).toEqual([
      `provider_effect:slack_channel_invite_users:${outboxEventId}`,
    ]);
  });

  it("replays a completed invite without a second Slack call", async () => {
    const slack = createFakeSlackPort();
    const fn = inviter(slack);
    await run(fn, emailEvent);

    const result = await run(fn, emailEvent, 1);

    expect(result.result).toMatchObject({ outcome: "invited", replayed: true });
    expect(slack.calls).toHaveLength(1);
    expect(database.resent).toHaveLength(2);
  });

  it("settles a user invite Slack refuses for good as failed with that code", async () => {
    const slack = createFakeSlackPort({
      inviteMembers: fakeSlackFailures.userNotFound,
    });

    const result = await run(inviter(slack), userEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "user_not_found",
      inviteKind: "user",
      outcome: "failed",
    });
    expect(database.memberSettlements).toEqual([
      {
        channelId,
        correlationId,
        externalUserIds: pendingUserIds,
        failureCode: "user_not_found",
        outcome: "failed",
      },
    ]);
    // The ids stay pending for a later invite or join to clear.
    expect(database.channels.get(channelId)?.pendingMemberUserIds).toEqual(
      pendingUserIds,
    );
    expect(database.alerts.alerts).toEqual([]);
  });

  it("raises an operator task for a resend Slack refuses for good", async () => {
    const slack = createFakeSlackPort({
      inviteSharedByEmail: fakeSlackFailures.invalidAuth,
    });

    const result = await run(inviter(slack), emailEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "invalid_auth",
      inviteKind: "email",
      outcome: "failed",
    });
    expect(database.resent).toEqual([]);
    expect(database.alerts.alerts).toEqual([
      {
        dedupeKey: `provider_effect:slack_channel_invite_email:${outboxEventId}`,
        reasonCode: "invalid_auth",
        subjectId: outboxEventId,
        subjectType: "outbox_event",
        type: "provider_failure",
      },
    ]);
  });

  it("fails closed without the gate and token", async () => {
    const result = await run(inviter(unavailableSlackPort), userEvent);

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(database.memberSettlements[0]).toMatchObject({
      failureCode: "provider_not_configured",
      outcome: "failed",
    });
  });

  it("waits Slack's own seconds on a rate limit and settles nothing", async () => {
    const slack = createFakeSlackPort({
      inviteSharedByEmail: fakeSlackFailures.ratelimited,
    });

    const result = await run(inviter(slack), emailEvent);

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "invite_slack_channel_member_retry:ratelimited",
      name: "RetryAfterError",
    });
    expect(stepErrors[0]).toMatchObject({ retryAfter: "30" });
    expect(database.resent).toEqual([]);
    expect(database.alerts.alerts).toEqual([]);
  });

  it("settles the pending users provider_unavailable once the retries are spent", async () => {
    const slack = createFakeSlackPort({
      inviteMembers: fakeSlackFailures.ratelimited,
    });

    const result = await run(
      inviter(slack),
      userEvent,
      inviteSlackChannelMemberRetries,
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "provider_unavailable",
      outcome: "failed",
      reasonCode: "ratelimited",
    });
    expect(database.memberSettlements).toEqual([
      {
        channelId,
        correlationId,
        externalUserIds: pendingUserIds,
        failureCode: "provider_unavailable",
        outcome: "failed",
      },
    ]);
  });

  it("raises an operator task for a resend once the retries are spent", async () => {
    const slack = createFakeSlackPort({
      inviteSharedByEmail: fakeSlackFailures.ratelimited,
    });

    const result = await run(
      inviter(slack),
      emailEvent,
      inviteSlackChannelMemberRetries,
    );

    expect(result.result).toMatchObject({
      failureCode: "provider_unavailable",
      outcome: "failed",
    });
    expect(database.alerts.openDedupeKeys).toEqual([
      `provider_effect:slack_channel_invite_email:${outboxEventId}`,
    ]);
  });

  it("does nothing for a user invite with nobody pending", async () => {
    database.addChannel({
      channelId,
      externalId: channelExternalId,
      invitedEmail,
      pendingMemberUserIds: [],
    });
    const slack = createFakeSlackPort();

    const result = await run(inviter(slack), userEvent);

    expect(result.result).toMatchObject({ outcome: "nothing_pending" });
    expect(slack.calls).toEqual([]);
    expect(database.memberSettlements).toEqual([]);
  });

  it("does nothing for a retired channel", async () => {
    database.addChannel({
      channelId,
      externalId: channelExternalId,
      invitedEmail,
      retired: true,
      status: "revoked",
    });
    const slack = createFakeSlackPort();

    const result = await run(inviter(slack), emailEvent);

    expect(result.result).toMatchObject({ outcome: "channel_retired" });
    expect(slack.calls).toEqual([]);
  });

  it("dead-letters a resend for a channel that never had an address", async () => {
    database.addChannel({
      channelId,
      externalId: channelExternalId,
      invitedEmail: null,
    });

    const result = await run(inviter(createFakeSlackPort()), emailEvent);

    expect(result.error).toMatchObject({
      message: "slack_channel_invite_email_missing",
      name: "NonRetriableError",
    });
  });

  it("dead-letters a payload the registry schema rejects before any step", async () => {
    const result = await run(inviter(unavailableSlackPort), {
      data: { ...envelope("email"), inviteKind: "phone" },
      name: eventName,
    });

    expect(result.error).toMatchObject({
      message: "slack_channel_event_invalid",
      name: "NonRetriableError",
    });
    expect(logged).toEqual([]);
  });

  it("dead-letters a channel that does not exist", async () => {
    const result = await run(inviter(unavailableSlackPort), {
      data: envelope("user", testUuid(0x52ff)),
      name: eventName,
    });

    expect(result.error).toMatchObject({
      message: "slack_channel_not_found",
      name: "NonRetriableError",
    });
  });
});
