// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  createInteractive: vi.fn(),
  gate: vi.fn(),
  listTeamUsers: vi.fn(),
  load: vi.fn(),
  member: vi.fn(),
  request: vi.fn(),
  requireActiveMember: vi.fn(),
  resend: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({
    databaseUrl: "postgresql://test-only",
    slackBotToken: "xoxb-synthetic",
  }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("@provena/integrations/slack/interactive", () => ({
  createSlackInteractive: mocks.createInteractive,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.gate,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));

import { idleSlackChannelActionState } from "./slack-channel-action-state";
import {
  requestSlackChannelAction,
  requestSlackChannelCheckAction,
  requestSlackChannelMemberAction,
  resendSlackInvitationAction,
  searchSlackDirectoryAction,
} from "./slack-channel-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const companyId = "33333333-3333-4333-8333-333333333333";
const channelId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const outboxEventId = "66666666-6666-4666-8666-666666666666";
const requestId = "77777777-7777-4777-8777-777777777777";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

function requestForm(overrides: Record<string, string> = {}): FormData {
  return form({
    channelName: "Provena-Warp ",
    companyId,
    companySlug: "warp",
    idempotencyKey,
    inviteEmail: " jane@example.test ",
    replacesChannelId: "",
    ...overrides,
  });
}

function loadedChannel(overrides: Record<string, unknown> = {}) {
  return {
    outcome: "loaded",
    snapshot: {
      channel: {
        id: channelId,
        installationTeamId: "T0PROVENA",
        remoteTeamIds: ["T0CLIENT1"],
        status: "connected",
        ...overrides,
      },
      request: null,
      suggestedInviteEmail: null,
      suggestedName: "provena-warp",
    },
  };
}

describe("the Slack channel Server Actions", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.gate.mockReturnValue(true);
    mocks.close.mockResolvedValue(undefined);
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCompanySlackChannel: mocks.load,
      requestSlackChannel: mocks.request,
      requestSlackChannelCheck: mocks.check,
      requestSlackChannelMember: mocks.member,
      resendSlackInvitation: mocks.resend,
    });
    mocks.createInteractive.mockReturnValue({
      listTeamUsers: mocks.listTeamUsers,
    });
  });

  it("re-checks the Member before anything else", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirected"));
    await expect(
      requestSlackChannelAction(idleSlackChannelActionState, requestForm()),
    ).rejects.toThrow("redirected");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails closed with the gate off, calling nothing", async () => {
    mocks.gate.mockReturnValue(false);
    await expect(
      requestSlackChannelAction(idleSlackChannelActionState, requestForm()),
    ).resolves.toEqual({
      action: "request",
      code: "not-configured",
      field: null,
      status: "error",
    });
    await expect(
      searchSlackDirectoryAction({ companyId, query: "" }),
    ).resolves.toEqual({ status: "not_configured" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("normalizes the name and address, records the request, revalidates and wakes", async () => {
    mocks.request.mockResolvedValue({
      outboxEventId,
      outcome: "requested",
      requestId,
      wasReplayed: false,
    });

    await expect(
      requestSlackChannelAction(idleSlackChannelActionState, requestForm()),
    ).resolves.toEqual({
      action: "request",
      status: "success",
      wasReplayed: false,
    });

    expect(mocks.request).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelName: "provena-warp",
      companyId,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      idempotencyKey,
      inviteEmail: "jane@example.test",
      replacesChannelId: null,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/companies/warp");
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: mocks.request.mock.calls[0]?.[0].correlationId,
      outboxEventId,
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("carries the replaced channel id through", async () => {
    mocks.request.mockResolvedValue({
      outboxEventId,
      outcome: "requested",
      requestId,
      wasReplayed: true,
    });
    await requestSlackChannelAction(
      idleSlackChannelActionState,
      requestForm({ replacesChannelId: channelId }),
    );
    expect(mocks.request.mock.calls[0]?.[0].replacesChannelId).toBe(channelId);
  });

  it("refuses a malformed name and address against the field without a round trip", async () => {
    await expect(
      requestSlackChannelAction(
        idleSlackChannelActionState,
        requestForm({ channelName: "Warp Team!" }),
      ),
    ).resolves.toEqual({
      action: "request",
      code: "name-invalid",
      field: "channelName",
      status: "error",
    });
    await expect(
      requestSlackChannelAction(
        idleSlackChannelActionState,
        requestForm({ inviteEmail: "jane" }),
      ),
    ).resolves.toEqual({
      action: "request",
      code: "email-invalid",
      field: "inviteEmail",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["name_claimed", "name-claimed", "channelName"],
    ["actor_forbidden", "forbidden", null],
    ["channel_request_open", "request-open", null],
    ["channel_live", "channel-live", null],
    ["company_archived", "company-archived", null],
    ["company_not_found", "not-found", null],
    ["idempotency_conflict", "unavailable", null],
    ["invalid_request", "unavailable", null],
  ])("maps a request refused as %s", async (outcome, code, field) => {
    mocks.request.mockResolvedValue({ outcome });
    await expect(
      requestSlackChannelAction(idleSlackChannelActionState, requestForm()),
    ).resolves.toEqual({ action: "request", code, field, status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("reports a failing database as unavailable and closes the handle", async () => {
    mocks.request.mockRejectedValue(new Error("connection refused"));
    await expect(
      requestSlackChannelAction(idleSlackChannelActionState, requestForm()),
    ).resolves.toEqual({
      action: "request",
      code: "unavailable",
      field: null,
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("resends an invitation to the stored address and maps too_soon and not_pending by name", async () => {
    const resendForm = form({ channelId, companySlug: "warp", idempotencyKey });
    mocks.resend.mockResolvedValueOnce({
      outboxEventId,
      outcome: "requested",
      wasReplayed: false,
    });
    await expect(
      resendSlackInvitationAction(idleSlackChannelActionState, resendForm),
    ).resolves.toEqual({
      action: "resend",
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.resend).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelId,
      correlationId: expect.any(String),
      idempotencyKey,
      inviteEmail: null,
    });
    expect(mocks.scheduleWake).toHaveBeenCalledTimes(1);

    mocks.resend.mockResolvedValueOnce({ outcome: "too_soon" });
    await expect(
      resendSlackInvitationAction(idleSlackChannelActionState, resendForm),
    ).resolves.toMatchObject({ code: "too-soon", status: "error" });
    mocks.resend.mockResolvedValueOnce({ outcome: "not_pending" });
    await expect(
      resendSlackInvitationAction(idleSlackChannelActionState, resendForm),
    ).resolves.toMatchObject({ code: "not-pending", status: "error" });
    expect(mocks.scheduleWake).toHaveBeenCalledTimes(1);
  });

  it("resends to a new address when one is posted, refusing a malformed one against the field", async () => {
    mocks.resend.mockResolvedValueOnce({
      outboxEventId,
      outcome: "requested",
      wasReplayed: false,
    });
    await resendSlackInvitationAction(
      idleSlackChannelActionState,
      form({
        channelId,
        companySlug: "warp",
        idempotencyKey,
        inviteEmail: " other.person@example.test ",
      }),
    );
    expect(mocks.resend.mock.calls[0]?.[0].inviteEmail).toBe(
      "other.person@example.test",
    );

    await expect(
      resendSlackInvitationAction(
        idleSlackChannelActionState,
        form({
          channelId,
          companySlug: "warp",
          idempotencyKey,
          inviteEmail: "jane",
        }),
      ),
    ).resolves.toEqual({
      action: "resend",
      code: "email-invalid",
      field: "inviteEmail",
      status: "error",
    });
    expect(mocks.resend).toHaveBeenCalledTimes(1);

    mocks.resend.mockResolvedValueOnce({ outcome: "invalid_request" });
    await expect(
      resendSlackInvitationAction(
        idleSlackChannelActionState,
        form({
          channelId,
          companySlug: "warp",
          idempotencyKey,
          inviteEmail: "other.person@example.test",
        }),
      ),
    ).resolves.toMatchObject({ code: "email-invalid", field: "inviteEmail" });
  });

  it("requests a channel member only for a Slack-shaped user id", async () => {
    mocks.member.mockResolvedValue({
      outboxEventId,
      outcome: "requested",
      wasReplayed: false,
    });
    await expect(
      requestSlackChannelMemberAction(
        idleSlackChannelActionState,
        form({
          channelId,
          companySlug: "warp",
          externalUserId: "U0CLIENT1",
          idempotencyKey,
        }),
      ),
    ).resolves.toEqual({
      action: "member",
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.member.mock.calls[0]?.[0].externalUserId).toBe("U0CLIENT1");

    await expect(
      requestSlackChannelMemberAction(
        idleSlackChannelActionState,
        form({
          channelId,
          companySlug: "warp",
          externalUserId: "tom@example.test",
          idempotencyKey,
        }),
      ),
    ).resolves.toMatchObject({ code: "unavailable", status: "error" });
    expect(mocks.member).toHaveBeenCalledTimes(1);

    mocks.member.mockResolvedValueOnce({ outcome: "not_connected" });
    await expect(
      requestSlackChannelMemberAction(
        idleSlackChannelActionState,
        form({
          channelId,
          companySlug: "warp",
          externalUserId: "U0CLIENT1",
          idempotencyKey,
        }),
      ),
    ).resolves.toMatchObject({ code: "not-connected", status: "error" });
  });

  it("requests a check without a key and maps not_found", async () => {
    mocks.check.mockResolvedValueOnce({ outboxEventId, outcome: "requested" });
    await expect(
      requestSlackChannelCheckAction(
        idleSlackChannelActionState,
        form({ channelId, companySlug: "warp" }),
      ),
    ).resolves.toEqual({
      action: "check",
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.check).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelId,
      correlationId: expect.any(String),
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/companies/warp");

    mocks.check.mockResolvedValueOnce({ outcome: "not_found" });
    await expect(
      requestSlackChannelCheckAction(
        idleSlackChannelActionState,
        form({ channelId, companySlug: "warp" }),
      ),
    ).resolves.toMatchObject({ code: "not-found", status: "error" });
  });
});

describe("the Slack directory search", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.gate.mockReturnValue(true);
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCompanySlackChannel: mocks.load,
    });
    mocks.createInteractive.mockReturnValue({
      listTeamUsers: mocks.listTeamUsers,
    });
  });

  it("re-reads the channel under the Member's own authorization and searches the Provena installation workspace", async () => {
    mocks.load.mockResolvedValue(loadedChannel());
    mocks.listTeamUsers.mockResolvedValue({
      ok: true,
      value: {
        nextCursor: null,
        users: [
          {
            displayName: "Tom Becker",
            teamId: "T0PROVENA",
            title: "Co-founder",
            userId: "U0CLIENT1",
          },
          {
            displayName: "Ada Lin",
            teamId: "T0PROVENA",
            title: "Engineer",
            userId: "U0CLIENT2",
          },
        ],
      },
    });

    await expect(
      searchSlackDirectoryAction({ companyId, query: "tom" }),
    ).resolves.toEqual({
      people: [
        { name: "Tom Becker", title: "Co-founder", userId: "U0CLIENT1" },
      ],
      status: "ok",
    });
    expect(mocks.load).toHaveBeenCalledWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      companyId,
    );
    expect(mocks.createInteractive.mock.calls[0]?.[0].botToken).toBe(
      "xoxb-synthetic",
    );
    expect(mocks.listTeamUsers).toHaveBeenCalledWith({ teamId: "T0PROVENA" });
  });

  it("says when the channel is not connected and never asks Slack", async () => {
    mocks.load.mockResolvedValue(
      loadedChannel({ status: "pending", remoteTeamIds: [] }),
    );
    await expect(
      searchSlackDirectoryAction({ companyId, query: "" }),
    ).resolves.toEqual({ status: "not_connected" });
    expect(mocks.listTeamUsers).not.toHaveBeenCalled();
  });

  it("refuses an input the dialog could not have sent", async () => {
    await expect(
      searchSlackDirectoryAction({ companyId, query: "x".repeat(81) }),
    ).resolves.toEqual({ status: "unavailable" });
    await expect(
      searchSlackDirectoryAction({ companyId: "warp", query: "" }),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("reports a Slack refusal as unavailable", async () => {
    mocks.load.mockResolvedValue(
      loadedChannel({ installationTeamId: "T0OTHER" }),
    );
    mocks.listTeamUsers.mockResolvedValue({ error: "invalid_auth", ok: false });
    await expect(
      searchSlackDirectoryAction({ companyId, query: "" }),
    ).resolves.toEqual({ status: "unavailable" });
  });
});
