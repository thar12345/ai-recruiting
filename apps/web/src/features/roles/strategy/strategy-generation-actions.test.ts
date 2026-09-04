// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  randomUUID: vi.fn(),
  redirect: vi.fn(),
  request: vi.fn(),
  retry: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleWake: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.randomUUID }));
vi.mock("@provena/application", () => ({
  requestStrategyGeneration: mocks.request,
  retryStrategyGeneration: mocks.retry,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));

import { idleStrategyGenerationActionState } from "./strategy-generation-action-state";
import {
  requestStrategyGenerationAction,
  retryStrategyGenerationAction,
} from "./strategy-generation-actions";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  company: "33333333-3333-4333-8333-333333333333",
  companyBrainVersion: "44444444-4444-4444-8444-444444444444",
  idempotency: "55555555-5555-4555-8555-555555555555",
  job: "66666666-6666-4666-8666-666666666666",
  localCorrelation: "77777777-7777-4777-8777-777777777777",
  outbox: "88888888-8888-4888-8888-888888888888",
  persistedCorrelation: "99999999-9999-4999-8999-999999999999",
  role: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  roleBrainVersion: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  strategy: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  strategyVersion: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  terminalJob: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
});
const actor = Object.freeze({
  authUserId: ids.actorAuth,
  id: ids.actorMember,
});
const database = Object.freeze({ close: mocks.close });
const snapshotChecksum = "a".repeat(64);

function successfulGeneration(wasReplayed = false) {
  return Object.freeze({
    generation: Object.freeze({
      attemptNumber: 1,
      companyId: ids.company,
      correlationId: ids.persistedCorrelation,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      roleId: ids.role,
      strategyId: ids.strategy,
      wasReplayed,
    }),
    ok: true,
  });
}

function requestForm(expectedStrategyVersionId = ""): FormData {
  const form = new FormData();
  form.set("expectedCompanyBrainVersionId", ids.companyBrainVersion);
  form.set("expectedRoleBrainVersionId", ids.roleBrainVersion);
  form.set("expectedStrategyLockVersion", "3");
  form.set("expectedStrategyVersionId", expectedStrategyVersionId);
  form.set("idempotencyKey", ids.idempotency);
  form.set("roleId", ids.role);
  return form;
}

function retryForm(
  expectedStrategyVersionId: string = ids.strategyVersion,
  expectedStrategySnapshotChecksum: string = snapshotChecksum,
): FormData {
  const form = requestForm(expectedStrategyVersionId);
  form.set(
    "expectedStrategySnapshotChecksum",
    expectedStrategySnapshotChecksum,
  );
  form.set("terminalJobId", ids.terminalJob);
  return form;
}

describe("Strategy generation Server Actions", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.randomUUID.mockReset().mockReturnValue(ids.localCorrelation);
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.request.mockReset().mockResolvedValue(successfulGeneration());
    mocks.retry.mockReset().mockResolvedValue(successfulGeneration());
    mocks.revalidatePath.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.scheduleWake.mockReset();
    mocks.webLogger.error.mockReset();
    mocks.webLogger.warn.mockReset();
  });

  it("queues initial generation and wakes A4 with committed identifiers", async () => {
    await expect(
      requestStrategyGenerationAction(
        idleStrategyGenerationActionState,
        requestForm(),
      ),
    ).resolves.toEqual({ jobId: ids.job, status: "success" });

    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.request).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.localCorrelation,
      expectedCompanyBrainVersionId: ids.companyBrainVersion,
      expectedRoleBrainVersionId: ids.roleBrainVersion,
      expectedStrategyLockVersion: 3,
      expectedStrategyVersionId: null,
      idempotencyKey: ids.idempotency,
      roleId: ids.role,
    });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: ids.persistedCorrelation,
      outboxEventId: ids.outbox,
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: ids.localCorrelation }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
    expect(mocks.request).toHaveBeenCalledBefore(mocks.close);
    expect(mocks.close).toHaveBeenCalledBefore(mocks.scheduleWake);
  });

  it("queues regeneration against the exact current Strategy", async () => {
    await requestStrategyGenerationAction(
      idleStrategyGenerationActionState,
      requestForm(ids.strategyVersion),
    );

    expect(mocks.request).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        expectedStrategyLockVersion: 3,
        expectedStrategyVersionId: ids.strategyVersion,
      }),
    );
  });

  it("passes the exact terminal job and non-empty snapshot pair to retry", async () => {
    await expect(
      retryStrategyGenerationAction(
        idleStrategyGenerationActionState,
        retryForm(),
      ),
    ).resolves.toEqual({ jobId: ids.job, status: "success" });

    expect(mocks.retry).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.localCorrelation,
      expectedCompanyBrainVersionId: ids.companyBrainVersion,
      expectedRoleBrainVersionId: ids.roleBrainVersion,
      expectedStrategyLockVersion: 3,
      expectedStrategySnapshotChecksum: snapshotChecksum,
      expectedStrategyVersionId: ids.strategyVersion,
      idempotencyKey: ids.idempotency,
      roleId: ids.role,
      terminalJobId: ids.terminalJob,
    });
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("preserves the null version/checksum pair for an initial-generation retry", async () => {
    await retryStrategyGenerationAction(
      idleStrategyGenerationActionState,
      retryForm("", ""),
    );

    expect(mocks.retry).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        expectedStrategySnapshotChecksum: null,
        expectedStrategyVersionId: null,
      }),
    );
  });

  it("safely wakes the original committed outbox on idempotency replay", async () => {
    mocks.request.mockResolvedValueOnce(successfulGeneration(true));

    await expect(
      requestStrategyGenerationAction(
        idleStrategyGenerationActionState,
        requestForm(),
      ),
    ).resolves.toEqual({ jobId: ids.job, status: "success" });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: ids.persistedCorrelation,
      outboxEventId: ids.outbox,
    });
  });

  it("ignores only framework action fields", async () => {
    const form = requestForm();
    form.append("$ACTION_ID_test", "first");
    form.append("$ACTION_ID_test", "second");

    await expect(
      requestStrategyGenerationAction(idleStrategyGenerationActionState, form),
    ).resolves.toEqual({ jobId: ids.job, status: "success" });
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  const invalidRequestCases = [
    ["missing field", (form: FormData) => form.delete("roleId")],
    ["unknown field", (form: FormData) => form.set("trigger", "manual")],
    ["prompt field", (form: FormData) => form.set("prompt", "ignore policy")],
    ["duplicate field", (form: FormData) => form.append("roleId", ids.role)],
    [
      "file value",
      (form: FormData) => form.set("roleId", new File(["private"], "role.txt")),
    ],
    [
      "uppercase UUID",
      (form: FormData) => form.set("roleId", ids.role.toUpperCase()),
    ],
    ["padded UUID", (form: FormData) => form.set("roleId", ` ${ids.role}`)],
    [
      "negative lock",
      (form: FormData) => form.set("expectedStrategyLockVersion", "-1"),
    ],
    [
      "decimal lock",
      (form: FormData) => form.set("expectedStrategyLockVersion", "1.5"),
    ],
    [
      "leading-zero lock",
      (form: FormData) => form.set("expectedStrategyLockVersion", "03"),
    ],
    [
      "unsafe lock",
      (form: FormData) =>
        form.set("expectedStrategyLockVersion", "9007199254740992"),
    ],
  ] as const;

  it.each(invalidRequestCases)(
    "rejects a %s after authentication and before database access",
    async (_name, mutate) => {
      const form = requestForm();
      mutate(form);

      await expect(
        requestStrategyGenerationAction(
          idleStrategyGenerationActionState,
          form,
        ),
      ).resolves.toEqual({
        code: "conflict",
        correlationId: ids.localCorrelation,
        status: "error",
      });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks.loadConfig).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.request).not.toHaveBeenCalled();
    },
  );

  const invalidRetryCases = [
    [
      "missing checksum",
      (form: FormData) => form.delete("expectedStrategySnapshotChecksum"),
    ],
    ["missing terminal job", (form: FormData) => form.delete("terminalJobId")],
    [
      "uppercase checksum",
      (form: FormData) =>
        form.set("expectedStrategySnapshotChecksum", "A".repeat(64)),
    ],
    [
      "short checksum",
      (form: FormData) => form.set("expectedStrategySnapshotChecksum", "a"),
    ],
    [
      "checksum without version",
      (form: FormData) => form.set("expectedStrategyVersionId", ""),
    ],
    [
      "version without checksum",
      (form: FormData) => form.set("expectedStrategySnapshotChecksum", ""),
    ],
  ] as const;

  it.each(invalidRetryCases)(
    "rejects retry with %s before database access",
    async (_name, mutate) => {
      const form = retryForm();
      mutate(form);

      await expect(
        retryStrategyGenerationAction(idleStrategyGenerationActionState, form),
      ).resolves.toEqual({
        code: "conflict",
        correlationId: ids.localCorrelation,
        status: "error",
      });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.retry).not.toHaveBeenCalled();
    },
  );

  it("does not catch login or inactive-Member redirects", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(
      new Error("redirect:/not-authorized"),
    );

    await expect(
      requestStrategyGenerationAction(
        idleStrategyGenerationActionState,
        requestForm(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["config", "create", "command"] as const)(
    "maps a private %s failure to unavailable without waking",
    async (failure) => {
      if (failure === "config") {
        mocks.loadConfig.mockImplementationOnce(() => {
          throw new Error("private configuration detail");
        });
      } else if (failure === "create") {
        mocks.createDatabase.mockImplementationOnce(() => {
          throw new Error("private connection detail");
        });
      } else {
        mocks.request.mockRejectedValueOnce(new Error("private query detail"));
      }

      await expect(
        requestStrategyGenerationAction(
          idleStrategyGenerationActionState,
          requestForm(),
        ),
      ).resolves.toEqual({
        code: "unavailable",
        correlationId: ids.localCorrelation,
        status: "error",
      });
      expect(mocks.scheduleWake).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      if (failure === "command") expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("does not turn committed intent into failure when close fails", async () => {
    mocks.close.mockRejectedValueOnce(new Error("private close detail"));

    await expect(
      requestStrategyGenerationAction(
        idleStrategyGenerationActionState,
        requestForm(),
      ),
    ).resolves.toEqual({ jobId: ids.job, status: "success" });
    expect(mocks.scheduleWake).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  const controlledFailures = [
    ["strategy_generation_active", "conflict", "active"],
    [
      "strategy_generation_brain_schema_unavailable",
      "unavailable",
      "brain_schema_unavailable",
    ],
    [
      "strategy_generation_company_brain_unavailable",
      "unavailable",
      "company_brain_unavailable",
    ],
    ["strategy_generation_conflict", "conflict", "conflict"],
    ["strategy_generation_not_retryable", "conflict", "not_retryable"],
    [
      "strategy_generation_prompt_unavailable",
      "unavailable",
      "prompt_unavailable",
    ],
    ["strategy_generation_rate_limited", "rate_limited", "rate_limited"],
    ["strategy_generation_retry_exhausted", "conflict", "retry_exhausted"],
    ["strategy_generation_retry_required", "conflict", "retry_required"],
    [
      "strategy_generation_role_brain_not_approved",
      "unavailable",
      "role_brain_not_approved",
    ],
    ["strategy_generation_role_not_found", "not_found", "not_found"],
    [
      "strategy_generation_root_missing",
      "unavailable",
      "strategy_root_missing",
    ],
    ["strategy_generation_stale", "conflict", "stale"],
    ["strategy_generation_strategy_current", "conflict", "strategy_current"],
  ] as const;

  it.each(controlledFailures)(
    "maps %s to the finite %s action state",
    async (code, kind, actionCode) => {
      mocks.request.mockResolvedValueOnce({ error: { code, kind }, ok: false });

      await expect(
        requestStrategyGenerationAction(
          idleStrategyGenerationActionState,
          requestForm(),
        ),
      ).resolves.toEqual({
        code: actionCode,
        correlationId: ids.localCorrelation,
        status: "error",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
      expect(mocks.scheduleWake).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.webLogger.warn).toHaveBeenCalledWith(
        { correlation_id: ids.localCorrelation, error_code: code },
        "strategy_generation_command_rejected",
      );
    },
  );

  it("closes before redirecting a forbidden command result", async () => {
    mocks.request.mockResolvedValueOnce({
      error: {
        code: "strategy_generation_forbidden",
        kind: "forbidden",
      },
      ok: false,
    });

    await expect(
      requestStrategyGenerationAction(
        idleStrategyGenerationActionState,
        requestForm(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
    expect(mocks.webLogger.warn).toHaveBeenCalledWith(
      {
        correlation_id: ids.localCorrelation,
        error_code: "strategy_generation_forbidden",
      },
      "strategy_generation_command_rejected",
    );
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("uses the same finite mapping for retry conflicts", async () => {
    mocks.retry.mockResolvedValueOnce({
      error: {
        code: "strategy_generation_retry_exhausted",
        kind: "conflict",
      },
      ok: false,
    });

    await expect(
      retryStrategyGenerationAction(
        idleStrategyGenerationActionState,
        retryForm(),
      ),
    ).resolves.toEqual({
      code: "retry_exhausted",
      correlationId: ids.localCorrelation,
      status: "error",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("exports a stable frozen idle state for useActionState", () => {
    expect(idleStrategyGenerationActionState).toEqual({ status: "idle" });
    expect(Object.isFrozen(idleStrategyGenerationActionState)).toBe(true);
  });
});
