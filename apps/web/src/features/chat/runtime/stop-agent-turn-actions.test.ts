// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  stopAgentTurn: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({ stopAgentTurn: mocks.stopAgentTurn }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { stopAgentTurnAction } from "./stop-agent-turn-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const turnId = "00000000-0000-4000-8000-000000000201";

function form(value: string = turnId) {
  const submitted = new FormData();
  submitted.set("turnId", value);
  return submitted;
}

describe("stopAgentTurnAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.stopAgentTurn.mockResolvedValue({
      outcome: "stopped",
      turnStatus: "cancelled",
    });
  });

  it("stops the turn with the authenticated Member pair and a correlation id", async () => {
    await expect(stopAgentTurnAction(form())).resolves.toEqual({
      status: "stopped",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.stopAgentTurn).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        turnId,
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("checks the Member before anything else", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
    await expect(stopAgentTurnAction(form())).rejects.toThrow("redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.stopAgentTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["stopped", { status: "stopped" }],
    ["already_stopped", { status: "stopped" }],
    ["already_settled", { status: "settled" }],
    ["not_found", { code: "not_found", status: "error" }],
    ["actor_forbidden", { code: "forbidden", status: "error" }],
    ["invalid_request", { code: "invalid", status: "error" }],
    ["surprise", { code: "unavailable", status: "error" }],
  ])("maps the %s outcome", async (outcome, expected) => {
    mocks.stopAgentTurn.mockResolvedValue({ outcome, turnStatus: "cancelled" });
    await expect(stopAgentTurnAction(form())).resolves.toEqual(expected);
  });

  it.each([
    ["a missing turn id", new FormData()],
    ["a malformed turn id", form("nope")],
    [
      "an extra field",
      (() => {
        const submitted = form();
        submitted.set("extra", "1");
        return submitted;
      })(),
    ],
    [
      "a repeated turn id",
      (() => {
        const submitted = form();
        submitted.append("turnId", turnId);
        return submitted;
      })(),
    ],
  ])("refuses %s without opening a database", async (_name, submitted) => {
    await expect(stopAgentTurnAction(submitted)).resolves.toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores the framework's own action fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "");
    await expect(stopAgentTurnAction(submitted)).resolves.toEqual({
      status: "stopped",
    });
  });

  it("never reports a stop it is unsure of, and still closes the database", async () => {
    mocks.stopAgentTurn.mockRejectedValue(new Error("database down"));
    await expect(stopAgentTurnAction(form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("config");
    });
    await expect(stopAgentTurnAction(form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
  });
});
