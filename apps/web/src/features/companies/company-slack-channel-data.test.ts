// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadChannel: vi.fn(),
  loadConfig: vi.fn(),
  loadSummary: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  loadCompanySlackChannelData,
  slackChannelOpenHref,
} from "./company-slack-channel-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const identity = Object.freeze({
  companyId: "00000000-0000-4000-8000-000000000301",
  name: "Warp",
  slug: "warp",
});
const checkedAt = new Date("2026-09-22T09:55:00.000Z");

function storedChannel(overrides: Record<string, unknown> = {}) {
  return {
    channelName: "provena-warp",
    clientJoinedAt: null,
    healthReason: null,
    id: "00000000-0000-4000-8000-000000000302",
    installationTeamId: "T0SYNTH01",
    inviteLastSentAt: checkedAt,
    inviteSentAt: checkedAt,
    inviteState: "sent",
    inviteStateChangedAt: checkedAt,
    invitedEmail: "jane@example.test",
    lastCheckedAt: null,
    pendingInviteUserCount: 0,
    permalinkChannelId: "C0SYNCH01",
    remoteTeamCount: 0,
    remoteTeamIds: [],
    status: "pending",
    ...overrides,
  };
}

describe("loadCompanySlackChannelData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.loadConfig.mockReturnValue({
      databaseUrl: "postgresql://test-only",
      slackClientApprovalEnabled: true,
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCompanySlackChannel: mocks.loadChannel,
      loadSlackConnectionSummary: mocks.loadSummary,
    });
    mocks.requireActiveMember.mockResolvedValue(actor);
  });

  it("reads nothing with the gate off", async () => {
    mocks.loadConfig.mockReturnValue({ slackClientApprovalEnabled: false });
    await expect(loadCompanySlackChannelData(identity)).resolves.toEqual({
      status: "not_configured",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("keeps the gate closed when configuration cannot be read", async () => {
    mocks.loadConfig.mockImplementation(() => {
      throw new Error("unreadable");
    });
    await expect(loadCompanySlackChannelData(identity)).resolves.toEqual({
      status: "not_configured",
    });
  });

  it("projects the stored channel with ISO dates, the Slack link and search readiness", async () => {
    mocks.loadChannel.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        channel: storedChannel({
          clientJoinedAt: checkedAt,
          inviteState: "accepted",
          lastCheckedAt: checkedAt,
          remoteTeamCount: 1,
          remoteTeamIds: ["T0CLIENT1"],
          status: "connected",
        }),
        request: {
          createdAt: checkedAt,
          failureCode: null,
          id: "00000000-0000-4000-8000-000000000303",
          requestedName: "provena-warp",
          status: "created",
        },
        suggestedInviteEmail: "jane@example.test",
        suggestedName: "provena-warp",
      },
    });

    const state = await loadCompanySlackChannelData(identity);
    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(state.view).toMatchObject({
      channel: {
        clientJoinedAt: "2026-09-22T09:55:00.000Z",
        directorySearchable: true,
        lastCheckedAt: "2026-09-22T09:55:00.000Z",
        openInSlackHref: "https://app.slack.com/client/T0SYNTH01/C0SYNCH01",
        status: "connected",
        tokenErrorCode: null,
      },
      companyId: identity.companyId,
      companyName: "Warp",
      companySlug: "warp",
      request: {
        failureCode: null,
        requestedName: "provena-warp",
        status: "created",
      },
      suggestedInviteEmail: "jane@example.test",
      suggestedName: "provena-warp",
    });
    expect(mocks.loadChannel).toHaveBeenCalledWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    expect(mocks.loadSummary).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("reads the probe's error code only for a token_invalid channel", async () => {
    mocks.loadChannel.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        channel: storedChannel({
          healthReason: "token_invalid",
          status: "disconnected",
        }),
        request: null,
        suggestedInviteEmail: null,
        suggestedName: "provena-warp",
      },
    });
    mocks.loadSummary.mockResolvedValue({
      outcome: "loaded",
      summary: {
        channels: [],
        connection: {
          lastCheckedAt: checkedAt,
          lastErrorCode: "invalid_auth",
          status: "disconnected",
          teamName: null,
        },
      },
    });

    const state = await loadCompanySlackChannelData(identity);
    expect(state).toMatchObject({
      status: "ready",
      view: { channel: { tokenErrorCode: "invalid_auth" } },
    });
  });

  it("answers not_found and a mid-flight refusal without throwing", async () => {
    mocks.loadChannel.mockResolvedValueOnce({ outcome: "not_found" });
    await expect(loadCompanySlackChannelData(identity)).resolves.toEqual({
      status: "not_found",
    });
    mocks.loadChannel.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    await expect(loadCompanySlackChannelData(identity)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("reports a failing read as unavailable and closes the handle", async () => {
    mocks.loadChannel.mockRejectedValue(new Error("connection refused"));
    await expect(loadCompanySlackChannelData(identity)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
});

describe("slackChannelOpenHref", () => {
  it("builds the client link only when both ids are known", () => {
    expect(slackChannelOpenHref("T0SYNTH01", "C0SYNCH01")).toBe(
      "https://app.slack.com/client/T0SYNTH01/C0SYNCH01",
    );
    expect(slackChannelOpenHref(null, "C0SYNCH01")).toBeNull();
    expect(slackChannelOpenHref("T0SYNTH01", null)).toBeNull();
  });
});
