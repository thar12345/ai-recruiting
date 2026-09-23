import { describe, expect, it, vi } from "vitest";

import {
  createSlackChannelRepository,
  SlackChannelRepositoryError,
  type SlackChannelQueryExecutor,
} from "../src/slack-channel-repository.js";

const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const companyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const channelId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const correlationId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const inviteEmail = "hiring.manager@fixture-client.invalid";

function requestDocument(overrides: Record<string, unknown> = {}) {
  return {
    companyId,
    correlationId,
    failureCode: null,
    id: requestId,
    inviteEmail,
    replacesChannelId: null,
    requestedName: "provena-fixture-co",
    schemaVersion: 1,
    slackChannelId: null,
    status: "requested",
    ...overrides,
  };
}

function channelDocument(overrides: Record<string, unknown> = {}) {
  return {
    channelExternalId: "C0FIXTURE01",
    companyId,
    healthReason: null,
    id: channelId,
    installationTeamId: "T0PROVENA",
    inviteId: "I0FIRST",
    inviteState: "sent",
    invitedEmail: inviteEmail,
    pendingMemberUserIds: ["U0CLIENT01"],
    retired: false,
    schemaVersion: 1,
    status: "pending",
    ...overrides,
  };
}

function sqlText(execute: ReturnType<typeof vi.fn<SlackChannelQueryExecutor>>) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

function values(execute: ReturnType<typeof vi.fn<SlackChannelQueryExecutor>>) {
  return execute.mock.calls[0]?.slice(1) ?? [];
}

async function expectRepositoryError(
  promise: Promise<unknown>,
  code: SlackChannelRepositoryError["code"],
) {
  await expect(promise).rejects.toMatchObject({
    code,
    name: "SlackChannelRepositoryError",
  });
}

describe("Slack channel repository", () => {
  it("loads a request from the worker read and refuses one it cannot describe", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: requestDocument() },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.loadSlackChannelRequest(requestId),
    ).resolves.toEqual({
      companyId,
      inviteEmail,
      replacesChannelId: null,
      requestId,
      requestedName: "provena-fixture-co",
      status: "requested",
    });
    expect(sqlText(execute)).toContain("private.load_slack_channel_request(");

    execute.mockResolvedValueOnce([{ loaded: null }]);
    await expect(
      repository.loadSlackChannelRequest(requestId),
    ).resolves.toBeNull();

    execute.mockResolvedValueOnce([
      { loaded: requestDocument({ schemaVersion: 2 }) },
    ]);
    await expectRepositoryError(
      repository.loadSlackChannelRequest(requestId),
      "invalid_result",
    );
    execute.mockResolvedValueOnce([
      { loaded: requestDocument({ status: "settled" }) },
    ]);
    await expectRepositoryError(
      repository.loadSlackChannelRequest(requestId),
      "invalid_result",
    );
    await expectRepositoryError(
      repository.loadSlackChannelRequest("not-a-uuid"),
      "invalid_input",
    );
  });

  it("settles a created request with the channel, name and invite id", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        outcome: "created",
        reRequestedDeliveryCount: 2,
        slackChannelId: channelId,
      },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.settleSlackChannelRequest({
        channelExternalId: "C0FIXTURE01",
        channelName: "provena-fixture-co",
        correlationId,
        inviteId: "I0FIRST",
        outcome: "created",
        requestId,
      }),
    ).resolves.toEqual({
      outcome: "created",
      reRequestedDeliveryCount: 2,
      slackChannelId: channelId,
    });
    expect(sqlText(execute)).toContain("private.settle_slack_channel_request(");
    expect(values(execute)).toEqual([
      requestId,
      "created",
      "C0FIXTURE01",
      "provena-fixture-co",
      "I0FIRST",
      null,
      correlationId,
    ]);
  });

  it("settles a failed request with its code alone and refuses a code the function would", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "failed", reRequestedDeliveryCount: 0, slackChannelId: null },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.settleSlackChannelRequest({
        correlationId,
        failureCode: "name_taken",
        outcome: "failed",
        requestId,
      }),
    ).resolves.toMatchObject({ outcome: "failed" });
    expect(values(execute)).toEqual([
      requestId,
      "failed",
      null,
      null,
      null,
      "name_taken",
      correlationId,
    ]);

    await expectRepositoryError(
      repository.settleSlackChannelRequest({
        correlationId,
        failureCode: "Name Taken!",
        outcome: "failed",
        requestId,
      }),
      "invalid_input",
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("answers installation_missing as its own outcome and refuses an unknown one", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        outcome: "installation_missing",
        reRequestedDeliveryCount: 0,
        slackChannelId: null,
      },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.settleSlackChannelRequest({
        channelExternalId: "C0FIXTURE01",
        channelName: "provena-fixture-co",
        correlationId,
        inviteId: "I0FIRST",
        outcome: "created",
        requestId,
      }),
    ).resolves.toMatchObject({ outcome: "installation_missing" });

    execute.mockResolvedValueOnce([
      {
        outcome: "surprise",
        reRequestedDeliveryCount: 0,
        slackChannelId: null,
      },
    ]);
    await expectRepositoryError(
      repository.settleSlackChannelRequest({
        correlationId,
        failureCode: "name_taken",
        outcome: "failed",
        requestId,
      }),
      "query_failed",
    );
  });

  it("loads a channel for the worker with its pending user ids", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: channelDocument() },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.loadSlackChannelForWorker(channelId),
    ).resolves.toEqual({
      channelId,
      externalId: "C0FIXTURE01",
      installationTeamId: "T0PROVENA",
      invitedEmail: inviteEmail,
      pendingMemberUserIds: ["U0CLIENT01"],
      retired: false,
      status: "pending",
    });
    expect(sqlText(execute)).toContain(
      "private.load_slack_channel_for_worker(",
    );

    execute.mockResolvedValueOnce([
      {
        loaded: channelDocument({
          pendingMemberUserIds: ["lowercase"],
        }),
      },
    ]);
    await expectRepositoryError(
      repository.loadSlackChannelForWorker(channelId),
      "invalid_result",
    );
  });

  it("records a resent invite and settles a member invite through their functions", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "recorded" },
    ]);
    const repository = createSlackChannelRepository(execute);

    await repository.recordSlackInviteResent({
      channelId,
      correlationId,
      inviteId: "I0SECOND",
    });
    expect(sqlText(execute)).toContain("private.record_slack_invite_resent(");
    expect(values(execute)).toEqual([channelId, "I0SECOND", correlationId]);

    execute.mockClear();
    await repository.settleSlackChannelMemberInvite({
      channelId,
      correlationId,
      externalUserIds: ["U0CLIENT01", "W0CLIENT02"],
      failureCode: "user_not_found",
      outcome: "failed",
    });
    expect(sqlText(execute)).toContain(
      "private.settle_slack_channel_member_invite(",
    );
    expect(values(execute)).toEqual([
      channelId,
      ["U0CLIENT01", "W0CLIENT02"],
      "failed",
      "user_not_found",
      correlationId,
    ]);

    await expectRepositoryError(
      repository.settleSlackChannelMemberInvite({
        channelId,
        correlationId,
        externalUserIds: [],
        failureCode: null,
        outcome: "invited",
      }),
      "invalid_input",
    );
  });

  it("lists the channels to check with each row's installation team", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        loaded: {
          channels: [
            {
              channelExternalId: "C0FIXTURE01",
              id: channelId,
              installationTeamId: "T0PROVENA",
            },
          ],
          schemaVersion: 1,
        },
      },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(repository.listSlackChannelsToCheck()).resolves.toEqual([
      { channelId, externalId: "C0FIXTURE01", installationTeamId: "T0PROVENA" },
    ]);
    expect(sqlText(execute)).toContain(
      "private.list_slack_channels_to_check()",
    );

    execute.mockResolvedValueOnce([
      { loaded: { channels: [{ id: channelId }], schemaVersion: 1 } },
    ]);
    await expectRepositoryError(
      repository.listSlackChannelsToCheck(),
      "invalid_result",
    );
    execute.mockResolvedValueOnce([
      { loaded: { channels: [], schemaVersion: 2 } },
    ]);
    await expectRepositoryError(
      repository.listSlackChannelsToCheck(),
      "invalid_result",
    );
  });

  it("records a probe with the identity auth.test answered, or the code it refused with", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "recorded", reRequestedDeliveryCount: 3 },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.recordSlackConnectionProbe({
        appId: null,
        botUserId: "U0PROVENABOT",
        enterpriseId: null,
        errorCode: null,
        status: "connected",
        teamId: "T0PROVENA",
        teamName: "Provena",
      }),
    ).resolves.toEqual({ reRequestedDeliveryCount: 3 });
    expect(sqlText(execute)).toContain(
      "private.record_slack_connection_probe(",
    );
    expect(sqlText(execute)).toContain("re_requested_delivery_count");
    execute.mockClear();

    await repository.recordSlackConnectionProbe({
      appId: null,
      botUserId: "U0PROVENABOT",
      enterpriseId: null,
      errorCode: null,
      status: "connected",
      teamId: "T0PROVENA",
      teamName: "Provena",
    });
    expect(sqlText(execute)).toContain(
      "private.record_slack_connection_probe(",
    );
    expect(values(execute)).toEqual([
      "connected",
      null,
      "T0PROVENA",
      null,
      "U0PROVENABOT",
      "Provena",
      null,
    ]);

    await expectRepositoryError(
      repository.recordSlackConnectionProbe({
        appId: null,
        botUserId: null,
        enterpriseId: null,
        errorCode: null,
        status: "connected",
        teamId: null,
        teamName: null,
      }),
      "invalid_input",
    );
  });

  it("records an observation with its reason exactly for unhealthy", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        outcome: "recorded",
        reRequestedDeliveryCount: 1,
        transitioned: "pending->connected",
      },
    ]);
    const repository = createSlackChannelRepository(execute);

    await expect(
      repository.recordSlackChannelObservation({
        channelId,
        correlationId,
        healthReason: null,
        observed: "healthy",
        remoteTeamIds: ["T0CLIENTCO"],
      }),
    ).resolves.toEqual({
      outcome: "recorded",
      reRequestedDeliveryCount: 1,
      transitioned: "pending->connected",
    });
    expect(sqlText(execute)).toContain(
      "private.record_slack_channel_observation(",
    );
    expect(values(execute)).toEqual([
      channelId,
      "healthy",
      null,
      '["T0CLIENTCO"]',
      correlationId,
    ]);

    await expectRepositoryError(
      repository.recordSlackChannelObservation({
        channelId,
        correlationId,
        healthReason: "bot_removed",
        observed: "not_found",
        remoteTeamIds: [],
      }),
      "invalid_input",
    );
  });

  it.each([
    "pending->connected",
    "connected->disconnected",
    "disconnected->pending",
    "disconnected->connected",
    "revoked->connected",
    null,
  ])("reads the SQL channel transition %s", async (transitioned) => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        outcome: "recorded",
        reRequestedDeliveryCount: 0,
        transitioned,
      },
    ]);
    const result = await createSlackChannelRepository(
      execute,
    ).recordSlackChannelObservation({
      channelId,
      correlationId,
      healthReason: null,
      observed: "healthy",
      remoteTeamIds: ["T0CLIENTCO"],
    });
    expect(result.transitioned).toBe(transitioned);
  });

  it.each([
    "healthy",
    "unknown->connected",
    "connected->unknown",
    "connected->connected",
    "pending->connected\n",
    1,
    undefined,
  ])("refuses an invalid SQL channel transition %s", async (transitioned) => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        outcome: "recorded",
        reRequestedDeliveryCount: 0,
        transitioned,
      },
    ]);
    await expectRepositoryError(
      createSlackChannelRepository(execute).recordSlackChannelObservation({
        channelId,
        correlationId,
        healthReason: null,
        observed: "healthy",
        remoteTeamIds: ["T0CLIENTCO"],
      }),
      "invalid_result",
    );
  });

  it("reports the query failing as query_failed", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => {
      throw new Error("connection reset");
    });
    const repository = createSlackChannelRepository(execute);

    await expectRepositoryError(
      repository.listSlackChannelsToCheck(),
      "query_failed",
    );
  });
});
