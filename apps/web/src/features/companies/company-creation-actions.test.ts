// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createCompany: vi.fn(),
  createDatabase: vi.fn(),
  config: vi.fn(),
  actor: vi.fn(),
  close: vi.fn(),
  revalidate: vi.fn(),
  wake: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({ createCompany: mocks.createCompany }));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.wake,
}));
import { createCompanyAction } from "./company-creation-actions";
const idle = { status: "idle" } as const;
const id = "00000000-0000-4000-8000-000000000101";
function form() {
  const f = new FormData();
  for (const [k, v] of Object.entries({
    name: "Acme",
    primaryDomain: "acme.example",
    trainingUse: "denied",
    idempotencyKey: id,
  }))
    f.set(k, v);
  return f;
}
describe("createCompanyAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.actor.mockResolvedValue({ id, authUserId: id });
    mocks.config.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.createCompany.mockResolvedValue({
      outcome: "created",
      companySlug: "acme",
      outboxEventId: id,
    });
  });
  it("uses the session actor and wakes research only after a confirmed write", async () => {
    expect(await createCompanyAction(idle, form())).toEqual({
      status: "success",
      companySlug: "acme",
    });
    expect(mocks.createCompany).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorMemberId: id,
        actorAuthUserId: id,
        name: "Acme",
        trainingUse: "denied",
      }),
    );
    expect(mocks.wake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId: id,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each(["extra", "duplicate", "file", "invalid-id"])(
    "rejects %s form attacks before opening a database",
    async (attack) => {
      const f = form();
      if (attack === "extra") f.set("actorMemberId", id);
      if (attack === "duplicate") f.append("name", "Other");
      if (attack === "file") f.set("name", new Blob(["x"]));
      if (attack === "invalid-id") f.set("idempotencyKey", "no");
      expect(await createCompanyAction(idle, f)).toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );
  it("does not swallow the authentication redirect", async () => {
    mocks.actor.mockRejectedValue(new Error("redirect"));
    await expect(createCompanyAction(idle, form())).rejects.toThrow("redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it.each([
    ["actor_forbidden", "forbidden"],
    ["company_already_exists", "duplicate"],
    ["company_inactive", "inactive"],
    ["idempotency_conflict", "conflict"],
    ["invalid_request", "invalid"],
    ["unexpected", "unavailable"],
  ])("maps %s without scheduling research", async (outcome, code) => {
    mocks.createCompany.mockResolvedValue({ outcome });
    expect(await createCompanyAction(idle, form())).toEqual({
      status: "error",
      code,
    });
    expect(mocks.wake).not.toHaveBeenCalled();
  });
  it("preserves success when cache invalidation, wake or connection close fails", async () => {
    mocks.revalidate.mockImplementation(() => {
      throw new Error("cache");
    });
    mocks.wake.mockImplementation(() => {
      throw new Error("wake");
    });
    mocks.close.mockRejectedValue(new Error("close"));
    expect(await createCompanyAction(idle, form())).toEqual({
      status: "success",
      companySlug: "acme",
    });
  });
  it("reports a failed command and closes its connection", async () => {
    mocks.createCompany.mockRejectedValue(new Error("database"));
    expect(await createCompanyAction(idle, form())).toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.wake).not.toHaveBeenCalled();
  });
  it("reports configuration failure without trying to create a database", async () => {
    mocks.config.mockImplementation(() => {
      throw new Error("config");
    });
    expect(await createCompanyAction(idle, form())).toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
