// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  edit: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  retry: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleWake: vi.fn(),
  start: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  editCompanyBrain: mocks.edit,
  retryCompanyBrainGeneration: mocks.retry,
  requestCompanyBrainRefresh: mocks.refresh,
  startCompanyBrainGeneration: mocks.start,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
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

import { idleCompanyBrainRecoveryActionState } from "./company-brain-action-state";
import { idleCompanyBrainEditActionState } from "./company-brain-edit-action-state";
import {
  editCompanyBrainAction,
  retryCompanyBrainGenerationAction,
  requestCompanyBrainRefreshAction,
  startCompanyBrainGenerationAction,
} from "./company-brain-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const companyId = "33333333-3333-4333-8333-333333333333";
const companyBrainId = "44444444-4444-4444-8444-444444444444";
const failedJobId = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";
const outboxEventId = "77777777-7777-4777-8777-777777777777";
const idempotencyKey = "88888888-8888-4888-8888-888888888888";
const database = Object.freeze({ close: mocks.close });

const editSnapshot = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
].map((section, index) => ({
  coverage: index === 0 ? "supported" : "unknown",
  editReason: index === 0 ? "Corrected fact" : null,
  items: index === 0 ? [{ itemId: null, text: "A corrected fact" }] : [],
  section,
}));

function startForm(): FormData {
  const form = new FormData();
  form.set("companyId", companyId);
  form.set("companySlug", "stored-company");
  form.set("idempotencyKey", idempotencyKey);
  return form;
}

function retryForm(): FormData {
  const form = startForm();
  form.set("expectedLockVersion", "3");
  form.set("expectedTerminalJobId", failedJobId);
  return form;
}

function editForm(): FormData {
  const form = startForm();
  form.set("expectedCurrentVersionId", "99999999-9999-4999-8999-999999999999");
  form.set("expectedLockVersion", "3");
  form.set("snapshot", JSON.stringify(editSnapshot));
  return form;
}

function refreshForm(terminalJobId = ""): FormData {
  const form = startForm();
  form.set("expectedCurrentVersionId", "99999999-9999-4999-8999-999999999999");
  form.set("expectedLockVersion", "3");
  form.set("expectedTerminalRefreshJobId", terminalJobId);
  return form;
}

describe("Company Brain recovery Server Actions", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.edit.mockReset().mockResolvedValue({
      ok: true,
      version: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        versionNumber: 2,
        wasReplayed: false,
      },
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.retry.mockReset();
    mocks.refresh.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.scheduleWake.mockReset();
    mocks.start.mockReset();
    const success = {
      ok: true,
      recovery: {
        companyBrainId,
        jobId,
        outboxEventId,
        replayed: false,
      },
    };
    mocks.start.mockResolvedValue(success);
    mocks.retry.mockResolvedValue(success);
    mocks.refresh.mockResolvedValue({
      ok: true,
      refresh: success.recovery,
    });
  });

  it("queues an initial run before the best-effort wake", async () => {
    await expect(
      startCompanyBrainGenerationAction(
        idleCompanyBrainRecoveryActionState,
        startForm(),
      ),
    ).resolves.toEqual({ jobId, status: "success" });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId,
      correlationId: expect.any(String),
      idempotencyKey,
    });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/companies/stored-company",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("passes the exact terminal job and Brain lock to manual retry", async () => {
    await expect(
      retryCompanyBrainGenerationAction(
        idleCompanyBrainRecoveryActionState,
        retryForm(),
      ),
    ).resolves.toEqual({ jobId, status: "success" });

    expect(mocks.retry).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId,
      correlationId: expect.any(String),
      expectedLockVersion: 3,
      expectedTerminalJobId: failedJobId,
      idempotencyKey,
    });
  });

  it("queues a refresh against the exact current version and optional terminal job", async () => {
    await expect(
      requestCompanyBrainRefreshAction(
        idleCompanyBrainRecoveryActionState,
        refreshForm(failedJobId),
      ),
    ).resolves.toEqual({ jobId, status: "success" });

    expect(mocks.refresh).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId,
      correlationId: expect.any(String),
      expectedCurrentVersionId: "99999999-9999-4999-8999-999999999999",
      expectedLockVersion: 3,
      expectedTerminalRefreshJobId: failedJobId,
      idempotencyKey,
    });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId,
    });
  });

  it.each([
    ["start", startCompanyBrainGenerationAction, startForm],
    ["retry", retryCompanyBrainGenerationAction, retryForm],
    ["refresh", requestCompanyBrainRefreshAction, refreshForm],
  ] as const)(
    "rejects unknown fields for %s before opening a database",
    async (_name, action, createForm) => {
      const form = createForm();
      form.set("triggerKind", "manual_refresh");
      await expect(
        action(idleCompanyBrainRecoveryActionState, form),
      ).resolves.toEqual({ code: "conflict", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("keeps unavailable persistence local and never schedules a wake", async () => {
    mocks.start.mockRejectedValue(new Error("private database detail"));
    await expect(
      startCompanyBrainGenerationAction(
        idleCompanyBrainRecoveryActionState,
        startForm(),
      ),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not swallow a forbidden redirect", async () => {
    mocks.retry.mockResolvedValue({
      error: { code: "company_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(
      retryCompanyBrainGenerationAction(
        idleCompanyBrainRecoveryActionState,
        retryForm(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("maps stale recovery state to a reload conflict", async () => {
    mocks.retry.mockResolvedValue({
      error: { code: "company_brain_not_retryable", kind: "conflict" },
      ok: false,
    });
    await expect(
      retryCompanyBrainGenerationAction(
        idleCompanyBrainRecoveryActionState,
        retryForm(),
      ),
    ).resolves.toEqual({ code: "conflict", status: "error" });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("saves an exact source-free edit after rechecking the active Member", async () => {
    await expect(
      editCompanyBrainAction(idleCompanyBrainEditActionState, editForm()),
    ).resolves.toEqual({
      status: "success",
      versionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      versionNumber: 2,
    });
    expect(mocks.edit).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        companyId,
        expectedLockVersion: 3,
        snapshot: editSnapshot,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/companies/stored-company",
    );
  });

  it("rejects client source attachment before persistence", async () => {
    const form = editForm();
    const unsafe = structuredClone(editSnapshot) as Array<
      Record<string, unknown>
    >;
    (unsafe[0]?.items as Array<Record<string, unknown>>)[0]!.sourceIds = [
      outboxEventId,
    ];
    form.set("snapshot", JSON.stringify(unsafe));
    await expect(
      editCompanyBrainAction(idleCompanyBrainEditActionState, form),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
