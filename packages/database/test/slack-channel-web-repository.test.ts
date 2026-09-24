import { describe, expect, it, vi } from "vitest";

import {
  createSlackChannelWebRepository,
  type SlackChannelWebQueryExecutor,
} from "../src/slack-channel-web-repository.js";

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const companyId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const channelId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const requestId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const outboxEventId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const idempotencyKey = "12121212-1212-4121-8121-121212121212";
const correlationId = "34343434-3434-4343-8343-343434343434";
const safeDatabaseError = "The runtime database is unavailable.";

const actor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const channelDocument = Object.freeze({
  id: channelId,
  channelName: "provena-warp",
  status: "connected",
  inviteState: "accepted",
  invitedEmail: "client.person@example.test",
  inviteSentAt: "2026-09-20T10:00:00+00:00",
  inviteLastSentAt: "2026-09-20T10:00:00+00:00",
  inviteStateChangedAt: "2026-09-21T08:00:00+00:00",
  healthReason: null,
  lastCheckedAt: "2026-09-22T09:55:00+00:00",
  remoteTeamCount: 1,
  clientJoinedAt: "2026-09-21T08:00:00+00:00",
  pendingInviteUserCount: 0,
  permalinkChannelId: "C0SYNCH01",
  installationTeamId: "T0SYNTH01",
  remoteTeamIds: ["T0CLIENT1"],
});

const requestDocument = Object.freeze({
  id: requestId,
  status: "created",
  failureCode: null,
  requestedName: "provena-warp",
  createdAt: "2026-09-20T09:59:00+00:00",
});

function companyRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      loaded: {
        schemaVersion: 1,
        outcome: "loaded",
        channel: channelDocument,
        request: requestDocument,
        suggestedName: "provena-warp",
        suggestedInviteEmail: "client.person@example.test",
        ...overrides,
      },
    },
  ];
}

function executorReturning(
  ...results: readonly unknown[]
): SlackChannelWebQueryExecutor {
  let call = 0;
  return vi.fn().mockImplementation(async () => {
    const result = results[Math.min(call, results.length - 1)];
    call += 1;
    return result;
  });
}

function repository(execute: SlackChannelWebQueryExecutor) {
  return createSlackChannelWebRepository(
    execute,
    () => new Error(safeDatabaseError),
  );
}

function queryText(execute: SlackChannelWebQueryExecutor): string {
  return (
    (execute as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string[]
  ).join("?");
}

describe("the Company Slack channel read", () => {
  it("reads the live channel, its request and the suggestions", async () => {
    const execute = executorReturning(companyRow());

    await expect(
      repository(execute).loadCompanySlackChannel(actor, companyId),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      snapshot: {
        channel: {
          ...channelDocument,
          inviteSentAt: new Date("2026-09-20T10:00:00.000Z"),
          inviteLastSentAt: new Date("2026-09-20T10:00:00.000Z"),
          inviteStateChangedAt: new Date("2026-09-21T08:00:00.000Z"),
          lastCheckedAt: new Date("2026-09-22T09:55:00.000Z"),
          clientJoinedAt: new Date("2026-09-21T08:00:00.000Z"),
        },
        request: {
          ...requestDocument,
          createdAt: new Date("2026-09-20T09:59:00.000Z"),
        },
        suggestedName: "provena-warp",
        suggestedInviteEmail: "client.person@example.test",
      },
    });
    expect(queryText(execute)).toContain(
      "select private.load_company_slack_channel(",
    );
  });

  it("reads a Company with nothing yet", async () => {
    await expect(
      repository(
        executorReturning(
          companyRow({
            channel: null,
            request: null,
            suggestedInviteEmail: null,
          }),
        ),
      ).loadCompanySlackChannel(actor, companyId),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      snapshot: {
        channel: null,
        request: null,
        suggestedName: "provena-warp",
        suggestedInviteEmail: null,
      },
    });
  });

  it("answers the function's own refusals by name", async () => {
    await expect(
      repository(
        executorReturning([
          {
            loaded: {
              schemaVersion: 1,
              outcome: "actor_forbidden",
              channel: null,
              request: null,
              suggestedName: null,
              suggestedInviteEmail: null,
            },
          },
        ]),
      ).loadCompanySlackChannel(actor, companyId),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
  });

  it.each([
    ["a later schema version", companyRow({ schemaVersion: 2 })],
    [
      "an extra channel key",
      companyRow({ channel: { ...channelDocument, extra: 1 } }),
    ],
    [
      "an unhealthy channel without a reason",
      companyRow({ channel: { ...channelDocument, status: "disconnected" } }),
    ],
    [
      "a reason outside the closed set",
      companyRow({
        channel: {
          ...channelDocument,
          status: "disconnected",
          healthReason: "on_fire",
        },
      }),
    ],
    [
      "a retired status",
      companyRow({ channel: { ...channelDocument, status: "revoked" } }),
    ],
    [
      "a remote team id Slack could not have issued",
      companyRow({ channel: { ...channelDocument, remoteTeamIds: ["bad"] } }),
    ],
    [
      "a failed request without a code",
      companyRow({ request: { ...requestDocument, status: "failed" } }),
    ],
    ["two rows", [...companyRow(), ...companyRow()]],
  ])("refuses %s", async (_, rows) => {
    await expect(
      repository(executorReturning(rows)).loadCompanySlackChannel(
        actor,
        companyId,
      ),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses an actor or Company id that is not a uuid before querying", async () => {
    const execute = executorReturning(companyRow());
    await expect(
      repository(execute).loadCompanySlackChannel(actor, "warp"),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the Slack connection summary read", () => {
  const summaryRow = [
    {
      loaded: {
        schemaVersion: 1,
        outcome: "loaded",
        connection: {
          status: "connected",
          lastCheckedAt: "2026-09-22T09:55:00+00:00",
          lastErrorCode: null,
          teamName: "Provena",
        },
        channels: [
          {
            id: channelId,
            companyId,
            companyName: "Warp",
            companySlug: "warp",
            channelName: "provena-warp",
            status: "pending",
            healthReason: null,
            inviteState: "sent",
          },
        ],
      },
    },
  ];

  it("reads the connection and every live channel", async () => {
    await expect(
      repository(executorReturning(summaryRow)).loadSlackConnectionSummary(
        actor,
      ),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      summary: {
        connection: {
          status: "connected",
          lastCheckedAt: new Date("2026-09-22T09:55:00.000Z"),
          lastErrorCode: null,
          teamName: "Provena",
        },
        channels: [
          {
            id: channelId,
            companyId,
            companyName: "Warp",
            companySlug: "warp",
            channelName: "provena-warp",
            status: "pending",
            healthReason: null,
            inviteState: "sent",
          },
        ],
      },
    });
  });

  it("reads no connection row as null with an empty list", async () => {
    await expect(
      repository(
        executorReturning([
          {
            loaded: {
              schemaVersion: 1,
              outcome: "loaded",
              connection: null,
              channels: [],
            },
          },
        ]),
      ).loadSlackConnectionSummary(actor),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      summary: { connection: null, channels: [] },
    });
  });

  it("refuses a connection status the enum cannot hold", async () => {
    const [row] = summaryRow;
    await expect(
      repository(
        executorReturning([
          {
            loaded: {
              ...row!.loaded,
              connection: { ...row!.loaded.connection, status: "healthy" },
            },
          },
        ]),
      ).loadSlackConnectionSummary(actor),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("the Slack channel commands", () => {
  const requestCommand = Object.freeze({
    ...actor,
    companyId,
    channelName: "provena-warp",
    inviteEmail: "client.person@example.test",
    replacesChannelId: null,
    idempotencyKey,
    correlationId,
  });

  it("requests a channel and carries the identifiers back", async () => {
    const execute = executorReturning([
      { outcome: "requested", requestId, outboxEventId, wasReplayed: false },
    ]);
    await expect(
      repository(execute).requestSlackChannel(requestCommand),
    ).resolves.toStrictEqual({
      outcome: "requested",
      requestId,
      outboxEventId,
      wasReplayed: false,
    });
    expect(queryText(execute)).toContain("from private.request_slack_channel(");
    const values = (execute as ReturnType<typeof vi.fn>).mock.calls[0]?.slice(
      1,
    );
    expect(values).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      "provena-warp",
      "client.person@example.test",
      null,
      idempotencyKey,
      correlationId,
    ]);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "company_not_found",
    "idempotency_conflict",
    "company_archived",
    "channel_request_open",
    "name_claimed",
    "channel_live",
  ])("answers a channel request refused as %s", async (outcome) => {
    await expect(
      repository(
        executorReturning([
          { outcome, requestId: null, outboxEventId: null, wasReplayed: false },
        ]),
      ).requestSlackChannel(requestCommand),
    ).resolves.toStrictEqual({ outcome });
  });

  it("refuses an outcome the request function does not answer", async () => {
    await expect(
      repository(
        executorReturning([
          {
            outcome: "surprise",
            requestId: null,
            outboxEventId: null,
            wasReplayed: false,
          },
        ]),
      ).requestSlackChannel(requestCommand),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a replaced channel id that is not a uuid before querying", async () => {
    const execute = executorReturning([]);
    await expect(
      repository(execute).requestSlackChannel({
        ...requestCommand,
        replacesChannelId: "old",
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("resends an invitation to the stored address and reports a replay", async () => {
    const execute = executorReturning([
      { outcome: "requested", outboxEventId, wasReplayed: true },
    ]);
    await expect(
      repository(execute).resendSlackInvitation({
        ...actor,
        channelId,
        inviteEmail: null,
        idempotencyKey,
        correlationId,
      }),
    ).resolves.toStrictEqual({
      outcome: "requested",
      outboxEventId,
      wasReplayed: true,
    });
    expect(queryText(execute)).toContain(
      "from private.resend_slack_invitation(",
    );
    const values = (execute as ReturnType<typeof vi.fn>).mock.calls[0]?.slice(
      1,
    );
    expect(values).toStrictEqual([
      memberId,
      authUserId,
      channelId,
      idempotencyKey,
      correlationId,
      null,
    ]);
  });

  it("carries a new address to the resend and answers invalid_request by name", async () => {
    const execute = executorReturning([
      { outcome: "requested", outboxEventId, wasReplayed: false },
    ]);
    await repository(execute).resendSlackInvitation({
      ...actor,
      channelId,
      inviteEmail: "other.person@example.test",
      idempotencyKey,
      correlationId,
    });
    expect((execute as ReturnType<typeof vi.fn>).mock.calls[0]?.at(-1)).toBe(
      "other.person@example.test",
    );
    await expect(
      repository(
        executorReturning([
          {
            outcome: "invalid_request",
            outboxEventId: null,
            wasReplayed: false,
          },
        ]),
      ).resendSlackInvitation({
        ...actor,
        channelId,
        inviteEmail: "not-an-address",
        idempotencyKey,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it("answers too_soon by name", async () => {
    await expect(
      repository(
        executorReturning([
          { outcome: "too_soon", outboxEventId: null, wasReplayed: false },
        ]),
      ).resendSlackInvitation({
        ...actor,
        channelId,
        inviteEmail: null,
        idempotencyKey,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "too_soon" });
  });

  it("requests a channel member for a Slack-shaped user id only", async () => {
    const execute = executorReturning([
      { outcome: "requested", outboxEventId, wasReplayed: false },
    ]);
    await expect(
      repository(execute).requestSlackChannelMember({
        ...actor,
        channelId,
        externalUserId: "U0CLIENT1",
        idempotencyKey,
        correlationId,
      }),
    ).resolves.toStrictEqual({
      outcome: "requested",
      outboxEventId,
      wasReplayed: false,
    });
    await expect(
      repository(execute).requestSlackChannelMember({
        ...actor,
        channelId,
        externalUserId: "tom@example.test",
        idempotencyKey,
        correlationId,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("requests a check and answers not_found by name", async () => {
    await expect(
      repository(
        executorReturning([{ outcome: "requested", outboxEventId }]),
      ).requestSlackChannelCheck({ ...actor, channelId, correlationId }),
    ).resolves.toStrictEqual({ outcome: "requested", outboxEventId });
    await expect(
      repository(
        executorReturning([{ outcome: "not_found", outboxEventId: null }]),
      ).requestSlackChannelCheck({ ...actor, channelId, correlationId }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("reports a failing query as the safe error", async () => {
    await expect(
      repository(
        vi.fn().mockRejectedValue(new Error("connection refused")),
      ).requestSlackChannelCheck({ ...actor, channelId, correlationId }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
