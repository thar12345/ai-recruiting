// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  database: vi.fn(),
  command: vi.fn(),
  attach: vi.fn(),
  close: vi.fn(),
  actor: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.database }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { commandClientLinkedInAction } from "./client-linkedin-actions";
const companyId = "00000000-0000-4000-8000-000000000101",
  roleId = "00000000-0000-4000-8000-000000000201",
  invitationId = "00000000-0000-4000-8000-000000000301",
  idempotencyKey = "00000000-0000-4000-8000-000000000401";
function form(action: "invite" | "revoke" = "invite") {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    companyId,
    roleId,
    idempotencyKey,
    action,
    ...(action === "invite"
      ? {
          expectedProfileUrl:
            "https://www.linkedin.com/in/Synthetic-Sender?trk=example",
          senderTitle: "Hiring manager",
          proxyCountryCode: "CA",
        }
      : { invitationId, lockVersion: "1" }),
  }))
    form.set(key, value);
  return form;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    heyReachConnectionEnabled: true,
  });
  mocks.actor.mockResolvedValue({ id: "member", authUserId: "auth" });
  mocks.database.mockReturnValue({
    commandClientLinkedInInvitation: mocks.command,
    attachClientLinkedInSender: mocks.attach,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.command.mockResolvedValue({
    outcome: "accepted",
    invitationId,
    lockVersion: 1,
  });
});
describe("CPL private LinkedIn invitation boundary", () => {
  it("allows connection setup without an unused sender title", async () => {
    const input = form();
    input.set("senderTitle", "");
    expect(
      await commandClientLinkedInAction({ status: "idle" }, input),
    ).toMatchObject({ status: "success" });
    expect(mocks.command).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ senderTitle: "" }),
    );
  });
  it("normalizes ordinary pasted LinkedIn URL and uses authenticated ownership", async () => {
    const result = await commandClientLinkedInAction(
      { status: "idle" },
      form(),
    );
    expect(result).toMatchObject({ status: "success", invitationId });
    expect(mocks.command).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      expect.objectContaining({
        expectedProfileUrl: "https://www.linkedin.com/in/synthetic-sender/",
        proxyCountryCode: "CA",
      }),
    );
  });
  it("rejects extra owner/workspace selectors and invalid profiles", async () => {
    const attack = form();
    attack.set("ownerId", companyId);
    expect(
      await commandClientLinkedInAction({ status: "idle" }, attack),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.database).not.toHaveBeenCalled();
    const unsupported = form();
    unsupported.set("expectedProfileUrl", "https://example.test/profile");
    expect(
      await commandClientLinkedInAction({ status: "idle" }, unsupported),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it("allows authorized revoke when positive login is disabled", async () => {
    mocks.config.mockReturnValue({
      databaseUrl: "postgresql://test-only",
      heyReachConnectionEnabled: false,
    });
    expect(
      await commandClientLinkedInAction({ status: "idle" }, form("revoke")),
    ).toMatchObject({ status: "success" });
    expect(mocks.command).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "revoke", tokenHash: null }),
    );
    mocks.command.mockClear();
    expect(
      await commandClientLinkedInAction({ status: "idle" }, form()),
    ).toEqual({ status: "error", code: "workspace_unavailable" });
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it("never returns a new token as authority for an uncertain existing invitation", async () => {
    mocks.command.mockRejectedValueOnce(
      new Error("lost response after commit"),
    );
    expect(
      await commandClientLinkedInAction({ status: "idle" }, form()),
    ).toEqual({ status: "error", code: "unavailable" });
    mocks.command.mockResolvedValueOnce({ outcome: "idempotency_conflict" });
    const retry = await commandClientLinkedInAction({ status: "idle" }, form());
    expect(retry).toEqual({ status: "error", code: "conflict" });
    expect(retry).not.toHaveProperty("token");
    mocks.command.mockResolvedValueOnce({
      outcome: "accepted",
      invitationId,
      lockVersion: 2,
    });
    expect(
      await commandClientLinkedInAction({ status: "idle" }, form("revoke")),
    ).toMatchObject({ status: "success", lockVersion: 2 });
    const replacement = form();
    replacement.set("idempotencyKey", "00000000-0000-4000-8000-000000000501");
    mocks.command.mockResolvedValueOnce({
      outcome: "accepted",
      invitationId: "replacement",
      lockVersion: 1,
    });
    expect(
      await commandClientLinkedInAction({ status: "idle" }, replacement),
    ).toMatchObject({
      status: "success",
      invitationId: "replacement",
      token: expect.any(String),
    });
  });
});
