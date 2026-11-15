// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  load: vi.fn(),
  publicLoad: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
import {
  loadClientMailboxesData,
  loadPublicMailboxInvitationData,
} from "./client-mailbox-data";
const id = "00000000-0000-4000-8000-000000000001";
const token = "x".repeat(43);
const view = {
  outcome: "loaded",
  companyName: "Example",
  roleTitle: "Engineer",
  email: "jamie@example.test",
  expiresAt: "2026-11-22T00:00:00Z",
  status: "connecting",
  remediationRequired: false,
  authorizationUrl:
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=example",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id, authUserId: id });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    loadClientMailboxes: mocks.load,
    loadClientMailboxInvitation: mocks.publicLoad,
  });
  mocks.publicLoad.mockResolvedValue(view);
  mocks.load.mockResolvedValue({
    outcome: "loaded",
    companyId: id,
    roleId: id,
    invitations: [],
    mailboxes: [],
  });
});
describe("client mailbox loaders", () => {
  it("authorizes company mailbox inventory using the current Member and exact role", async () => {
    expect(
      (await loadClientMailboxesData({ companyId: id, roleId: id })).status,
    ).toBe("ready");
    expect(mocks.load).toHaveBeenCalledWith(
      { actorMemberId: id, actorAuthUserId: id },
      { companyId: id, roleId: id },
    );
  });
  it("loads a Company inventory without inventing a role", async () => {
    await loadClientMailboxesData({ companyId: id, roleId: null });
    expect(mocks.load).toHaveBeenCalledWith(
      { actorMemberId: id, actorAuthUserId: id },
      { companyId: id, roleId: null },
    );
  });
  it("preserves auth redirects", async () => {
    const redirect = new Error("redirect");
    mocks.actor.mockRejectedValue(redirect);
    await expect(
      loadClientMailboxesData({ companyId: id, roleId: id }),
    ).rejects.toBe(redirect);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("does not represent a failed inventory read as an empty company", async () => {
    mocks.load.mockRejectedValue(new Error("database"));
    expect(
      await loadClientMailboxesData({ companyId: id, roleId: id }),
    ).toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each(["actor_forbidden", "not_found", "invalid_request"])(
    "does not expose refused inventory: %s",
    async (outcome) => {
      mocks.load.mockResolvedValue({ outcome });
      expect(
        await loadClientMailboxesData({ companyId: id, roleId: id }),
      ).toEqual({
        status: "not_found",
      });
    },
  );
  it("reads a hashed public capability without a Member session or provider side effect", async () => {
    expect(await loadPublicMailboxInvitationData(token, "connect")).toEqual({
      status: "ready",
      view,
    });
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.publicLoad).toHaveBeenCalledWith(
      createHash("sha256").update(token).digest("hex"),
      "connect",
    );
  });
  it("never serializes a connection authorization URL into administrator help", async () => {
    expect(await loadPublicMailboxInvitationData(token, "admin")).toEqual({
      status: "ready",
      view: { ...view, authorizationUrl: null },
    });
    expect(mocks.publicLoad).toHaveBeenCalledWith(expect.any(String), "admin");
  });
  it.each([
    "https://attacker.test/oauth",
    "javascript:alert(1)",
    "https://accounts.google.com.attacker.test/o/oauth2/auth",
    "https://user@accounts.google.com/o/oauth2/auth",
    "https://accounts.google.com/elsewhere",
    "https://accounts.google.com/o/oauth2/auth#token",
  ])("drops unexpected authorization URL %s", async (authorizationUrl) => {
    mocks.publicLoad.mockResolvedValue({ ...view, authorizationUrl });
    const result = await loadPublicMailboxInvitationData(token, "connect");
    expect(result.status === "ready" && result.view.authorizationUrl).toBe(
      null,
    );
  });
  it("rejects malformed capability before opening resources", async () => {
    expect(await loadPublicMailboxInvitationData("guess", "connect")).toEqual({
      status: "unavailable",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("renders expired/revoked/refused capabilities as unavailable", async () => {
    mocks.publicLoad.mockResolvedValue({ outcome: "unavailable" });
    expect(await loadPublicMailboxInvitationData(token, "connect")).toEqual({
      status: "unavailable",
    });
  });
  it("returns unavailable and closes after failed public read", async () => {
    mocks.publicLoad.mockRejectedValue(new Error("private details"));
    expect(await loadPublicMailboxInvitationData(token, "connect")).toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
