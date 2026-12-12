// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addAutonomousSourcingTargetCompany: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  removeAutonomousSourcingTarget: vi.fn(),
  requestAutonomousSourcingTargetListBuild: vi.fn(),
  requireActiveMember: vi.fn(),
  restoreAutonomousSourcingTarget: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
  setAutonomousSourcingTargetPin: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  addAutonomousSourcingCompanyAction,
  pinAutonomousSourcingCompanyAction,
  refreshAutonomousSourcingTargetListAction,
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

describe("the add company action", () => {
  const addFields = {
    idempotencyKey: "00000000-0000-4000-8000-000000000207",
    name: "Stripe",
    roleId: fields.roleId,
    website: "https://www.stripe.com/payments",
  };
  const target = "00000000-0000-4000-8000-000000000302";
  const outbox = "00000000-0000-4000-8000-000000000402";
  const requested = {
    existingTargetCompanyId: null,
    jobRunId: "00000000-0000-4000-8000-000000000401",
    outboxEventId: outbox,
    outcome: "requested",
    targetCompanyId: target,
    wasReplayed: false,
  };

  function addForm(overrides: Readonly<Record<string, string>> = {}) {
    const submitted = new FormData();
    for (const [key, value] of Object.entries({ ...addFields, ...overrides })) {
      submitted.set(key, value);
    }
    return submitted;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      addAutonomousSourcingTargetCompany:
        mocks.addAutonomousSourcingTargetCompany,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`REDIRECT:${destination}`);
    });
    mocks.addAutonomousSourcingTargetCompany.mockResolvedValue(requested);
  });

  it("sends the name and the bare website with the authenticated Member pair, and wakes the dispatcher", async () => {
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toEqual({
      status: "success",
      targetCompanyId: target,
      wasReplayed: false,
    });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.addAutonomousSourcingTargetCompany,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      domain: "stripe.com",
      idempotencyKey: addFields.idempotencyKey,
      name: "Stripe",
      roleId: addFields.roleId,
    });
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledExactlyOnceWith({
      correlationId: expect.any(String),
      outboxEventId: outbox,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("trims the name and sends no website when none was typed", async () => {
    await addAutonomousSourcingCompanyAction(
      idle,
      addForm({ name: "  Stripe Payments  ", website: "   " }),
    );
    expect(mocks.addAutonomousSourcingTargetCompany).toHaveBeenCalledWith(
      expect.objectContaining({ domain: null, name: "Stripe Payments" }),
    );
  });

  it("reports a replay as success and wakes nothing again", async () => {
    mocks.addAutonomousSourcingTargetCompany.mockResolvedValueOnce({
      ...requested,
      outcome: "replayed",
      wasReplayed: true,
    });
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toEqual({
      status: "success",
      targetCompanyId: target,
      wasReplayed: true,
    });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["a name of one character", { name: "X" }, "name_invalid"],
    ["a name with no letter or digit", { name: " , . " }, "name_invalid"],
    ["a blank name", { name: "   " }, "name_invalid"],
    ["a protected characteristic", { name: "Female founders" }, "name_refused"],
    [
      "a website that is not a host",
      { website: "not a host" },
      "website_invalid",
    ],
    [
      "a job board as the website",
      { website: "https://www.linkedin.com/company/stripe" },
      "website_invalid",
    ],
    ["an address", { website: "127.0.0.1" }, "website_invalid"],
  ])("refuses %s before any database call", async (_name, change, code) => {
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm(change)),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    { roleId: "invalid" },
    { idempotencyKey: "invalid" },
    { name: "a".repeat(301) },
    { name: "a".repeat(1_300) },
    { website: "a".repeat(4_200) },
  ])(
    "rejects invalid form values %# without opening a database",
    async (change) => {
      await expect(
        addAutonomousSourcingCompanyAction(idle, addForm(change)),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "extra", "domain"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = addForm();
      if (kind === "duplicate") submitted.append("name", "Other");
      if (kind === "missing") submitted.delete("website");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "extra") submitted.set("excluded", "true");
      if (kind === "domain") submitted.set("domain", "evil.example");

      await expect(
        addAutonomousSourcingCompanyAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.addAutonomousSourcingTargetCompany).not.toHaveBeenCalled();
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = addForm();
    submitted.set("$ACTION_ID_abc", "");
    await expect(
      addAutonomousSourcingCompanyAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    mocks.addAutonomousSourcingTargetCompany.mockResolvedValueOnce({
      existingTargetCompanyId: null,
      jobRunId: null,
      outboxEventId: null,
      outcome: "actor_forbidden",
      targetCompanyId: null,
      wasReplayed: false,
    });
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["already_listed", "already_listed", true],
    ["target_removed", "target_removed", true],
    ["company_excluded", "company_excluded", true],
    ["monthly_cap_reached", "monthly_cap_reached", false],
    ["role_inactive", "role_inactive", false],
    ["role_not_found", "not_found", false],
    ["idempotency_conflict", "conflict", false],
    ["invalid_request", "invalid", false],
    ["an_outcome_nobody_mapped", "unavailable", false],
  ])("maps %s to %s", async (outcome, code, refreshesPage) => {
    mocks.addAutonomousSourcingTargetCompany.mockResolvedValueOnce({
      existingTargetCompanyId: null,
      jobRunId: null,
      outboxEventId: null,
      outcome,
      targetCompanyId: null,
      wasReplayed: false,
    });
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshesPage ? 1 : 0);
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an accepted request that names no company as unavailable", async () => {
    mocks.addAutonomousSourcingTargetCompany.mockResolvedValueOnce({
      ...requested,
      targetCompanyId: null,
    });
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
  });

  it("reports a command exception as unavailable and wakes nothing", async () => {
    mocks.addAutonomousSourcingTargetCompany.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      addAutonomousSourcingCompanyAction(idle, addForm()),
    ).resolves.toMatchObject({ status: "success" });
  });
});

describe("the refresh action", () => {
  const refreshFields = {
    idempotencyKey: "00000000-0000-4000-8000-000000000207",
    roleId: fields.roleId,
  };
  const outbox = "00000000-0000-4000-8000-000000000402";
  const requested = {
    buildId: "00000000-0000-4000-8000-000000000501",
    outboxEventId: outbox,
    outcome: "requested",
    wasReplayed: false,
  };

  function refreshForm(overrides: Readonly<Record<string, string>> = {}) {
    const submitted = new FormData();
    for (const [key, value] of Object.entries({
      ...refreshFields,
      ...overrides,
    })) {
      submitted.set(key, value);
    }
    return submitted;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      requestAutonomousSourcingTargetListBuild:
        mocks.requestAutonomousSourcingTargetListBuild,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`REDIRECT:${destination}`);
    });
    mocks.requestAutonomousSourcingTargetListBuild.mockResolvedValue(requested);
  });

  it("sends the Role and the key with the authenticated Member pair, wakes the dispatcher and refreshes the page", async () => {
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).resolves.toEqual({ running: false, status: "success" });
    expect(
      mocks.requestAutonomousSourcingTargetListBuild,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      idempotencyKey: refreshFields.idempotencyKey,
      roleId: refreshFields.roleId,
    });
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledExactlyOnceWith({
      correlationId:
        mocks.requestAutonomousSourcingTargetListBuild.mock.calls[0]![0]
          .correlationId,
      outboxEventId: outbox,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a build already running, and wakes nothing for it", async () => {
    mocks.requestAutonomousSourcingTargetListBuild.mockResolvedValue({
      ...requested,
      outcome: "running",
    });
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).resolves.toEqual({ running: true, status: "success" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  it("reports a replay as success and wakes nothing again", async () => {
    mocks.requestAutonomousSourcingTargetListBuild.mockResolvedValue({
      ...requested,
      outcome: "replayed",
      wasReplayed: true,
    });
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).resolves.toEqual({ running: false, status: "success" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["company_brain_missing", "company_brain_missing", true],
    ["idempotency_conflict", "conflict", false],
    ["invalid_request", "invalid", false],
    ["monthly_cap_reached", "monthly_cap_reached", true],
    ["not_enabled", "not_enabled", true],
    ["paused", "paused", true],
    ["role_brain_not_approved", "role_brain_not_approved", true],
    ["role_inactive", "role_inactive", true],
    ["role_not_found", "not_found", true],
    ["seniority_band_missing", "seniority_band_missing", true],
  ] as const)(
    "maps the %s refusal to %s and refreshes only when the page was behind",
    async (outcome, code, refreshes) => {
      mocks.requestAutonomousSourcingTargetListBuild.mockResolvedValue({
        buildId: null,
        outboxEventId: null,
        outcome,
        wasReplayed: false,
      });
      await expect(
        refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
    },
  );

  it("refuses a form with a missing, repeated, extra or malformed field before any database call", async () => {
    const repeated = refreshForm();
    repeated.append("roleId", fields.roleId);
    const extra = refreshForm();
    extra.set("actorMemberId", actor.id);
    const missing = new FormData();
    missing.set("roleId", fields.roleId);
    for (const submitted of [
      repeated,
      extra,
      missing,
      refreshForm({ roleId: "not-a-uuid" }),
      refreshForm({ idempotencyKey: "not-a-uuid" }),
    ]) {
      await expect(
        refreshAutonomousSourcingTargetListAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores framework fields", async () => {
    const submitted = refreshForm();
    submitted.set("$ACTION_ID_synthetic", "1");
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/sign-in"));
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).rejects.toThrow("REDIRECT:/sign-in");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    mocks.requestAutonomousSourcingTargetListBuild.mockResolvedValue({
      buildId: null,
      outboxEventId: null,
      outcome: "actor_forbidden",
      wasReplayed: false,
    });
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a command exception as unavailable and wakes nothing", async () => {
    mocks.requestAutonomousSourcingTargetListBuild.mockRejectedValue(
      new Error("down"),
    );
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      refreshAutonomousSourcingTargetListAction(idle, refreshForm()),
    ).resolves.toMatchObject({ status: "success" });
  });
});
