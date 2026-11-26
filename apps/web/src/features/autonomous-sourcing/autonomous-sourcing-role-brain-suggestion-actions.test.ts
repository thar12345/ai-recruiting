// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  resolveAutonomousSourcingRoleBrainSuggestion: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { resolveAutonomousSourcingRoleBrainSuggestionAction } from "./autonomous-sourcing-role-brain-suggestion-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const suggestionId = "00000000-0000-4000-8000-000000000701";
const idempotencyKey = "00000000-0000-4000-8000-000000000207";
const idle = { status: "idle" } as const;
const path = `/beta/autonomous-sourcing/${roleId}/learnings`;
const correlationId = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

function formOf(values: Readonly<Record<string, string>>): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries(values)) submitted.set(key, value);
  return submitted;
}

const fields = {
  expectedLockVersion: "2",
  idempotencyKey,
  resolution: "dismissed",
  roleId,
  suggestionId,
};

const answered = (
  outcome: string,
  status: string | null = null,
  lockVersion: bigint | null = null,
) => ({
  lockVersion,
  outcome,
  status,
  wasReplayed: outcome === "replayed",
});

function prepare() {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    resolveAutonomousSourcingRoleBrainSuggestion:
      mocks.resolveAutonomousSourcingRoleBrainSuggestion,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  });
  mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockResolvedValue(
    answered("resolved", "dismissed", BigInt(3)),
  );
}

const resolve = (values: Readonly<Record<string, string>> = fields) =>
  resolveAutonomousSourcingRoleBrainSuggestionAction(idle, formOf(values));

describe("resolveAutonomousSourcingRoleBrainSuggestionAction", () => {
  beforeEach(prepare);

  it("dismisses the suggestion as the authenticated Member and refreshes the page", async () => {
    await expect(resolve()).resolves.toEqual({
      resolution: "dismissed",
      status: "success",
    });
    expect(
      mocks.resolveAutonomousSourcingRoleBrainSuggestion,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedLockVersion: BigInt(2),
      idempotencyKey,
      resolution: "dismissed",
      roleId,
      suggestionId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("marks a suggestion done the same way", async () => {
    mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockResolvedValue(
      answered("resolved", "done", BigInt(3)),
    );
    await expect(resolve({ ...fields, resolution: "done" })).resolves.toEqual({
      resolution: "done",
      status: "success",
    });
    expect(
      mocks.resolveAutonomousSourcingRoleBrainSuggestion,
    ).toHaveBeenCalledWith(expect.objectContaining({ resolution: "done" }));
  });

  it("keeps a lock version beyond the safe integer range exact", async () => {
    await resolve({ ...fields, expectedLockVersion: "9007199254740993" });
    expect(
      mocks.resolveAutonomousSourcingRoleBrainSuggestion,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLockVersion: BigInt("9007199254740993"),
      }),
    );
  });

  it("reports a replayed request as the resolution it asked for", async () => {
    mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockResolvedValue(
      answered("replayed", "dismissed", BigInt(3)),
    );
    await expect(resolve()).resolves.toEqual({
      resolution: "dismissed",
      status: "success",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  it("still reports success when the page refresh throws after a stored write", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("synthetic revalidation failure");
    });
    await expect(resolve()).resolves.toEqual({
      resolution: "dismissed",
      status: "success",
    });
  });

  it.each([
    ["stale", answered("stale", "open", BigInt(4)), "stale", true],
    [
      "already_resolved",
      answered("already_resolved", "done", BigInt(3)),
      "already_resolved",
      true,
    ],
    [
      "out_of_date",
      answered("out_of_date", "out_of_date", BigInt(3)),
      "out_of_date",
      true,
    ],
    [
      "idempotency_conflict",
      answered("idempotency_conflict"),
      "conflict",
      false,
    ],
    ["invalid_request", answered("invalid_request"), "invalid", false],
    ["not_found", answered("not_found"), "not_found", false],
    ["role_not_found", answered("role_not_found"), "not_found", false],
    [
      "an outcome it does not know",
      answered("something_new"),
      "unavailable",
      false,
    ],
  ])(
    "words %s as a refusal, and refreshes the page only when the suggestion moved on",
    async (_label, answer, code, refreshes) => {
      mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockResolvedValue(
        answer,
      );
      await expect(resolve()).resolves.toEqual({ code, status: "error" });
      expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
    },
  );

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockResolvedValue(
      answered("actor_forbidden"),
    );
    await expect(resolve()).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(resolve()).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a thrown command",
      () =>
        mocks.resolveAutonomousSourcingRoleBrainSuggestion.mockRejectedValue(
          new Error("down"),
        ),
    ],
    [
      "an unreadable configuration",
      () =>
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("synthetic private configuration");
        }),
    ],
    [
      "a refused connection",
      () =>
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("synthetic connection failure");
        }),
    ],
  ])("words %s as unavailable", async (_label, arrange) => {
    arrange();
    await expect(resolve()).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("still succeeds when closing the handle fails", async () => {
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(resolve()).resolves.toEqual({
      resolution: "dismissed",
      status: "success",
    });
  });

  it.each([
    ["a missing field", { ...fields, resolution: undefined }],
    ["an extra field", { ...fields, actorMemberId: actor.id }],
    ["a resolution of open", { ...fields, resolution: "open" }],
    ["a resolution of out of date", { ...fields, resolution: "out_of_date" }],
    ["a Role id that is not a UUID", { ...fields, roleId: "x" }],
    ["a suggestion id that is not a UUID", { ...fields, suggestionId: "x" }],
    [
      "an idempotency key that is not a UUID",
      { ...fields, idempotencyKey: "x" },
    ],
    ["a negative lock version", { ...fields, expectedLockVersion: "-1" }],
    [
      "a lock version with a leading zero",
      { ...fields, expectedLockVersion: "01" },
    ],
    [
      "a lock version that is not digits",
      { ...fields, expectedLockVersion: "1e3" },
    ],
    [
      "a lock version of 19 digits",
      { ...fields, expectedLockVersion: "1234567890123456789" },
    ],
  ])("refuses %s before any database use", async (_label, values) => {
    const posted = Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined),
    ) as Record<string, string>;
    await expect(resolve(posted)).resolves.toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a field posted twice", async () => {
    const submitted = formOf(fields);
    submitted.append("roleId", roleId);
    await expect(
      resolveAutonomousSourcingRoleBrainSuggestionAction(idle, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores the framework's own fields", async () => {
    const submitted = formOf(fields);
    submitted.set("$ACTION_ID_synthetic", "x");
    await expect(
      resolveAutonomousSourcingRoleBrainSuggestionAction(idle, submitted),
    ).resolves.toEqual({ resolution: "dismissed", status: "success" });
  });
});
