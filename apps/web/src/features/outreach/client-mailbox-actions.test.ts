// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  command: vi.fn(),
  request: vi.fn(),
  remediation: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import {
  createClientMailboxInvitationAction,
  mutateClientMailboxAction,
  loadClientMailboxRemediationAction,
} from "./client-mailbox-actions";
import { requestPublicMailboxConnectionAction } from "./public-mailbox-actions";

const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const idle = { status: "idle" } as const;
const token = "x".repeat(43);
function form(value: Record<string, string>) {
  const data = new FormData();
  for (const [key, item] of Object.entries(value)) data.set(key, item);
  return data;
}
const invitation = () =>
  form({
    companyId: id,
    roleId: id,
    idempotencyKey: id,
    email: "JAMIE@example.test",
    firstName: "Jamie",
    lastName: "Example",
    title: "Founder",
  });
const mutation = () =>
  form({
    companyId: id,
    roleId: id,
    idempotencyKey: id,
    action: "assign",
    resourceId: id,
    expectedLockVersion: "2",
    followupPolicy: "finish",
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id, authUserId: authId });
  mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    commandClientMailbox: mocks.command,
    loadClientMailboxRemediation: mocks.remediation,
    requestClientMailboxConnection: mocks.request,
  });
  mocks.command.mockResolvedValue({
    outcome: "accepted",
    resourceId: id,
    lockVersion: 1,
    expiresAt: "2026-11-22T00:00:00Z",
  });
  mocks.request.mockResolvedValue({ outcome: "accepted" });
});

describe("client mailbox Member commands", () => {
  it("generates separate unguessable capabilities, stores only hashes, and supplies authenticated actor", async () => {
    const result = await createClientMailboxInvitationAction(
      idle,
      invitation(),
    );
    expect(result.status).toBe("success");
    if (result.status !== "success") throw new Error("Expected success");
    const connect = result.connectionPath?.split("/").at(-1);
    const admin = result.adminHelpPath?.split("/").at(-1);
    expect(connect).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(admin).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(connect).not.toBe(admin);
    expect(mocks.command).toHaveBeenCalledWith(
      { actorMemberId: id, actorAuthUserId: authId },
      expect.objectContaining({
        action: "invite",
        companyId: id,
        roleId: id,
        email: "jamie@example.test",
        expectedLockVersion: 0,
        tokenHash: createHash("sha256").update(connect!).digest("hex"),
        adminTokenHash: createHash("sha256").update(admin!).digest("hex"),
      }),
    );
    expect(JSON.stringify(mocks.command.mock.calls)).not.toContain(connect);
    expect(JSON.stringify(mocks.command.mock.calls)).not.toContain(admin);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("creates a Company invitation without assigning a role", async () => {
    const data = invitation();
    data.set("roleId", "");
    expect((await createClientMailboxInvitationAction(idle, data)).status).toBe(
      "success",
    );
    expect(mocks.command).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "invite",
        companyId: id,
        roleId: null,
      }),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(
      "/companies/[companyId]",
      "page",
    );
  });
  it("attaches an available inbox with a required destination role and no transfer policy", async () => {
    const data = mutation();
    data.set("action", "attach");
    data.delete("followupPolicy");
    expect((await mutateClientMailboxAction(idle, data)).status).toBe(
      "success",
    );
    expect(mocks.command).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "attach",
        roleId: id,
        expectedLockVersion: 2,
      }),
    );
    mocks.command.mockClear();
    data.set("roleId", "");
    expect(await mutateClientMailboxAction(idle, data)).toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it.each(["extra", "duplicate", "missing", "badEmail", "controlCharacter"])(
    "refuses malformed invite %s before opening database",
    async (attack) => {
      const data = invitation();
      if (attack === "extra") data.set("actorMemberId", id);
      if (attack === "duplicate") data.append("email", "other@example.test");
      if (attack === "missing") data.delete("firstName");
      if (attack === "badEmail") data.set("email", "not-an-email");
      if (attack === "controlCharacter") data.set("title", "Name\nInjected");
      expect(await createClientMailboxInvitationAction(idle, data)).toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );
  it.each(["-1", "1.5", "01", "9007199254740992", "NaN"])(
    "refuses unsafe revision %s",
    async (revision) => {
      const data = mutation();
      data.set("expectedLockVersion", revision);
      expect(await mutateClientMailboxAction(idle, data)).toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );
  it("requires a follow-up decision for assignment and refuses it on unrelated commands", async () => {
    const missing = mutation();
    missing.delete("followupPolicy");
    expect(await mutateClientMailboxAction(idle, missing)).toEqual({
      status: "error",
      code: "invalid",
    });
    const unrelated = mutation();
    unrelated.set("action", "disconnect");
    expect(await mutateClientMailboxAction(idle, unrelated)).toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["revoke", "assign", "disconnect"])(
    "sends exact %s resource and revision through protected command",
    async (action) => {
      const data = mutation();
      data.set("action", action);
      if (action !== "assign") data.delete("followupPolicy");
      expect(await mutateClientMailboxAction(idle, data)).toEqual({
        status: "success",
      });
      expect(mocks.command).toHaveBeenCalledWith(
        { actorMemberId: id, actorAuthUserId: authId },
        expect.objectContaining({
          action,
          resourceId: id,
          expectedLockVersion: 2,
          idempotencyKey: id,
        }),
      );
    },
  );
  it.each([
    ["actor_forbidden", "forbidden"],
    ["invalid_request", "invalid"],
    ["not_found", "not_found"],
    ["state_conflict", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["mailbox_in_use", "mailbox_in_use"],
    ["address_in_use", "ownership_conflict"],
    ["provider_unavailable", "provider_unavailable"],
    ["future_outcome", "unavailable"],
  ])("maps refusal %s without claiming success", async (outcome, code) => {
    mocks.command.mockResolvedValue({ outcome });
    expect(await mutateClientMailboxAction(idle, mutation())).toEqual({
      status: "error",
      code,
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("does not catch the Member redirect", async () => {
    const redirect = new Error("redirect");
    mocks.actor.mockRejectedValue(redirect);
    await expect(
      createClientMailboxInvitationAction(idle, invitation()),
    ).rejects.toBe(redirect);
    await expect(mutateClientMailboxAction(idle, mutation())).rejects.toBe(
      redirect,
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("keeps committed results when refresh or close fails", async () => {
    mocks.revalidate.mockImplementation(() => {
      throw new Error("refresh");
    });
    mocks.close.mockRejectedValue(new Error("close"));
    expect(await mutateClientMailboxAction(idle, mutation())).toEqual({
      status: "success",
    });
    expect(
      (await createClientMailboxInvitationAction(idle, invitation())).status,
    ).toBe("success");
  });
  it.each(["config", "command"])(
    "fails closed on %s exception",
    async (where) => {
      if (where === "config")
        mocks.config.mockImplementation(() => {
          throw new Error("config");
        });
      else mocks.command.mockRejectedValue(new Error("database"));
      expect(await mutateClientMailboxAction(idle, mutation())).toEqual({
        status: "error",
        code: "unavailable",
      });
    },
  );
});

describe("public connection capability command", () => {
  it("hashes the capability and never requires a Provena login", async () => {
    expect(
      await requestPublicMailboxConnectionAction(idle, form({ token })),
    ).toEqual({ status: "pending" });
    expect(mocks.request).toHaveBeenCalledWith(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it.each(["extra", "duplicate", "missing", "malformed"])(
    "rejects %s before any database operation",
    async (attack) => {
      const data = form({ token });
      if (attack === "extra") data.set("email", "wrong@example.test");
      if (attack === "duplicate") data.append("token", token);
      if (attack === "missing") data.delete("token");
      if (attack === "malformed") data.set("token", "guess");
      expect(await requestPublicMailboxConnectionAction(idle, data)).toEqual({
        status: "unavailable",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );
  it("cannot use a refused/admin capability or claim an unknown result succeeded", async () => {
    for (const outcome of ["unavailable", "future_outcome"]) {
      mocks.request.mockResolvedValue({ outcome });
      expect(
        await requestPublicMailboxConnectionAction(idle, form({ token })),
      ).toEqual({ status: "unavailable" });
    }
  });
  it("keeps admitted work pending through a refresh failure", async () => {
    mocks.request.mockResolvedValue({ outcome: "pending" });
    mocks.revalidate.mockImplementation(() => {
      throw new Error("refresh");
    });
    expect(
      await requestPublicMailboxConnectionAction(idle, form({ token })),
    ).toEqual({ status: "pending" });
  });
  it("closes after a failed request without leaking details", async () => {
    mocks.request.mockRejectedValue(new Error("private provider error"));
    expect(
      await requestPublicMailboxConnectionAction(idle, form({ token })),
    ).toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

describe("Member mailbox remediation", () => {
  it("loads details with authenticated actor and exact invitation only", async () => {
    const view = {
      outcome: "loaded",
      invitationId: id,
      lockVersion: 8,
      entries: [],
    };
    mocks.remediation.mockResolvedValue(view);
    expect(
      await loadClientMailboxRemediationAction(
        idle,
        form({ invitationId: id }),
      ),
    ).toEqual({ status: "ready", view });
    expect(mocks.remediation).toHaveBeenCalledWith(
      { actorMemberId: id, actorAuthUserId: authId },
      id,
    );
  });
  it("rejects injected actor fields before opening the database", async () => {
    expect(
      await loadClientMailboxRemediationAction(
        idle,
        form({ invitationId: id, actorMemberId: id }),
      ),
    ).toEqual({ status: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("does not reveal refused remediation details", async () => {
    mocks.remediation.mockResolvedValue({ outcome: "actor_forbidden" });
    expect(
      await loadClientMailboxRemediationAction(
        idle,
        form({ invitationId: id }),
      ),
    ).toEqual({ status: "unavailable" });
  });
  it("preserves authentication redirects for remediation reads", async () => {
    mocks.actor.mockRejectedValue(new Error("redirect"));
    await expect(
      loadClientMailboxRemediationAction(idle, form({ invitationId: id })),
    ).rejects.toThrow("redirect");
  });
  it.each(["account_removed", "preexisting_account_retained"])(
    "records an explicit %s attestation",
    async (resolution) => {
      const data = mutation();
      data.set("action", "resolve_remediation");
      data.delete("followupPolicy");
      data.set("remediationResolution", resolution);
      expect(await mutateClientMailboxAction(idle, data)).toEqual({
        status: "success",
      });
      expect(mocks.command).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: "resolve_remediation",
          remediationResolution: resolution,
          resourceId: id,
        }),
      );
    },
  );
  it("refuses resolution without a review result", async () => {
    const data = mutation();
    data.set("action", "resolve_remediation");
    data.delete("followupPolicy");
    expect(await mutateClientMailboxAction(idle, data)).toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.command).not.toHaveBeenCalled();
  });
});
