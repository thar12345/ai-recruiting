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
  createProvisionSlackChannel,
  provisionSlackChannelRetries,
  retryDelay,
} from "./provision-slack-channel";

const start = new Date("2026-09-23T09:00:00.000Z");
const companyId = testUuid(0x5100);
const correlationId = testUuid(0x5101);
const requestId = testUuid(0x5102);
const outboxEventId = testUuid(0x5103);
const requestedName = "provena-fixture-co";
const inviteEmail = "hiring.manager@fixture-client.invalid";
const coreMemberUserIds = [
  "U0THARTEST1",
  "U0HAYKTEST1",
  "U0SHIVAMTEST1",
] as const;
const eventName = "provena/slack-channel.provision.requested.v1";

function envelope(recordId: string = requestId) {
  return {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    outboxEventId,
    recordId,
    roleId: null,
    schemaVersion: 1,
  };
}

const provisionEvent = Object.freeze({ data: envelope(), name: eventName });

describe("provision Slack channel", () => {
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
    database.addRequest({
      companyId,
      inviteEmail,
      replacesChannelId: null,
      requestId,
      requestedName,
    });
  });

  function provisioner(
    slack: SlackPort,
    members: readonly string[] = coreMemberUserIds,
  ) {
    return createProvisionSlackChannel(
      new Inngest({ id: "provision-slack-channel-test", isDev: true }),
      database,
      slack,
      {
        now: () => clock.now(),
        coreMemberUserIds: members,
      },
    );
  }

  /** The errors step handlers threw, before the engine serializes them. */
  let stepErrors: unknown[];

  async function run(
    fn: ReturnType<typeof provisioner>,
    event: { data: unknown; name: string } = provisionEvent,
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
    const fn = provisioner(unavailableSlackPort);

    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 1 }],
      id: "provision-slack-channel-v1",
      retries: 8,
      triggers: [{ event: eventName }],
    });
    expect(provisionSlackChannelRetries).toBe(8);
  });

  it("honours Slack's Retry-After and falls back to a minute", () => {
    expect(retryDelay(30)).toBe("30s");
    expect(retryDelay(null)).toBe("60s");
    expect(retryDelay(0)).toBe("60s");
  });

  it("fails the request closed as provider_not_configured without the gate and token", async () => {
    const result = await run(provisioner(unavailableSlackPort));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: "provider_not_configured",
      outcome: "failed",
      reasonCode: null,
      reRequestedDeliveryCount: null,
      replayed: null,
    });
    expect(database.requests.get(requestId)).toMatchObject({
      failureCode: "provider_not_configured",
      status: "failed",
    });
    expect(database.channels.size).toBe(0);
    expect(database.alerts.alerts).toEqual([]);
    expect(logged.map(({ message }) => message)).toEqual([
      "slack_channel_effect",
      "slack_channel_provision_completed",
      "provision_slack_channel_completed",
    ]);
    assertNoPersonalData("provision logs", logged);
    assertNoPersonalData("provision result", result.result);
  });

  it("creates the channel, invites the client by the row's address and settles the request", async () => {
    const slack = createFakeSlackPort();

    const result = await run(provisioner(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: null,
      outcome: "created",
      reasonCode: null,
      reRequestedDeliveryCount: 0,
      replayed: false,
    });
    expect(slack.calls).toEqual([
      { input: { name: requestedName }, method: "findChannelByName" },
      { input: { name: requestedName }, method: "createPrivateChannel" },
      ...coreMemberUserIds.map((userId) => ({
        input: { channelId: "C0FAKE0001", userIds: [userId] },
        method: "inviteMembers",
      })),
      {
        input: { channelId: "C0FAKE0001", email: inviteEmail },
        method: "inviteSharedByEmail",
      },
    ]);
    expect(database.requests.get(requestId)).toMatchObject({
      status: "created",
    });
    const [channel] = [...database.channels.values()];
    expect(channel).toMatchObject({
      channelName: requestedName,
      externalId: "C0FAKE0001",
      inviteId: "I0FAKE0001",
      invitedEmail: inviteEmail,
      status: "pending",
    });
    expect(
      [...database.idempotency.records.values()].map(({ status }) => status),
    ).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    expect(database.alerts.alerts).toEqual([]);
    assertNoPersonalData("provision logs", logged);
    assertNoPersonalData("provision result", result.result);
  });

  it("accepts an Enterprise W-prefixed internal member before inviting the client", async () => {
    const slack = createFakeSlackPort();
    const members = ["U0THARTEST1", "W0HAYKTEST1", "U0SHIVAMTEST1"];

    const result = await run(provisioner(slack, members));

    expect(result.result).toMatchObject({ outcome: "created" });
    expect(
      slack.calls.filter(({ method }) => method === "inviteMembers"),
    ).toEqual(
      members.map((userId) => ({
        input: { channelId: "C0FAKE0001", userIds: [userId] },
        method: "inviteMembers",
      })),
    );
    expect(slack.calls.at(-1)?.method).toBe("inviteSharedByEmail");
  });

  it("refuses an unconfigured core team before creating a client channel", async () => {
    const slack = createFakeSlackPort();

    const result = await run(provisioner(slack, []));

    expect(result.result).toMatchObject({
      failureCode: "core_members_not_configured",
      outcome: "failed",
    });
    expect(slack.calls).toEqual([]);
    expect(database.channels.size).toBe(0);
  });

  it("refuses a core-member invite before inviting the client", async () => {
    const slack = createFakeSlackPort({
      inviteMembers: { error: "user_not_found", ok: false },
    });

    const result = await run(provisioner(slack));

    expect(result.result).toMatchObject({
      failureCode: "user_not_found",
      outcome: "failed",
    });
    expect(slack.calls.map(({ method }) => method)).toEqual([
      "findChannelByName",
      "createPrivateChannel",
      "inviteMembers",
    ]);
    expect(database.channels.size).toBe(0);
  });

  it("treats an already present core member as invited", async () => {
    const slack = createFakeSlackPort({
      inviteMembers: { error: "already_in_channel", ok: false },
    });

    const result = await run(provisioner(slack));

    expect(result.result).toMatchObject({ outcome: "created" });
    expect(
      slack.calls.filter(({ method }) => method === "inviteMembers"),
    ).toHaveLength(3);
    expect(slack.calls.at(-1)?.method).toBe("inviteSharedByEmail");
  });

  it("pins the whole core team across a retry and refuses configuration drift", async () => {
    const fake = createFakeSlackPort();
    let firstInvite = true;
    const slack: SlackPort = {
      ...fake,
      inviteMembers: (input) => {
        if (firstInvite) {
          firstInvite = false;
          return Promise.resolve(fakeSlackFailures.ratelimited);
        }
        return fake.inviteMembers(input);
      },
    };
    const first = await run(provisioner(slack));
    expect(first.error).toMatchObject({ name: "RetryAfterError" });
    const callsBeforeRetry = fake.calls.length;

    const changed = await run(
      provisioner(slack, ["U0THARTEST1", "U0REPLACED1", "U0SHIVAMTEST1"]),
      provisionEvent,
      1,
    );

    expect(changed.result).toMatchObject({
      failureCode: "fingerprint_conflict",
      outcome: "failed",
    });
    expect(fake.calls.length).toBe(callsBeforeRetry);
    expect(
      fake.calls.some(({ method }) => method === "inviteSharedByEmail"),
    ).toBe(false);
  });

  it("adopts a channel of that name the bot can already see instead of creating a second", async () => {
    const slack = createFakeSlackPort();
    // A run that died after `conversations.create` left this behind.
    await slack.createPrivateChannel({ name: requestedName });
    const before = slack.calls.length;

    const result = await run(provisioner(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "created",
      replayed: false,
    });
    expect(slack.calls.slice(before).map(({ method }) => method)).toEqual([
      "findChannelByName",
      "inviteMembers",
      "inviteMembers",
      "inviteMembers",
      "inviteSharedByEmail",
    ]);
    expect([...database.channels.values()][0]?.externalId).toBe("C0FAKE0001");
  });

  it("replays a completed effect without calling Slack when the request is already created", async () => {
    const slack = createFakeSlackPort();
    const fn = provisioner(slack);
    await run(fn);
    const before = slack.calls.length;

    const result = await run(fn);

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "already_settled" });
    expect(slack.calls.length).toBe(before);
    expect(database.channels.size).toBe(1);
  });

  it("re-settles from the replayed effects when the settle itself was what failed", async () => {
    const slack = createFakeSlackPort();
    const settle = database.settleSlackChannelRequest;
    let refused = false;
    database.settleSlackChannelRequest = async (settlement) => {
      if (!refused) {
        refused = true;
        throw new Error("database_unavailable");
      }
      return settle(settlement);
    };
    const fn = provisioner(slack);
    const first = await run(fn);
    expect(first.error).toMatchObject({
      message: "provision_slack_channel_failed",
    });
    expect(database.requests.get(requestId)?.status).toBe("requested");
    const before = slack.calls.length;

    const second = await run(fn, provisionEvent, 1);

    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({ outcome: "created", replayed: true });
    expect(slack.calls.length).toBe(before);
    expect(database.channels.size).toBe(1);
    expect([...database.channels.values()][0]).toMatchObject({
      externalId: "C0FAKE0001",
      inviteId: "I0FAKE0001",
    });
  });

  it("never adopts the channel the request replaces: its name is taken", async () => {
    const replacedId = testUuid(0x5120);
    const slack = createFakeSlackPort();
    // The retired channel still holds the name at Slack.
    const existing = await slack.createPrivateChannel({ name: requestedName });
    if (!existing.ok) throw new Error("fixture");
    database.addChannel({
      channelId: replacedId,
      channelName: requestedName,
      externalId: existing.value.channelId,
      invitedEmail: inviteEmail,
      retired: true,
      status: "revoked",
    });
    database.addRequest({
      companyId,
      inviteEmail,
      replacesChannelId: replacedId,
      requestId,
      requestedName,
    });
    const before = slack.calls.length;

    const result = await run(provisioner(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "name_taken",
      outcome: "failed",
    });
    expect(slack.calls.slice(before).map(({ method }) => method)).toEqual([
      "findChannelByName",
    ]);
    expect(database.requests.get(requestId)).toMatchObject({
      failureCode: "name_taken",
      status: "failed",
    });
    expect(database.channels.size).toBe(1);
    expect(stepErrors).toEqual([]);
  });

  it("retries a by-name lookup whose transport failed instead of treating it as undecided", async () => {
    const fake = createFakeSlackPort();
    const slack: SlackPort = {
      ...fake,
      findChannelByName: () => Promise.reject(new Error("socket hang up")),
    };

    const result = await run(provisioner(slack));

    expect(result.error).toMatchObject({
      message: "provision_slack_channel_retry:transport_failed",
      name: "RetryAfterError",
    });
    expect(fake.calls).toEqual([]);
    expect(database.idempotency.records.size).toBe(0);
    expect(database.alerts.alerts).toEqual([]);
    expect(database.requests.get(requestId)?.status).toBe("requested");
  });

  it("reports installation_missing as its own retry reason and keeps the request open", async () => {
    const slack = createFakeSlackPort();
    const settle = database.settleSlackChannelRequest;
    database.settleSlackChannelRequest = async (settlement) =>
      settlement.outcome === "created"
        ? {
            outcome: "installation_missing",
            reRequestedDeliveryCount: 0,
            slackChannelId: null,
          }
        : settle(settlement);

    const result = await run(provisioner(slack));

    expect(result.error).toMatchObject({
      message: "provision_slack_channel_retry:installation_missing",
      name: "RetryAfterError",
    });
    expect(logged.at(-1)).toMatchObject({
      fields: expect.objectContaining({ reason_code: "installation_missing" }),
      message: "slack_channel_provision_completed",
    });
    expect(database.requests.get(requestId)?.status).toBe("requested");
    expect(
      [...database.idempotency.records.values()].map(({ status }) => status),
    ).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
  });

  it("settles name_taken as failed with that code and no retry", async () => {
    const slack = createFakeSlackPort({
      createPrivateChannel: fakeSlackFailures.nameTaken,
    });

    const result = await run(provisioner(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "name_taken",
      outcome: "failed",
    });
    expect(database.requests.get(requestId)).toMatchObject({
      failureCode: "name_taken",
      status: "failed",
    });
    expect(slack.calls.map(({ method }) => method)).toEqual([
      "findChannelByName",
      "createPrivateChannel",
    ]);
    expect(stepErrors).toEqual([]);
  });

  it("settles invalid_auth as failed with that code and no retry", async () => {
    const slack = createFakeSlackPort({
      findChannelByName: fakeSlackFailures.invalidAuth,
    });

    const result = await run(provisioner(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failureCode: "invalid_auth",
      outcome: "failed",
    });
    expect(database.requests.get(requestId)?.status).toBe("failed");
    expect(database.channels.size).toBe(0);
  });

  it("fails the request when the invite is refused after the channel was created", async () => {
    const slack = createFakeSlackPort({
      inviteSharedByEmail: { error: "invalid_email", ok: false },
    });

    const result = await run(provisioner(slack));

    expect(result.result).toMatchObject({
      failureCode: "invalid_email",
      outcome: "failed",
    });
    expect(database.requests.get(requestId)?.status).toBe("failed");
    // The channel exists at Slack and a later request of the same name
    // adopts it; nothing here deletes at the provider.
    expect(database.channels.size).toBe(0);
  });

  it("waits Slack's own seconds on a rate limit and leaves the request open", async () => {
    const slack = createFakeSlackPort({
      createPrivateChannel: fakeSlackFailures.ratelimited,
    });

    const result = await run(provisioner(slack));

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provision_slack_channel_retry:ratelimited",
      name: "RetryAfterError",
    });
    // The SDK normalises the delay to whole seconds.
    expect(stepErrors[0]).toMatchObject({ retryAfter: "30" });
    expect(database.requests.get(requestId)?.status).toBe("requested");
    // The claim was released, so the next attempt asks Slack again.
    expect(database.idempotency.records.size).toBe(0);
  });

  it("reconciles a lost answer by name and retries when nothing was created", async () => {
    const fake = createFakeSlackPort();
    const slack: SlackPort = {
      ...fake,
      createPrivateChannel: () => Promise.reject(new Error("socket hang up")),
    };
    const fn = provisioner(slack);

    const first = await run(fn);

    expect(first.error).toMatchObject({
      message: "provision_slack_channel_retry:effect_reconciled_absent",
      name: "RetryAfterError",
    });
    expect(stepErrors[0]).toMatchObject({ retryAfter: "60" });
    expect(fake.calls.map(({ method }) => method)).toEqual([
      "findChannelByName",
      "findChannelByName",
    ]);
    expect(database.alerts.alerts).toEqual([]);
    expect(database.requests.get(requestId)?.status).toBe("requested");
  });

  it("settles provider_unavailable once the retries are spent", async () => {
    const slack = createFakeSlackPort({
      createPrivateChannel: fakeSlackFailures.ratelimited,
    });

    const result = await run(
      provisioner(slack),
      provisionEvent,
      provisionSlackChannelRetries,
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      failureCode: "provider_unavailable",
      outcome: "failed",
      reasonCode: "ratelimited",
      reRequestedDeliveryCount: null,
      replayed: null,
    });
    expect(database.requests.get(requestId)).toMatchObject({
      failureCode: "provider_unavailable",
      status: "failed",
    });
  });

  it("dead-letters a payload the registry schema rejects before any step", async () => {
    const result = await run(provisioner(unavailableSlackPort), {
      data: { ...envelope(), outboxEventId: null },
      name: eventName,
    });

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "slack_channel_event_invalid",
      name: "NonRetriableError",
    });
    expect(database.requests.get(requestId)?.status).toBe("requested");
    expect(logged).toEqual([]);
  });

  it("dead-letters a request that does not exist", async () => {
    const result = await run(provisioner(unavailableSlackPort), {
      data: envelope(testUuid(0x51ff)),
      name: eventName,
    });

    expect(result.error).toMatchObject({
      message: "slack_channel_request_not_found",
      name: "NonRetriableError",
    });
    expect(logged).toEqual([]);
  });
});
