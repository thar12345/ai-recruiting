// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  load: vi.fn(),
  reuse: vi.fn(),
  wake: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@provena/application", () => ({
  reuseCompanySendingDomain: mocks.reuse,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedA2OutboxWake: mocks.wake,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import {
  loadCompanySendingDomainsAction,
  reuseCompanySendingDomainAction,
} from "./company-sending-actions";

const id = "00000000-0000-4000-8000-000000000001";
function form(): FormData {
  const value = new FormData();
  for (const [key, entry] of Object.entries({
    roleId: id,
    companySendingDomainId: id,
    expectedRoleLockVersion: "0",
    idempotencyKey: id,
    inboxes: JSON.stringify([
      {
        firstName: "Jamie",
        lastName: "Example",
        title: "Founder",
        localPart: "jamie",
      },
    ]),
  }))
    value.set(key, entry);
  return value;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id, authUserId: id });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    loadReusableCompanySendingDomains: mocks.load,
  });
  mocks.load.mockResolvedValue({
    outcome: "ready",
    roleLockVersion: BigInt(0),
    domains: [],
  });
  mocks.reuse.mockResolvedValue({
    outcome: "set_up",
    sendingDomainId: id,
    outboxEventIds: [id],
  });
});

describe("company domain sending actions", () => {
  it("loads domains through the authenticated role-scoped database door", async () => {
    expect(await loadCompanySendingDomainsAction({ roleId: id })).toEqual({
      status: "ready",
      roleLockVersion: "0",
      domains: [],
    });
    expect(mocks.load).toHaveBeenCalledWith({
      roleId: id,
      actorMemberId: id,
      actorAuthUserId: id,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("rejects injected company scope before opening the database", async () => {
    expect(
      await loadCompanySendingDomainsAction({ roleId: id, companyId: id }),
    ).toEqual({ status: "error", code: "not-found" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["extra", "duplicate", "json", "revision", "domain"])(
    "rejects malformed %s form fields before a write",
    async (kind) => {
      const data = form();
      if (kind === "extra") data.set("companyId", id);
      if (kind === "duplicate") data.append("roleId", id);
      if (kind === "json") data.set("inboxes", "bad-json");
      if (kind === "revision") data.set("expectedRoleLockVersion", "-1");
      if (kind === "domain")
        data.set("companySendingDomainId", "shared.example.test");
      expect(
        await reuseCompanySendingDomainAction({ status: "idle" }, data),
      ).toEqual({ status: "error", code: "invalid" });
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.wake).not.toHaveBeenCalled();
    },
  );
  it("persists the request before waking mailbox orders and refreshing the role", async () => {
    expect(
      await reuseCompanySendingDomainAction({ status: "idle" }, form()),
    ).toEqual({ status: "success" });
    expect(mocks.reuse).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorMemberId: id,
        actorAuthUserId: id,
        companySendingDomainId: id,
        roleId: id,
        expectedRoleLockVersion: BigInt(0),
      }),
    );
    expect(mocks.wake).toHaveBeenCalledWith({
      outboxEventId: id,
      correlationId: expect.any(String),
    });
    expect(mocks.reuse.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.wake.mock.invocationCallOrder[0]!,
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(`/roles/${id}/outreach`);
  });
  it.each([
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "not-found"],
    ["domain_not_available", "domain-not-available"],
    ["role_already_set_up", "role-already-set-up"],
    ["local_part_taken", "local-part-taken"],
    ["conflict", "conflict"],
    ["invalid_request", "invalid"],
    ["unknown", "unavailable"],
  ])("maps %s without scheduling purchases", async (outcome, code) => {
    mocks.reuse.mockResolvedValue({ outcome });
    expect(
      await reuseCompanySendingDomainAction({ status: "idle" }, form()),
    ).toEqual({ status: "error", code });
    expect(mocks.wake).not.toHaveBeenCalled();
  });
  it("preserves a successful commit if refresh or close fails", async () => {
    mocks.revalidate.mockImplementation(() => {
      throw new Error("refresh failed");
    });
    mocks.close.mockRejectedValue(new Error("close failed"));
    expect(
      await reuseCompanySendingDomainAction({ status: "idle" }, form()),
    ).toEqual({ status: "success" });
  });
  it("does not swallow authentication redirects", async () => {
    mocks.actor.mockRejectedValue(new Error("auth redirect"));
    await expect(
      reuseCompanySendingDomainAction({ status: "idle" }, form()),
    ).rejects.toThrow("auth redirect");
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
