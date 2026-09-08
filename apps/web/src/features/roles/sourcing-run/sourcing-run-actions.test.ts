// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  revalidatePath: vi.fn(),
  request: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  activateRoleForSourcing: mocks.activate,
  requestSourcingRun: mocks.request,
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
  requestSourcingRunAction,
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
});
