// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSendingConnectionSummary: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  loadSendingConnectionSummary: mocks.loadSendingConnectionSummary,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadSettingsConnectionData } from "./settings-connection-data";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const database = Object.freeze({ close: mocks.close });
const checkedAt = new Date("2026-09-04T11:45:00.000Z");

const mailboxes = Object.freeze({
  failed: 0,
  notStarted: 1,
  paused: 0,
  ready: 2,
  warming: 3,
});

describe("loadSettingsConnectionData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.requireActiveMember.mockResolvedValue(
      Object.freeze({ authUserId: actorAuthUserId, id: actorMemberId }),
    );
  });

  it("projects the stored summary with an ISO check time", async () => {
    mocks.loadSendingConnectionSummary.mockResolvedValue(
      Object.freeze({
        globalUnmatchedReplyCount: 4,
        lastErrorCode: null,
        lastHealthCheckAt: checkedAt,
        mailboxes,
        provider: "instantly",
        status: "connected",
        webhookState: "lagging",
      }),
    );

    await expect(loadSettingsConnectionData()).resolves.toStrictEqual({
      globalUnmatchedReplyCount: 4,
      lastCheckedAt: "2026-09-04T11:45:00.000Z",
      lastErrorCode: null,
      mailboxes,
      status: "connected",
      webhookState: "lagging",
    });
    expect(mocks.loadSendingConnectionSummary).toHaveBeenCalledWith(
      database,
      { actorAuthUserId, actorMemberId },
      "instantly",
    );
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("projects an unprobed connection as pending with no check time", async () => {
    mocks.loadSendingConnectionSummary.mockResolvedValue(
      Object.freeze({
        globalUnmatchedReplyCount: 0,
        lastErrorCode: null,
        lastHealthCheckAt: null,
        mailboxes,
        provider: "instantly",
        status: "pending",
        webhookState: "missing",
      }),
    );

    await expect(loadSettingsConnectionData()).resolves.toStrictEqual({
      globalUnmatchedReplyCount: 0,
      lastCheckedAt: null,
      lastErrorCode: null,
      mailboxes,
      status: "pending",
      webhookState: "missing",
    });
  });

  it("reports a refused read as unavailable rather than as a status", async () => {
    mocks.loadSendingConnectionSummary.mockResolvedValue(null);

    await expect(loadSettingsConnectionData()).resolves.toBeNull();
  });

  it("closes the handle and reports unavailable when the read throws", async () => {
    mocks.loadSendingConnectionSummary.mockRejectedValue(
      new Error("The runtime database is unavailable."),
    );

    await expect(loadSettingsConnectionData()).resolves.toBeNull();
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
});
