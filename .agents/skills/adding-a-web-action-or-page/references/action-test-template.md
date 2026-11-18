# Action test template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```ts
// @vitest-environment node
// Source: the Sourcing tab's candidate decision action test (trimmed; the tab was
// removed). A live action of the same shape is apps/web/src/features/chat/pack-decision-actions.ts.
// Copy to apps/web/src/features/<area>/<name>-actions.test.ts. Change the
// import below to the real action module.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
// next/navigation is deliberately not mocked when the action never redirects.

import { exampleAction } from "./server-action-template";

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
const fields = {
  roleId: "00000000-0000-4000-8000-000000000201",
  runId: "00000000-0000-4000-8000-000000000202",
  resultId: "00000000-0000-4000-8000-000000000203",
  candidacyId: "00000000-0000-4000-8000-000000000204",
  profileSnapshotId: "00000000-0000-4000-8000-000000000205",
  strategyVersionId: "00000000-0000-4000-8000-000000000206",
  expectedLockVersion: "9007199254740993",
  expectedReviewDisposition: "pending",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
};
const receipt = {
  actorMemberId: actor.id,
  occurredAt: new Date("2026-09-21T00:00:00Z"),
};
const idle = { status: "idle" } as const;

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  return submitted;
}

describe("exampleAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      approveReviewedCandidate: mocks.approveReviewedCandidate,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.approveReviewedCandidate.mockResolvedValue({
      outcome: "approved",
      receipt,
    });
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await exampleAction(idle, form());
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns the stored result and revalidates", async () => {
    await expect(exampleAction(idle, form())).resolves.toEqual({
      status: "success",
      saved: {
        actorMemberId: actor.id,
        occurredAt: "2026-09-21T00:00:00.000Z",
      },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      `/roles/${fields.roleId}`,
      "layout",
    );
  });

  it.each([{ roleId: "invalid" }, { expectedLockVersion: "01" }])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(exampleAction(idle, form(overrides))).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("resultId", fields.resultId);
      if (kind === "missing") submitted.delete("profileSnapshotId");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      await expect(exampleAction(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(exampleAction(idle, form())).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["state_conflict", "conflict"],
    ["not_found", "unavailable"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to %s without revalidating", async (outcome, code) => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({ outcome });
    await expect(exampleAction(idle, form())).resolves.toMatchObject({
      status: "error",
      code,
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.approveReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    await expect(exampleAction(idle, form())).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(exampleAction(idle, form())).resolves.toMatchObject({
      status: "success",
    });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(exampleAction(idle, form())).resolves.toEqual({
        status: "error",
        code: "unavailable",
      });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    },
  );
});
```
