// @vitest-environment node

import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged: { fields: unknown; message: string }[] = [];

vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: unknown, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import {
  createFakeSlackPort,
  fakeSlackBotUserId,
  fakeSlackFailures,
  fakeSlackTeamId,
  unavailableSlackPort,
  type SlackChannelInfo,
  type SlackPort,
} from "@provena/application";
import {
  assertNoPersonalData,
  InMemoryProviderIdempotency,
  RecordingOperatorAlerts,
  testUuid,
} from "@provena/testkit";

import {
  FakeSlackChannelDatabase,
  slackFixtureInstallationTeamId,
} from "../test/slack-channel-fixture";
import {
  checkSlackChannelsRetries,
  createCheckSlackChannels,
} from "./check-slack-channels";

const companyId = testUuid(0x5300);
const correlationId = testUuid(0x5301);
const healthyId = testUuid(0x5310);
const pendingId = testUuid(0x5311);
const archivedId = testUuid(0x5312);
const unsharedId = testUuid(0x5313);
const goneId = testUuid(0x5314);
const retiredId = testUuid(0x5315);
const eventName = "provena/slack-channel.check.requested.v1";
const clientTeamId = "T0CLIENTCO";

const cronEvent = Object.freeze({ data: {}, name: "inngest/scheduled.timer" });

function checkEvent(recordId: string) {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId,
      correlationId,
      outboxEventId: testUuid(0x5302),
      recordId,
      roleId: null,
      schemaVersion: 1,
    },
    name: eventName,
  };
}

const info = (overrides: Partial<SlackChannelInfo>): SlackChannelInfo => ({
  isArchived: false,
  isExtShared: false,
  isPrivate: true,
  name: null,
  sharedTeamIds: [],
  ...overrides,
});

/** `conversations.info` as Slack would answer for each fixture channel. */
const channelInfoById: Readonly<Record<string, SlackChannelInfo>> =
  Object.freeze({
    C0ARCHIVED: info({
      isArchived: true,
      isExtShared: true,
      sharedTeamIds: [slackFixtureInstallationTeamId, clientTeamId],
    }),
    C0HEALTHY: info({
      isExtShared: true,
      sharedTeamIds: [slackFixtureInstallationTeamId, clientTeamId],
    }),
    C0PENDING: info({}),
    C0UNSHARED: info({
      isExtShared: false,
      sharedTeamIds: [slackFixtureInstallationTeamId],
    }),
  });

function slackWithChannelInfo(
  script: Parameters<typeof createFakeSlackPort>[0] = {},
) {
  const fake = createFakeSlackPort(script);
  const port: SlackPort = {
    ...fake,
    getChannelInfo: async (input) => {
      const scripted = script.getChannelInfo;
      if (scripted !== undefined) return fake.getChannelInfo(input);
      const known = channelInfoById[input.channelId];
      if (known === undefined) return fakeSlackFailures.channelNotFound;
      await fake.getChannelInfo(input);
      return { ok: true, value: known };
    },
  };
  return Object.assign(port, { calls: fake.calls });
}

describe("check Slack channels", () => {
  let database: FakeSlackChannelDatabase<{
    alerts: RecordingOperatorAlerts;
    idempotency: InMemoryProviderIdempotency;
  }>;

  beforeEach(() => {
    logged.length = 0;
    database = new FakeSlackChannelDatabase({
      alerts: new RecordingOperatorAlerts(),
      idempotency: new InMemoryProviderIdempotency(),
    });
    database.addChannel({
      channelId: healthyId,
      externalId: "C0HEALTHY",
      status: "connected",
    });
    database.addChannel({ channelId: pendingId, externalId: "C0PENDING" });
    database.addChannel({
      channelId: archivedId,
      externalId: "C0ARCHIVED",
      status: "connected",
    });
    database.addChannel({
      channelId: unsharedId,
      externalId: "C0UNSHARED",
      status: "connected",
    });
    database.addChannel({
      channelId: goneId,
      externalId: "C0GONE",
      status: "connected",
    });
    database.addChannel({
      channelId: retiredId,
      externalId: "C0RETIRED",
      retired: true,
      status: "revoked",
    });
  });

  function checker(slack: SlackPort) {
    return createCheckSlackChannels(
      new Inngest({ id: "check-slack-channels-test", isDev: true }),
      database,
      slack,
      { correlationId: () => correlationId },
    );
  }

  let stepErrors: unknown[];

  async function run(
    fn: ReturnType<typeof checker>,
    event: { data: unknown; name: string } = cronEvent,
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

  it("declares the schedule and ordering policy the contract names", () => {
    const fn = checker(unavailableSlackPort);

    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "check-slack-channels-v1",
      retries: 8,
      triggers: [{ event: eventName }, { cron: "*/5 * * * *" }],
    });
    expect(checkSlackChannelsRetries).toBe(8);
  });

  it("records the connection as not configured and touches no channel without the gate and token", async () => {
    const result = await run(checker(unavailableSlackPort));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: null,
      errorCode: null,
      outcome: "not_configured",
      reasonCode: null,
    });
    expect(database.probes).toEqual([
      {
        appId: null,
        botUserId: null,
        enterpriseId: null,
        errorCode: "provider_not_configured",
        status: "disconnected",
        teamId: null,
        teamName: null,
      },
    ]);
    expect(database.observations).toEqual([]);
    assertNoPersonalData("check logs", logged);
  });

  it("records the connection and observes every live channel as Slack reports it", async () => {
    const slack = slackWithChannelInfo();

    const result = await run(checker(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: { healthy: 3, listed: 5, notFound: 1, skipped: 0, unhealthy: 1 },
      errorCode: null,
      outcome: "observed",
      reasonCode: null,
    });
    expect(database.probes).toEqual([
      {
        appId: null,
        botUserId: fakeSlackBotUserId,
        enterpriseId: null,
        errorCode: null,
        status: "connected",
        teamId: fakeSlackTeamId,
        teamName: "Provena",
      },
    ]);
    expect(slack.calls.map(({ method }) => method)).toEqual([
      "authTest",
      "getChannelInfo",
      "getChannelInfo",
      "getChannelInfo",
      "getChannelInfo",
    ]);
    expect(database.observations).toEqual([
      {
        channelId: healthyId,
        correlationId,
        healthReason: null,
        observed: "healthy",
        remoteTeamIds: [clientTeamId],
      },
      {
        channelId: pendingId,
        correlationId,
        healthReason: null,
        observed: "healthy",
        remoteTeamIds: [],
      },
      {
        channelId: archivedId,
        correlationId,
        healthReason: "archived",
        observed: "unhealthy",
        remoteTeamIds: [clientTeamId],
      },
      {
        // Never shared: the bot is present, no client is, and the database
        // must not read an empty remote list as a presence.
        channelId: unsharedId,
        correlationId,
        healthReason: null,
        observed: "healthy",
        remoteTeamIds: [],
      },
      {
        channelId: goneId,
        correlationId,
        healthReason: null,
        observed: "not_found",
        remoteTeamIds: [],
      },
    ]);
    assertNoPersonalData("check logs", logged);
    assertNoPersonalData("check result", result.result);
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain(fakeSlackTeamId);
    expect(serialized).not.toContain(fakeSlackBotUserId);
    expect(serialized).not.toContain("C0HEALTHY");
  });

  it("observes only the requested channel on the check event", async () => {
    const slack = slackWithChannelInfo();

    const result = await run(checker(slack), checkEvent(archivedId));

    expect(result.result).toMatchObject({
      counts: { healthy: 0, listed: 1, notFound: 0, skipped: 0, unhealthy: 1 },
      outcome: "observed",
    });
    expect(database.observations.map(({ channelId }) => channelId)).toEqual([
      archivedId,
    ]);
  });

  it("records a refused token as disconnected and observes nothing", async () => {
    const slack = slackWithChannelInfo({
      authTest: fakeSlackFailures.invalidAuth,
    });

    const result = await run(checker(slack));

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: null,
      errorCode: "invalid_auth",
      outcome: "token_invalid",
      reasonCode: null,
    });
    expect(database.probes).toEqual([
      expect.objectContaining({
        errorCode: "token_invalid",
        status: "disconnected",
      }),
    ]);
    expect(database.observations).toEqual([]);
    expect(slack.calls.map(({ method }) => method)).toEqual(["authTest"]);
  });

  it.each([
    "invalid_auth",
    "token_revoked",
    "token_expired",
    "account_inactive",
    "not_authed",
  ])(
    "records Slack's %s as the one token_invalid code the channels fan out on",
    async (error) => {
      const slack = slackWithChannelInfo({ authTest: { error, ok: false } });

      const result = await run(checker(slack));

      expect(result.result).toMatchObject({
        errorCode: error,
        outcome: "token_invalid",
      });
      expect(database.probes.map(({ errorCode }) => errorCode)).toEqual([
        "token_invalid",
      ]);
      expect(database.observations).toEqual([]);
    },
  );

  it("passes a refusal that is not about the token through verbatim", async () => {
    const slack = slackWithChannelInfo({
      authTest: { error: "missing_scope", ok: false },
    });

    const result = await run(checker(slack));

    expect(result.result).toMatchObject({
      errorCode: "missing_scope",
      outcome: "token_invalid",
    });
    expect(database.probes.map(({ errorCode }) => errorCode)).toEqual([
      "missing_scope",
    ]);
  });

  it("waits Slack's own seconds when the probe is rate limited", async () => {
    const slack = slackWithChannelInfo({
      authTest: fakeSlackFailures.ratelimited,
    });

    const result = await run(checker(slack));

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "slack_connection_probe_retry:ratelimited",
      name: "RetryAfterError",
    });
    expect(stepErrors[0]).toMatchObject({ retryAfter: "30" });
    expect(database.probes).toEqual([]);
  });

  it("keeps the observations made before a rate limit and retries the pass", async () => {
    const slack = slackWithChannelInfo({
      getChannelInfo: fakeSlackFailures.ratelimited,
    });

    const result = await run(checker(slack));

    expect(result.error).toMatchObject({
      message: "slack_channel_check_retry:ratelimited",
      name: "RetryAfterError",
    });
    expect(database.probes).toHaveLength(1);
    expect(database.observations).toEqual([]);
    expect(slack.calls.map(({ method }) => method)).toEqual([
      "authTest",
      "getChannelInfo",
    ]);
  });

  it("reports retry once the attempts are spent instead of failing the run", async () => {
    const slack = slackWithChannelInfo({
      getChannelInfo: fakeSlackFailures.ratelimited,
    });

    const result = await run(
      checker(slack),
      cronEvent,
      checkSlackChannelsRetries,
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: { healthy: 0, listed: 5, notFound: 0, skipped: 5, unhealthy: 0 },
      errorCode: null,
      outcome: "retry",
      reasonCode: "ratelimited",
    });
  });

  it("dead-letters a check event the registry schema rejects", async () => {
    const result = await run(checker(unavailableSlackPort), {
      data: { recordId: "not-a-uuid" },
      name: eventName,
    });

    expect(result.error).toMatchObject({
      message: "slack_channel_event_invalid",
      name: "NonRetriableError",
    });
    expect(database.probes).toEqual([]);
  });
});
