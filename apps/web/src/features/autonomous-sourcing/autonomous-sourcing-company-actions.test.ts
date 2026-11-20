// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  removeAutonomousSourcingTarget: vi.fn(),
  requireActiveMember: vi.fn(),
  restoreAutonomousSourcingTarget: vi.fn(),
  revalidatePath: vi.fn(),
  setAutonomousSourcingTargetPin: vi.fn(),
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
  pinAutonomousSourcingCompanyAction,
  removeAutonomousSourcingCompanyAction,
  restoreAutonomousSourcingCompanyAction,
} from "./autonomous-sourcing-company-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  expectedLockVersion: "9007199254740993",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  roleId: "00000000-0000-4000-8000-000000000201",
  targetCompanyId: "00000000-0000-4000-8000-000000000301",
};
const idle = { status: "idle" } as const;
const path = `/beta/autonomous-sourcing/${fields.roleId}/companies`;

type Edit = {
  readonly action: (state: typeof idle, formData: FormData) => Promise<unknown>;
  readonly changed: string;
  readonly command: ReturnType<typeof vi.fn>;
  readonly extra: Readonly<Record<string, string>>;
  readonly name: string;
  readonly sentExtra: Readonly<Record<string, unknown>>;
  readonly success: string;
};
const edits: readonly Edit[] = [
  {
    action: pinAutonomousSourcingCompanyAction,
    changed: "pinned",
    command: mocks.setAutonomousSourcingTargetPin,
    extra: { pinned: "true" },
    name: "pin",
    sentExtra: { pinned: true },
    success: "pinned",
  },
  {
    action: pinAutonomousSourcingCompanyAction,
    changed: "unpinned",
    command: mocks.setAutonomousSourcingTargetPin,
    extra: { pinned: "false" },
    name: "unpin",
    sentExtra: { pinned: false },
    success: "unpinned",
  },
  {
    action: removeAutonomousSourcingCompanyAction,
    changed: "removed",
    command: mocks.removeAutonomousSourcingTarget,
    extra: {},
    name: "remove",
    sentExtra: {},
    success: "removed",
  },
  {
    action: restoreAutonomousSourcingCompanyAction,
    changed: "restored",
    command: mocks.restoreAutonomousSourcingTarget,
    extra: {},
    name: "restore",
    sentExtra: {},
    success: "restored",
  },
];

function form(
  edit: Edit,
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    ...fields,
    ...edit.extra,
    ...overrides,
  })) {
    submitted.set(key, value);
  }
  return submitted;
}

const answer = (outcome: string, change: Record<string, unknown> = {}) => ({
  cancelledSearchCount: 0,
  lockVersion: BigInt(4),
  outcome,
  pinned: false,
  removed: false,
  wasReplayed: false,
  ...change,
});

describe.each(edits)("the $name action", (edit) => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      removeAutonomousSourcingTarget: mocks.removeAutonomousSourcingTarget,
      restoreAutonomousSourcingTarget: mocks.restoreAutonomousSourcingTarget,
      setAutonomousSourcingTargetPin: mocks.setAutonomousSourcingTargetPin,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((target: string) => {
      throw new Error(`REDIRECT:${target}`);
    });
    edit.command.mockResolvedValue(answer(edit.success));
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await edit.action(idle, form(edit));

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(edit.command).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      expectedLockVersion: BigInt("9007199254740993"),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
      ...edit.sentExtra,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports the change as success and refreshes the Companies page", async () => {
    await expect(edit.action(idle, form(edit))).resolves.toEqual({
      cancelledSearchCount: 0,
      edit: edit.changed,
      status: "success",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(path);
  });

  it.each(["unchanged", "replayed"])(
    "reports %s as the change the Member asked for",
    async (outcome) => {
      edit.command.mockResolvedValueOnce(answer(outcome));

      await expect(edit.action(idle, form(edit))).resolves.toEqual({
        cancelledSearchCount: 0,
        edit: edit.changed,
        status: "success",
      });
    },
  );

  it.each([
    { expectedLockVersion: "01" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "1.5" },
    { expectedLockVersion: "1000000000000000000" },
    { expectedLockVersion: "" },
    { roleId: "invalid" },
    { targetCompanyId: "invalid" },
    { idempotencyKey: "invalid" },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(edit.action(idle, form(edit, overrides))).resolves.toEqual({
        code: "invalid",
        status: "error",
      });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "extra", "company"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form(edit);
      if (kind === "duplicate") submitted.append("roleId", fields.roleId);
      if (kind === "missing") submitted.delete("idempotencyKey");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "extra") submitted.set("excluded", "true");
      if (kind === "company") submitted.set("companyId", fields.roleId);

      await expect(edit.action(idle, submitted)).resolves.toEqual({
        code: "invalid",
        status: "error",
      });
      expect(edit.command).not.toHaveBeenCalled();
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = form(edit);
    submitted.set("$ACTION_ID_abc", "");

    await expect(edit.action(idle, submitted)).resolves.toMatchObject({
      status: "success",
    });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(edit.action(idle, form(edit))).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    edit.command.mockResolvedValueOnce({
      cancelledSearchCount: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      pinned: null,
      removed: null,
      wasReplayed: false,
    });

    await expect(edit.action(idle, form(edit))).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["state_conflict", "conflict", true],
    ["idempotency_conflict", "conflict", true],
    ["target_removed", "conflict", true],
    ["not_found", "not_found", false],
    ["invalid_request", "invalid", false],
    ["an_outcome_nobody_mapped", "unavailable", false],
  ])("maps %s to %s", async (outcome, code, refreshesPage) => {
    edit.command.mockResolvedValueOnce(answer(outcome));

    await expect(edit.action(idle, form(edit))).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshesPage ? 1 : 0);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a command exception as unavailable", async () => {
    edit.command.mockRejectedValueOnce(new Error("synthetic lost response"));

    await expect(edit.action(idle, form(edit))).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(edit.action(idle, form(edit))).resolves.toMatchObject({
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

      await expect(edit.action(idle, form(edit))).resolves.toEqual({
        code: "unavailable",
        status: "error",
      });
      expect(edit.command).not.toHaveBeenCalled();
    },
  );
});

describe("what only some edits say", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      removeAutonomousSourcingTarget: mocks.removeAutonomousSourcingTarget,
      restoreAutonomousSourcingTarget: mocks.restoreAutonomousSourcingTarget,
      setAutonomousSourcingTargetPin: mocks.setAutonomousSourcingTargetPin,
    });
    mocks.close.mockResolvedValue(undefined);
  });

  it("reports the planned searches a removal settled", async () => {
    mocks.removeAutonomousSourcingTarget.mockResolvedValueOnce(
      answer("removed", { cancelledSearchCount: 1, removed: true }),
    );

    await expect(
      removeAutonomousSourcingCompanyAction(
        idle,
        form(edits.find((edit) => edit.name === "remove")!),
      ),
    ).resolves.toEqual({
      cancelledSearchCount: 1,
      edit: "removed",
      status: "success",
    });
  });

  it("requires the pin flag to say pin or unpin", async () => {
    const pin = edits[0]!;
    for (const pinned of ["yes", "", "TRUE"]) {
      await expect(
        pinAutonomousSourcingCompanyAction(idle, form(pin, { pinned })),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a pin flag posted to remove or restore", async () => {
    const remove = edits.find((edit) => edit.name === "remove")!;
    const restore = edits.find((edit) => edit.name === "restore")!;
    await expect(
      removeAutonomousSourcingCompanyAction(
        idle,
        form(remove, { pinned: "true" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    await expect(
      restoreAutonomousSourcingCompanyAction(
        idle,
        form(restore, { pinned: "true" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a missing pin flag on the pin action", async () => {
    const submitted = form(edits[0]!);
    submitted.delete("pinned");
    await expect(
      pinAutonomousSourcingCompanyAction(idle, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
