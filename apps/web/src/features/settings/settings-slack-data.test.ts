// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  gate: vi.fn(),
  loadSummary: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.gate,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import type { SlackConnectionSummary } from "@provena/application";

import {
  loadSettingsSlackData,
  toSettingsSlackView,
} from "./settings-slack-data";

const checkedAt = new Date("2026-09-22T09:55:00.000Z");
const generatedAt = new Date("2026-09-22T10:00:00.000Z");

function summary(
  overrides: Partial<SlackConnectionSummary> = {},
): SlackConnectionSummary {
  return {
    channels: [
      {
        channelName: "provena-warp",
        companyId: "00000000-0000-4000-8000-000000000301",
        companyName: "Warp",
        companySlug: "warp",
        healthReason: null,
        id: "00000000-0000-4000-8000-000000000302",
        inviteState: "sent",
        status: "pending",
      },
      {
        channelName: "provena-acme",
        companyId: "00000000-0000-4000-8000-000000000401",
        companyName: "Acme",
        companySlug: "acme",
        healthReason: "bot_removed",
        id: "00000000-0000-4000-8000-000000000402",
        inviteState: "accepted",
        status: "disconnected",
      },
    ],
    connection: {
      lastCheckedAt: checkedAt,
      lastErrorCode: null,
      status: "connected",
      teamName: "Provena",
    },
    ...overrides,
  };
}

describe("toSettingsSlackView", () => {
  it("OS36 projects a connected row with its team, check time and every channel's pill", () => {
    expect(toSettingsSlackView(summary(), generatedAt)).toEqual({
      channels: [
        {
          channelName: "provena-warp",
          companyName: "Warp",
          companySlug: "warp",
          id: "00000000-0000-4000-8000-000000000302",
          pill: "pending",
        },
        {
          channelName: "provena-acme",
          companyName: "Acme",
          companySlug: "acme",
          id: "00000000-0000-4000-8000-000000000402",
          pill: "unhealthy",
        },
      ],
      generatedAt: "2026-09-22T10:00:00.000Z",
      lastCheckedAt: "2026-09-22T09:55:00.000Z",
      status: "connected",
      teamName: "Provena",
    });
  });

  it("reads a declined invitation and a connected channel as their own pills", () => {
    const view = toSettingsSlackView(
      summary({
        channels: [
          { ...summary().channels[0]!, inviteState: "declined" },
          {
            ...summary().channels[1]!,
            healthReason: null,
            status: "connected",
          },
        ],
      }),
      generatedAt,
    );
    expect(
      view.status === "connected" && view.channels.map((row) => row.pill),
    ).toEqual(["declined", "connected"]);
  });

  it.each([
    ["no connection row", null],
    [
      "a pending row",
      {
        lastCheckedAt: null,
        lastErrorCode: null,
        status: "pending",
        teamName: null,
      },
    ],
    [
      "an unprobed row",
      {
        lastCheckedAt: null,
        lastErrorCode: "not_probed",
        status: "disconnected",
        teamName: null,
      },
    ],
    [
      "a row without a token",
      {
        lastCheckedAt: checkedAt,
        lastErrorCode: "provider_not_configured",
        status: "disconnected",
        teamName: null,
      },
    ],
  ] as const)("OS35 reads %s as not configured", (_, connection) => {
    expect(toSettingsSlackView(summary({ connection }), generatedAt)).toEqual({
      status: "not_configured",
    });
  });

  it("reads a degraded row as its own state rather than as healthy", () => {
    expect(
      toSettingsSlackView(
        summary({
          connection: {
            lastCheckedAt: checkedAt,
            lastErrorCode: "ratelimited",
            status: "degraded",
            teamName: "Provena",
          },
        }),
        generatedAt,
      ),
    ).toMatchObject({ status: "degraded", teamName: "Provena" });
  });

  it("OS37 reads a refused token as disconnected with the code and keeps the rows", () => {
    const view = toSettingsSlackView(
      summary({
        connection: {
          lastCheckedAt: checkedAt,
          lastErrorCode: "invalid_auth",
          status: "disconnected",
          teamName: "Provena",
        },
      }),
      generatedAt,
    );
    expect(view).toMatchObject({
      code: "invalid_auth",
      status: "disconnected",
    });
    expect(view.status === "disconnected" && view.channels).toHaveLength(2);
  });
});

describe("loadSettingsSlackData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gate.mockReturnValue(true);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadSlackConnectionSummary: mocks.loadSummary,
    });
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: "00000000-0000-4000-8000-000000000201",
      id: "00000000-0000-4000-8000-000000000101",
    });
  });

  it("reads nothing with the gate off", async () => {
    mocks.gate.mockReturnValue(false);
    await expect(loadSettingsSlackData()).resolves.toEqual({
      status: "not_configured",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("projects a loaded summary and closes the handle", async () => {
    mocks.loadSummary.mockResolvedValue({
      outcome: "loaded",
      summary: summary(),
    });
    await expect(loadSettingsSlackData()).resolves.toMatchObject({
      status: "connected",
      teamName: "Provena",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("OS38 reports a refusal or a failing read as unavailable", async () => {
    mocks.loadSummary.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    await expect(loadSettingsSlackData()).resolves.toEqual({
      status: "unavailable",
    });
    mocks.loadSummary.mockRejectedValueOnce(new Error("connection refused"));
    await expect(loadSettingsSlackData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });
});
