// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addAutonomousSourcingExclusion: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  liftAutonomousSourcingExclusion: vi.fn(),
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

import {
  excludeListedCompanyAction,
  excludeNamedCompanyAction,
  liftExclusionAction,
} from "./autonomous-sourcing-exclusion-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const idempotencyKey = "00000000-0000-4000-8000-000000000207";
const idle = { status: "idle" } as const;
const companiesPath = `/beta/autonomous-sourcing/${roleId}/companies`;
const reviewPath = `/beta/autonomous-sourcing/${roleId}/review`;
const correlationId = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

function formOf(values: Readonly<Record<string, string>>): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries(values)) submitted.set(key, value);
  return submitted;
}

const listedFields = {
  idempotencyKey,
  note: "  No poaching agreement  ",
  roleId,
  targetCompanyId: "00000000-0000-4000-8000-000000000301",
};
const namedFields = {
  displayName: "  Quill Partners  ",
  idempotencyKey,
  note: "",
  roleId,
  website: "https://www.Quill.example.test/careers",
};
const liftFields = {
  exclusionId: "00000000-0000-4000-8000-000000000401",
  expectedLockVersion: "9007199254740993",
  idempotencyKey,
  roleId,
};

const added = (outcome: string, change: Record<string, unknown> = {}) => ({
  cancelledSearchCount: 1,
  exclusionId: "00000000-0000-4000-8000-000000000401",
  lockVersion: BigInt(0),
  matchedCount: 2,
  outcome,
  wasReplayed: false,
  ...change,
});
const empty = (outcome: string) => ({
  cancelledSearchCount: null,
  exclusionId: null,
  lockVersion: null,
  matchedCount: null,
  outcome,
  wasReplayed: false,
});
const lifted = (outcome: string, lockVersion: bigint | null = BigInt(4)) => ({
  lockVersion,
  outcome,
  wasReplayed: false,
});

function prepare() {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    addAutonomousSourcingExclusion: mocks.addAutonomousSourcingExclusion,
    close: mocks.close,
    liftAutonomousSourcingExclusion: mocks.liftAutonomousSourcingExclusion,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  });
  mocks.addAutonomousSourcingExclusion.mockResolvedValue(added("excluded"));
  mocks.liftAutonomousSourcingExclusion.mockResolvedValue(lifted("lifted"));
}

type Case = Readonly<{
  action: (state: typeof idle, formData: FormData) => Promise<unknown>;
  command: ReturnType<typeof vi.fn>;
  fields: Readonly<Record<string, string>>;
  name: string;
  /** What a stored change reports. */
  success: Readonly<Record<string, unknown>>;
  stored: (outcome: string) => unknown;
}>;
const cases: readonly Case[] = [
  {
    action: excludeListedCompanyAction,
    command: mocks.addAutonomousSourcingExclusion,
    fields: listedFields,
    name: "excludeListedCompanyAction",
    stored: (outcome) => added(outcome),
    success: {
      cancelledSearchCount: 1,
      edit: "excluded",
      matchedCount: 2,
      status: "success",
    },
  },
  {
    action: excludeNamedCompanyAction,
    command: mocks.addAutonomousSourcingExclusion,
    fields: namedFields,
    name: "excludeNamedCompanyAction",
    stored: (outcome) => added(outcome),
    success: {
      cancelledSearchCount: 1,
      edit: "excluded",
      matchedCount: 2,
      status: "success",
    },
  },
  {
    action: liftExclusionAction,
    command: mocks.liftAutonomousSourcingExclusion,
    fields: liftFields,
    name: "liftExclusionAction",
    stored: (outcome) => lifted(outcome),
    success: {
      cancelledSearchCount: 0,
      edit: "lifted",
      matchedCount: 0,
      status: "success",
    },
  },
];

describe.each(cases)("$name", (testCase) => {
  beforeEach(prepare);

  it("reports the change as success and refreshes the Companies and Review pages", async () => {
    mocks.liftAutonomousSourcingExclusion.mockResolvedValue(lifted("lifted"));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toEqual(testCase.success);
    expect(mocks.revalidatePath.mock.calls).toEqual([
      [companiesPath],
      [reviewPath],
    ]);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["unchanged", "replayed"])(
    "reports %s as the change the Member asked for",
    async (outcome) => {
      testCase.command.mockResolvedValueOnce(testCase.stored(outcome));
      await expect(
        testCase.action(idle, formOf(testCase.fields)),
      ).resolves.toMatchObject({ status: "success" });
    },
  );

  it.each(["duplicate", "missing", "actor", "extra", "role"])(
    "rejects a %s field attack without opening a database",
    async (kind) => {
      const submitted = formOf(testCase.fields);
      if (kind === "duplicate") submitted.append("roleId", roleId);
      if (kind === "missing") submitted.delete("idempotencyKey");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "extra") submitted.set("excluded", "true");
      if (kind === "role") submitted.set("companyId", roleId);

      await expect(testCase.action(idle, submitted)).resolves.toEqual({
        code: "invalid",
        status: "error",
      });
      expect(testCase.command).not.toHaveBeenCalled();
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each([{ roleId: "invalid" }, { idempotencyKey: "invalid" }])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        testCase.action(idle, formOf({ ...testCase.fields, ...overrides })),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = formOf(testCase.fields);
    submitted.set("$ACTION_ID_abc", "");
    await expect(testCase.action(idle, submitted)).resolves.toMatchObject({
      status: "success",
    });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    testCase.command.mockResolvedValueOnce(
      testCase.name === "liftExclusionAction"
        ? lifted("actor_forbidden", null)
        : empty("actor_forbidden"),
    );
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", "not_found", false],
    ["role_not_found", "not_found", false],
    ["invalid_request", "invalid", false],
    ["idempotency_conflict", "conflict", true],
  ])("words the refusal %s as %s", async (outcome, code, refreshes) => {
    testCase.command.mockResolvedValueOnce(testCase.stored(outcome));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 2 : 0);
  });

  it("words an outcome it does not know as unavailable", async () => {
    testCase.command.mockResolvedValueOnce(testCase.stored("made_up"));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
  });

  it("words a thrown command, a thrown connection and a failed close as unavailable", async () => {
    testCase.command.mockRejectedValueOnce(new Error("down"));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();

    mocks.createDatabase.mockImplementationOnce(() => {
      throw new Error("synthetic private configuration");
    });
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toEqual({ code: "unavailable", status: "error" });

    testCase.command.mockResolvedValueOnce(testCase.stored("lifted"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("keeps a stored change when a refresh throws, and still refreshes the other page", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("no cache");
    });
    await expect(
      testCase.action(idle, formOf(testCase.fields)),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
  });
});

describe("excludeListedCompanyAction", () => {
  beforeEach(prepare);

  it("sends the listed company, the trimmed reason and the Member pair", async () => {
    await excludeListedCompanyAction(idle, formOf(listedFields));

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.addAutonomousSourcingExclusion,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey,
      note: "No poaching agreement",
      roleId,
      subject: {
        source: "listed",
        targetCompanyId: listedFields.targetCompanyId,
      },
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
  });

  it("sends no reason when it is blank", async () => {
    await excludeListedCompanyAction(
      idle,
      formOf({ ...listedFields, note: "   " }),
    );
    expect(mocks.addAutonomousSourcingExclusion).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
    );
  });

  it("refuses a reason over 500 characters without opening a database", async () => {
    await expect(
      excludeListedCompanyAction(
        idle,
        formOf({ ...listedFields, note: "n".repeat(501) }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("accepts a reason of exactly 500 characters", async () => {
    await expect(
      excludeListedCompanyAction(
        idle,
        formOf({ ...listedFields, note: "n".repeat(500) }),
      ),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("refuses a company id that is not a UUID", async () => {
    await expect(
      excludeListedCompanyAction(
        idle,
        formOf({ ...listedFields, targetCompanyId: "invalid" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("words an already excluded company, and refreshes so the row shows it", async () => {
    mocks.addAutonomousSourcingExclusion.mockResolvedValueOnce(
      added("already_excluded", { cancelledSearchCount: 0, matchedCount: 0 }),
    );
    await expect(
      excludeListedCompanyAction(idle, formOf(listedFields)),
    ).resolves.toEqual({ code: "already_excluded", status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
  });
});

describe("excludeNamedCompanyAction", () => {
  beforeEach(prepare);

  it("sends the trimmed name and the website reduced to its host", async () => {
    await excludeNamedCompanyAction(idle, formOf(namedFields));

    expect(
      mocks.addAutonomousSourcingExclusion,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey,
      note: null,
      roleId,
      subject: {
        displayName: "Quill Partners",
        domain: "quill.example.test",
        source: "typed",
      },
    });
  });

  it("sends no website when none was typed", async () => {
    await excludeNamedCompanyAction(
      idle,
      formOf({ ...namedFields, website: "  " }),
    );
    expect(mocks.addAutonomousSourcingExclusion).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: {
          displayName: "Quill Partners",
          domain: null,
          source: "typed",
        },
      }),
    );
  });

  it("refuses a website that is not a host before any database access", async () => {
    for (const website of [
      "not a host",
      "localhost",
      "ftp://quill.example.test",
    ]) {
      await expect(
        excludeNamedCompanyAction(idle, formOf({ ...namedFields, website })),
      ).resolves.toEqual({ code: "website_invalid", status: "error" });
    }
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a name with fewer than two letters or digits, when no website can match", async () => {
    for (const displayName of ["", "   ", "!!", "a", "---"]) {
      await expect(
        excludeNamedCompanyAction(
          idle,
          formOf({ ...namedFields, displayName, website: "" }),
        ),
      ).resolves.toEqual({ code: "name_invalid", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("accepts a name with no letters when a website goes with it", async () => {
    await expect(
      excludeNamedCompanyAction(
        idle,
        formOf({ ...namedFields, displayName: "!!" }),
      ),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("refuses a blank name even with a website", async () => {
    await expect(
      excludeNamedCompanyAction(
        idle,
        formOf({ ...namedFields, displayName: "   " }),
      ),
    ).resolves.toEqual({ code: "name_invalid", status: "error" });
  });

  it("refuses a name over 300 characters and a reason over 500", async () => {
    for (const change of [
      { displayName: "z".repeat(301) },
      { note: "n".repeat(501) },
    ]) {
      await expect(
        excludeNamedCompanyAction(idle, formOf({ ...namedFields, ...change })),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("words the doors' own refusal of a name", async () => {
    mocks.addAutonomousSourcingExclusion.mockResolvedValueOnce(
      empty("name_invalid"),
    );
    await expect(
      excludeNamedCompanyAction(idle, formOf(namedFields)),
    ).resolves.toEqual({ code: "name_invalid", status: "error" });
  });
});

describe("liftExclusionAction", () => {
  beforeEach(prepare);

  it("sends the exclusion and the lock version the page showed", async () => {
    await liftExclusionAction(idle, formOf(liftFields));

    expect(
      mocks.liftAutonomousSourcingExclusion,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      exclusionId: liftFields.exclusionId,
      expectedLockVersion: BigInt("9007199254740993"),
      idempotencyKey,
      roleId,
    });
  });

  it.each([
    { expectedLockVersion: "01" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "1.5" },
    { expectedLockVersion: "1000000000000000000" },
    { expectedLockVersion: "" },
    { exclusionId: "invalid" },
  ])("rejects invalid form values %#", async (overrides) => {
    await expect(
      liftExclusionAction(idle, formOf({ ...liftFields, ...overrides })),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("words the client company's own exclusion as locked", async () => {
    mocks.liftAutonomousSourcingExclusion.mockResolvedValueOnce(
      lifted("exclusion_locked"),
    );
    await expect(
      liftExclusionAction(idle, formOf(liftFields)),
    ).resolves.toEqual({
      code: "locked",
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("words a stale lock version as a conflict and refreshes", async () => {
    mocks.liftAutonomousSourcingExclusion.mockResolvedValueOnce(
      lifted("state_conflict"),
    );
    await expect(
      liftExclusionAction(idle, formOf(liftFields)),
    ).resolves.toEqual({
      code: "conflict",
      status: "error",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
  });
});
