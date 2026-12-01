// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  close: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  createInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));

import {
  createClientConnectInvitationAction,
  revokeClientConnectInvitationAction,
} from "./client-connect-actions";

const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const companyId = "00000000-0000-4000-8000-000000000003";
const idempotencyKey = "00000000-0000-4000-8000-000000000004";
const idle = { status: "idle" } as const;
const existing = {
  companyId,
  contactEmail: "Client@Example.test",
  contactName: "Cam Client",
  idempotencyKey,
};
const proposed = {
  contactEmail: "client@example.test",
  idempotencyKey,
  proposedCompanyName: "Newco Labs",
  trainingUse: "denied",
};

function form(value: Record<string, string>) {
  const data = new FormData();
  for (const [name, item] of Object.entries(value)) data.set(name, item);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id, authUserId: authId });
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    mcpPublicOrigin: "https://mcp.example.test",
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    createClientConnectInvitation: mocks.createInvitation,
    revokeClientConnectInvitation: mocks.revokeInvitation,
  });
  mocks.createInvitation.mockResolvedValue({
    outcome: "accepted",
    invitationId: id,
    expiresAt: "2026-12-06T00:00:00Z",
    lockVersion: 0,
  });
  mocks.revokeInvitation.mockResolvedValue({
    outcome: "accepted",
    invitationId: id,
    lockVersion: 1,
  });
});

describe("createClientConnectInvitationAction", () => {
  it("creates a link for an existing Company with the session Member and returns its path", async () => {
    const result = await createClientConnectInvitationAction(
      idle,
      form(existing),
    );
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const token = result.connectionPath.replace("/connect/mcp/", "");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(mocks.createInvitation).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: id, actorAuthUserId: authId },
      {
        company: { kind: "existing", companyId },
        contactEmail: "client@example.test",
        contactName: "Cam Client",
        tokenHash: createHash("sha256").update(token).digest("hex"),
        idempotencyKey,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
    );
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never sends the raw token to the database", async () => {
    const result = await createClientConnectInvitationAction(
      idle,
      form(existing),
    );
    if (result.status !== "success") throw new Error("expected success");
    const token = result.connectionPath.replace("/connect/mcp/", "");
    expect(JSON.stringify(mocks.createInvitation.mock.calls)).not.toContain(
      token,
    );
  });

  it("creates a link for a proposed company with an explicit data-use choice", async () => {
    await createClientConnectInvitationAction(idle, form(proposed));
    expect(mocks.createInvitation).toHaveBeenCalledWith(
      { actorMemberId: id, actorAuthUserId: authId },
      expect.objectContaining({
        company: { kind: "new", name: "Newco Labs", trainingUse: "denied" },
        contactName: null,
      }),
    );
  });

  it.each([
    ["a malformed email", { contactEmail: "not-an-email" }],
    ["a malformed Company id", { companyId: "x" }],
    ["a malformed idempotency key", { idempotencyKey: "x" }],
    ["a contact name over 200 characters", { contactName: "n".repeat(201) }],
  ])("refuses %s without opening a database", async (_label, override) => {
    await expect(
      createClientConnectInvitationAction(
        idle,
        form({ ...existing, ...override }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["a proposed name without a data-use choice", { trainingUse: "" }],
    ["a data-use choice that is not allowed or denied", { trainingUse: "yes" }],
    ["a blank proposed name", { proposedCompanyName: "" }],
  ])("refuses %s without opening a database", async (_label, override) => {
    await expect(
      createClientConnectInvitationAction(
        idle,
        form({ ...proposed, ...override }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["both a Company and a proposed name", { ...existing, ...proposed }],
    [
      "neither a Company nor a proposed name",
      { ...existing, companyId: undefined },
    ],
    ["a missing data-use choice", { ...proposed, trainingUse: undefined }],
    ["an actor field", { ...existing, actorMemberId: id }],
    ["a token field", { ...existing, token: "x".repeat(43) }],
  ])("rejects %s as a field attack", async (_label, value) => {
    const data = new FormData();
    for (const [name, item] of Object.entries(value))
      if (item !== undefined) data.set(name, item);
    await expect(
      createClientConnectInvitationAction(idle, data),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects a duplicated field", async () => {
    const data = form(existing);
    data.append("contactEmail", "other@example.test");
    await expect(
      createClientConnectInvitationAction(idle, data),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.actor.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      createClientConnectInvitationAction(idle, form(existing)),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["company_exists", "company_exists"],
    ["idempotency_conflict", "conflict"],
    ["invalid_request", "invalid"],
    ["something_new", "unavailable"],
  ])("maps the %s outcome to %s", async (outcome, code) => {
    mocks.createInvitation.mockResolvedValue({ outcome });
    await expect(
      createClientConnectInvitationAction(idle, form(existing)),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([["the origin is unset", { databaseUrl: "postgresql://test-only" }]])(
    "fails closed as unavailable when %s",
    async (_label, config) => {
      mocks.config.mockReturnValue(config);
      await expect(
        createClientConnectInvitationAction(idle, form(existing)),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("fails closed as unavailable when the config cannot be read", async () => {
    mocks.config.mockImplementation(() => {
      throw new Error("bad config");
    });
    await expect(
      createClientConnectInvitationAction(idle, form(existing)),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("returns unavailable when the command throws, and still closes", async () => {
    mocks.createInvitation.mockRejectedValue(new Error("down"));
    await expect(
      createClientConnectInvitationAction(idle, form(existing)),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps a stored link when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      createClientConnectInvitationAction(idle, form(existing)),
    ).resolves.toMatchObject({ status: "success" });
  });
});

describe("revokeClientConnectInvitationAction", () => {
  it("revokes with the session Member and no expected version", async () => {
    await expect(
      revokeClientConnectInvitationAction(
        idle,
        form({ invitationId: companyId }),
      ),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.revokeInvitation).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: id, actorAuthUserId: authId },
      {
        invitationId: companyId,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["a malformed id", { invitationId: "x" }],
    ["a missing id", {}],
    ["an actor field", { invitationId: companyId, actorMemberId: id }],
    ["a version field", { invitationId: companyId, lockVersion: "1" }],
  ])("rejects %s without opening a database", async (_label, value) => {
    await expect(
      revokeClientConnectInvitationAction(idle, form(value)),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.actor.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      revokeClientConnectInvitationAction(
        idle,
        form({ invitationId: companyId }),
      ),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["already_closed", "conflict"],
    ["invalid_request", "invalid"],
    ["something_new", "unavailable"],
  ])("maps the %s outcome to %s", async (outcome, code) => {
    mocks.revokeInvitation.mockResolvedValue({ outcome });
    await expect(
      revokeClientConnectInvitationAction(
        idle,
        form({ invitationId: companyId }),
      ),
    ).resolves.toEqual({ status: "error", code });
  });

  it("returns unavailable when the command throws, and still closes", async () => {
    mocks.revokeInvitation.mockRejectedValue(new Error("down"));
    await expect(
      revokeClientConnectInvitationAction(
        idle,
        form({ invitationId: companyId }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns success when closing the database fails after the write", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      revokeClientConnectInvitationAction(
        idle,
        form({ invitationId: companyId }),
      ),
    ).resolves.toEqual({ status: "success" });
  });
});
