// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  editAutonomousSourcingLearnings: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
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

import { saveAutonomousSourcingLearningsAction } from "./autonomous-sourcing-learning-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const versionId = "00000000-0000-4000-8000-000000000501";
const lineId = "00000000-0000-4000-8000-000000000301";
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
  expectedLockVersion: "4",
  expectedVersionId: versionId,
  idempotencyKey,
  lines: JSON.stringify([
    { sourceLineId: lineId, text: "Prefers a platform background" },
    { sourceLineId: null, text: "Likes people who have been on call" },
  ]),
  roleId,
};

const answered = (outcome: string, change: Record<string, unknown> = {}) => ({
  lineLimit: 15,
  lockVersion: BigInt(5),
  outcome,
  versionId,
  versionNumber: 5,
  wasReplayed: outcome === "replayed",
  ...change,
});
const refused = (outcome: string, lineLimit: number | null = 15) => ({
  lineLimit,
  lockVersion: null,
  outcome,
  versionId: null,
  versionNumber: null,
  wasReplayed: false,
});

function prepare() {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    editAutonomousSourcingLearnings: mocks.editAutonomousSourcingLearnings,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  });
  mocks.editAutonomousSourcingLearnings.mockResolvedValue(answered("edited"));
}

const save = (values: Readonly<Record<string, string>> = fields) =>
  saveAutonomousSourcingLearningsAction(idle, formOf(values));

describe("saveAutonomousSourcingLearningsAction", () => {
  beforeEach(prepare);

  it("saves the whole list as the authenticated Member and refreshes the page", async () => {
    await expect(save()).resolves.toEqual({ edit: "saved", status: "success" });
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledOnce();
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedLockVersion: BigInt(4),
      expectedVersionId: versionId,
      idempotencyKey,
      lines: [
        { sourceLineId: lineId, text: "Prefers a platform background" },
        { sourceLineId: null, text: "Likes people who have been on call" },
      ],
      roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends no version for a Role that had none", async () => {
    await save({ ...fields, expectedLockVersion: "0", expectedVersionId: "" });
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLockVersion: BigInt(0),
        expectedVersionId: null,
      }),
    );
  });

  it("keeps a lock version beyond the safe integer range exact", async () => {
    await save({ ...fields, expectedLockVersion: "9007199254740993" });
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLockVersion: BigInt("9007199254740993"),
      }),
    );
  });

  it("normalises the text the Member typed before it reaches the database", async () => {
    await save({
      ...fields,
      lines: JSON.stringify([
        { sourceLineId: null, text: "  Likes   consulting\n at scale " },
      ]),
    });
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [{ sourceLineId: null, text: "Likes consulting at scale" }],
      }),
    );
  });

  it("reports an unchanged list as stored without a new version", async () => {
    mocks.editAutonomousSourcingLearnings.mockResolvedValue(
      answered("unchanged"),
    );
    await expect(save()).resolves.toEqual({
      edit: "unchanged",
      status: "success",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  it("reports a replayed save as saved", async () => {
    mocks.editAutonomousSourcingLearnings.mockResolvedValue(
      answered("replayed"),
    );
    await expect(save()).resolves.toEqual({ edit: "saved", status: "success" });
  });

  it("still reports success when the page refresh throws after a stored write", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("synthetic revalidation failure");
    });
    await expect(save()).resolves.toEqual({ edit: "saved", status: "success" });
  });

  it.each([
    ["stale", answered("stale"), { code: "stale", status: "error" }, true],
    [
      "idempotency_conflict",
      refused("idempotency_conflict"),
      { code: "conflict", status: "error" },
      false,
    ],
    [
      "invalid_request",
      refused("invalid_request", null),
      { code: "invalid", status: "error" },
      false,
    ],
    [
      "role_not_found",
      refused("role_not_found"),
      { code: "not_found", status: "error" },
      false,
    ],
    [
      "too_many_lines",
      refused("too_many_lines", 3),
      { code: "too_many_lines", limit: 3, status: "error" },
      false,
    ],
    [
      "an outcome it does not know",
      refused("something_new"),
      { code: "unavailable", status: "error" },
      false,
    ],
  ])(
    "words %s as a refusal, and refreshes the page only when the list moved on",
    async (_label, answer, expected, refreshes) => {
      mocks.editAutonomousSourcingLearnings.mockResolvedValue(answer);
      await expect(save()).resolves.toEqual(expected);
      expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
    },
  );

  it("refuses a line that names a protected attribute with its position, before the database", async () => {
    mocks.editAutonomousSourcingLearnings.mockResolvedValue(answered("edited"));
    const state = await save({
      ...fields,
      lines: JSON.stringify([
        { sourceLineId: lineId, text: "Prefers a platform background" },
        { sourceLineId: null, text: "Prefers candidates without children" },
      ]),
    });
    expect(state).toEqual({
      code: "protected_attribute",
      findings: [{ category: "marital_or_family_status", index: 1 }],
      status: "error",
    });
    expect(mocks.editAutonomousSourcingLearnings).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a blank line",
      [{ sourceLineId: null, text: "   " }],
      { code: "empty_line", index: 0, status: "error" },
    ],
    [
      "a line over 300 characters",
      [
        { sourceLineId: null, text: "Fine" },
        { sourceLineId: null, text: "x".repeat(301) },
      ],
      { code: "line_too_long", index: 1, status: "error" },
    ],
    [
      "a repeated line",
      [
        { sourceLineId: null, text: "Same" },
        { sourceLineId: null, text: "same" },
      ],
      { code: "duplicate_line", firstIndex: 0, index: 1, status: "error" },
    ],
  ])(
    "refuses %s with its position, before the database",
    async (_l, lines, expected) => {
      await expect(
        save({ ...fields, lines: JSON.stringify(lines) }),
      ).resolves.toEqual(expected);
      expect(mocks.editAutonomousSourcingLearnings).not.toHaveBeenCalled();
    },
  );

  it("saves a line about a language, a nationality or a place", async () => {
    await save({
      ...fields,
      lines: JSON.stringify([
        {
          sourceLineId: null,
          text: "Must speak fluent German and be based in Berlin",
        },
      ]),
    });
    expect(mocks.editAutonomousSourcingLearnings).toHaveBeenCalledOnce();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.editAutonomousSourcingLearnings.mockResolvedValue(
      refused("actor_forbidden", null),
    );
    await expect(save()).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(save()).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a thrown command",
      () =>
        mocks.editAutonomousSourcingLearnings.mockRejectedValue(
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
    await expect(save()).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("still answers when the handle will not close", async () => {
    mocks.close.mockRejectedValue(new Error("synthetic close failure"));
    await expect(save()).resolves.toEqual({ edit: "saved", status: "success" });
  });

  describe("fields it did not ask for", () => {
    it.each([
      [
        "a missing field",
        (values: Record<string, string>) =>
          Object.fromEntries(
            Object.entries(values).filter(([key]) => key !== "idempotencyKey"),
          ),
      ],
      [
        "an extra field",
        (values: Record<string, string>) => ({
          ...values,
          actorMemberId: actor.id,
        }),
      ],
      [
        "a Role id that is not a UUID",
        (values: Record<string, string>) => ({
          ...values,
          roleId: "nope",
        }),
      ],
      [
        "a version id that is not a UUID",
        (values: Record<string, string>) => ({
          ...values,
          expectedVersionId: "nope",
        }),
      ],
      [
        "a lock version that is not digits",
        (values: Record<string, string>) => ({
          ...values,
          expectedLockVersion: "-1",
        }),
      ],
      [
        "a lock version with a leading zero",
        (values: Record<string, string>) => ({
          ...values,
          expectedLockVersion: "04",
        }),
      ],
      [
        "an idempotency key that is not a UUID",
        (values: Record<string, string>) => ({
          ...values,
          idempotencyKey: "nope",
        }),
      ],
      [
        "lines that are not JSON",
        (values: Record<string, string>) => ({
          ...values,
          lines: "not json",
        }),
      ],
      [
        "lines that are not a list",
        (values: Record<string, string>) => ({
          ...values,
          lines: "{}",
        }),
      ],
      [
        "a line with an extra key",
        (values: Record<string, string>) => ({
          ...values,
          lines: JSON.stringify([
            { extra: 1, sourceLineId: null, text: "One" },
          ]),
        }),
      ],
      [
        "a line with a source that is not a UUID",
        (values: Record<string, string>) => ({
          ...values,
          lines: JSON.stringify([{ sourceLineId: "x", text: "One" }]),
        }),
      ],
      [
        "a line whose text is not a string",
        (values: Record<string, string>) => ({
          ...values,
          lines: JSON.stringify([{ sourceLineId: null, text: 1 }]),
        }),
      ],
      [
        "more than fifty lines",
        (values: Record<string, string>) => ({
          ...values,
          lines: JSON.stringify(
            Array.from({ length: 51 }, (_, index) => ({
              sourceLineId: null,
              text: `Line ${index}`,
            })),
          ),
        }),
      ],
    ])("refuses %s before any database use", async (_label, change) => {
      await expect(save(change({ ...fields }))).resolves.toEqual({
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
        saveAutonomousSourcingLearningsAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("ignores the framework's own fields", async () => {
      const submitted = formOf(fields);
      submitted.set("$ACTION_ID_abc", "x");
      await expect(
        saveAutonomousSourcingLearningsAction(idle, submitted),
      ).resolves.toEqual({ edit: "saved", status: "success" });
    });
  });
});
