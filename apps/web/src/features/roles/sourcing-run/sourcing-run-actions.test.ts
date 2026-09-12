// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  cancelRun: vi.fn(),
  close: vi.fn(),
  closeRun: vi.fn(),
  createDatabase: vi.fn(),
  revalidatePath: vi.fn(),
  request: vi.fn(),
  retryMissing: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  activateRoleForSourcing: mocks.activate,
  cancelSourcingRun: mocks.cancelRun,
  closeSourcingRunWithFailures: mocks.closeRun,
  currentStrategyExecutionContract: {
    filtersSchemaVersion: 3,
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
  },
  requestSourcingRun: mocks.request,
  retrySourcingRunMissing: mocks.retryMissing,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));

import {
  activateRoleForSourcingAction,
  cancelSourcingRunAction,
  closeSourcingRunWithFailuresAction,
  requestSourcingRunAction,
  retrySourcingRunMissingAction,
} from "./sourcing-run-actions";
import { idleSourcingRunActionState } from "./sourcing-run-action-state";

const ids = {
  approval: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  companyBrain: "00000000-0000-4000-8000-000000000003",
  idempotency: "00000000-0000-4000-8000-000000000004",
  job: "00000000-0000-4000-8000-000000000005",
  member: "00000000-0000-4000-8000-000000000006",
  outbox: "00000000-0000-4000-8000-000000000007",
  role: "00000000-0000-4000-8000-000000000008",
  roleBrain: "00000000-0000-4000-8000-000000000009",
  run: "00000000-0000-4000-8000-000000000010",
  strategy: "00000000-0000-4000-8000-000000000011",
  strategyVersion: "00000000-0000-4000-8000-000000000012",
  auth: "00000000-0000-4000-8000-000000000013",
} as const;

function exactStrategy(form: FormData) {
  form.set("strategyApprovalId", ids.approval);
  form.set("strategyCompanyBrainVersionId", ids.companyBrain);
  form.set("strategyCompanyId", ids.company);
  form.set("strategyContentChecksum", "a".repeat(64));
  form.set("strategyGroundingChecksum", "b".repeat(64));
  form.set("strategyRoleBrainVersionId", ids.roleBrain);
  form.set("strategyRootLockVersion", "7");
  form.set("strategyVersionId", ids.strategyVersion);
  form.set("strategyId", ids.strategy);
}

function activationForm() {
  const form = new FormData();
  exactStrategy(form);
  form.set("expectedRoleLockVersion", "3");
  form.set("idempotencyKey", ids.idempotency);
  form.set("reviewedTimeZone", "America/Toronto");
  form.set("roleId", ids.role);
  return form;
}

function runForm() {
  const form = new FormData();
  exactStrategy(form);
  form.set("expectedRoleLockVersion", "4");
  form.set("idempotencyKey", ids.idempotency);
  form.set("requestedBatchSize", "300");
  form.set("roleId", ids.role);
  form.set("strategyFeedbackReviewId", "");
  return form;
}

function lifecycleForm() {
  const form = new FormData();
  form.set("confirmed", "true");
  form.set("expectedCompletionRevision", "2");
  form.set("expectedGeneration", "3");
  form.set("expectedProgressChecksum", "c".repeat(64));
  form.set("idempotencyKey", ids.idempotency);
  form.set("reason", "Recover the interrupted synthetic batch");
  form.set("roleId", ids.role);
  form.set("sourcingRunId", ids.run);
  return form;
}

function retryForm() {
  const form = lifecycleForm();
  form.set("expectedQuoteChecksum", "d".repeat(64));
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("sourcing Run actions", () => {
  it("activates the exact Draft without waking a worker", async () => {
    mocks.activate.mockResolvedValue({
      activation: {
        activatedAt: new Date("2026-09-08T18:00:00Z"),
        replayed: false,
        reviewedTimeZone: "America/Toronto",
        roleId: ids.role,
        roleLockVersion: 4,
      },
      ok: true,
      outcome: "activated",
    });

    const result = await activateRoleForSourcingAction(
      idleSourcingRunActionState,
      activationForm(),
    );

    expect(result).toEqual({
      kind: "activation",
      outcome: "activated",
      roleLockVersion: 4,
      status: "success",
    });
    expect(mocks.activate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        expectedRoleLockVersion: 3,
        reviewedTimeZone: "America/Toronto",
        roleId: ids.role,
      }),
    );
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
  });

  it("wakes only the committed exact Run intent", async () => {
    mocks.request.mockResolvedValue({
      ok: true,
      outcome: "created",
      run: {
        correlationId: ids.job,
        jobRunId: ids.job,
        outboxEventId: ids.outbox,
        replayed: false,
        requestedBatchSize: 300,
        requestHash: "c".repeat(64),
        roleId: ids.role,
        runNumber: 1,
        sourcingRunId: ids.run,
        status: "queued",
      },
    });

    const result = await requestSourcingRunAction(
      idleSourcingRunActionState,
      runForm(),
    );

    expect(result).toEqual({
      kind: "run",
      outcome: "created",
      runId: ids.run,
      runNumber: 1,
      status: "success",
    });
    expect(mocks.request).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        requestedBatchSize: 300,
        strategyFeedbackReviewId: null,
      }),
    );
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId: ids.outbox,
    });
  });

  it("keeps a direct request unavailable without waking unconsumable work", async () => {
    mocks.request.mockResolvedValue({
      error: {
        code: "sourcing_run_execution_unavailable",
        kind: "unavailable",
        readiness: null,
      },
      ok: false,
    });

    await expect(
      requestSourcingRunAction(idleSourcingRunActionState, runForm()),
    ).resolves.toMatchObject({
      code: "unavailable",
      kind: "run",
      status: "error",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects additional browser fields before opening the database", async () => {
    const form = runForm();
    form.set("providerQuery", "private material");

    await expect(
      requestSourcingRunAction(idleSourcingRunActionState, form),
    ).resolves.toMatchObject({ code: "invalid", kind: "run", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("authorizes only the exact server-quoted missing generation", async () => {
    mocks.retryMissing.mockResolvedValue({
      additionalScoringMilliUsd: 352,
      additionalSearchMilliCredits: 0,
      evaluationReplacementCount: 2,
      generation: 4,
      outcome: "authorized",
      searchReplacementAuthorized: false,
      sourcingRunId: ids.run,
    });

    const result = await retrySourcingRunMissingAction(
      idleSourcingRunActionState,
      retryForm(),
    );

    expect(result).toEqual({
      kind: "retry_missing",
      outcome: "retried",
      runId: ids.run,
      status: "success",
    });
    expect(mocks.retryMissing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        expectedCompletionRevision: 2,
        expectedGeneration: 3,
        expectedProgressChecksum: "c".repeat(64),
        expectedQuoteChecksum: "d".repeat(64),
        idempotencyKey: ids.idempotency,
        reason: "Recover the interrupted synthetic batch",
        roleId: ids.role,
        sourcingRunId: ids.run,
      }),
    );
  });

  it.each([
    [
      closeSourcingRunWithFailuresAction,
      mocks.closeRun,
      { completionRevision: 3, outcome: "closed", status: "failed" },
      { kind: "close_with_failures", outcome: "closed" },
    ],
    [
      cancelSourcingRunAction,
      mocks.cancelRun,
      { completionRevision: 3, outcome: "cancelled", status: "cancelled" },
      { kind: "cancel", outcome: "cancelled" },
    ],
  ] as const)(
    "persists a bounded terminal lifecycle action",
    async (action, applicationAction, applicationResult, expected) => {
      applicationAction.mockResolvedValue({
        ...applicationResult,
        sourcingRunId: ids.run,
      });

      await expect(
        action(idleSourcingRunActionState, lifecycleForm()),
      ).resolves.toMatchObject({
        ...expected,
        runId: ids.run,
        status: "success",
      });
      expect(applicationAction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          expectedGeneration: 3,
          reason: "Recover the interrupted synthetic batch",
          sourcingRunId: ids.run,
        }),
      );
    },
  );

  it("rejects browser-supplied prices and work identities", async () => {
    const form = retryForm();
    form.set("additionalScoringMilliUsd", "1");
    form.set("workItemId", ids.job);

    await expect(
      retrySourcingRunMissingAction(idleSourcingRunActionState, form),
    ).resolves.toMatchObject({
      code: "invalid",
      kind: "retry_missing",
      status: "error",
    });
    expect(mocks.retryMissing).not.toHaveBeenCalled();
  });

  it("requires the exact explicit confirmation before authorizing a retry", async () => {
    const form = retryForm();
    form.set("confirmed", "yes");

    await expect(
      retrySourcingRunMissingAction(idleSourcingRunActionState, form),
    ).resolves.toMatchObject({ code: "invalid", kind: "retry_missing" });
    expect(mocks.retryMissing).not.toHaveBeenCalled();
  });

  it("keeps an ambiguous retry unconfirmed so the same key can be replayed", async () => {
    mocks.retryMissing.mockResolvedValue({ outcome: "unavailable" });

    await expect(
      retrySourcingRunMissingAction(idleSourcingRunActionState, retryForm()),
    ).resolves.toMatchObject({ kind: "retry_missing", status: "unconfirmed" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
