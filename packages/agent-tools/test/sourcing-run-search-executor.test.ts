import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  approveAndRunSourcingProposal,
  sourcingProposalRunSettings,
  type ApproveAndRunPrecheckRefusalCode,
  type ApproveAndRunSourcingProposalOutcome,
  type FindRequestedSourcingRunResult,
} from "@provena/application";

import { sourcingRunSearchExecutor } from "../src/confirmation/sourcing-run-search-executor.ts";
import type {
  ProposalExecutorContext,
  ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids } from "./support.ts";

vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  approveAndRunSourcingProposal: vi.fn(),
}));

const command = vi.mocked(approveAndRunSourcingProposal);
const proposalId = "00000000-0000-4000-8000-0000000000c1";
const strategyId = "00000000-0000-4000-8000-0000000000c2";
const versionId = "00000000-0000-4000-8000-0000000000c3";
const confirmedAt = new Date("2026-11-13T23:59:59.000Z");

const payload = {
  batchSize: sourcingProposalRunSettings.batchSize,
  costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
  expectedLockVersion: "7",
  requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
  roleId: ids.roleA,
  source: "exa_search",
  strategyId,
  versionId,
};

const notFound: FindRequestedSourcingRunResult = { outcome: "not_found" };
const lookup = vi.fn<ProposalExecutorPorts["findRequestedSourcingRun"]>();
const ports = Object.freeze({
  findRequestedSourcingRun: lookup,
}) as unknown as ProposalExecutorPorts;
const context: ProposalExecutorContext = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  clock: { now: () => confirmedAt },
  correlationId: "00000000-0000-4000-8000-0000000000c4",
  idempotencyKey: proposalId,
  ports,
};

const landed = {
  activation: "not_needed",
  approval: "already_approved",
} as const;
const requested = (wasReplayed: boolean, outboxEventId: string | null) =>
  ({
    landed,
    outcome: "run_requested",
    run: {
      companyId: ids.companyA,
      jobId: "00000000-0000-4000-8000-0000000000d1",
      outboxEventId,
      roleId: ids.roleA,
      runId: "00000000-0000-4000-8000-0000000000d2",
      runNumber: 3,
      wasReplayed,
    },
  }) satisfies ApproveAndRunSourcingProposalOutcome;

beforeEach(() => {
  command.mockReset();
  lookup.mockReset();
  lookup.mockResolvedValue(notFound);
});

const firstAttemptsRun = {
  companyId: ids.companyA,
  jobId: "00000000-0000-4000-8000-0000000000d1",
  outboxEventId: null,
  roleId: ids.roleA,
  runId: "00000000-0000-4000-8000-0000000000d2",
  runNumber: 3,
  wasReplayed: true,
} as const;
const replayedExecution = {
  outboxEventId: null,
  outcomeCode: "run_requested",
  result: {
    jobId: firstAttemptsRun.jobId,
    runId: firstAttemptsRun.runId,
    runNumber: 3,
    wasReplayed: true,
  },
  status: "executed",
};

describe("the sourcing_run_search executor", () => {
  it("declares the tool's name, version and gate", () => {
    expect(sourcingRunSearchExecutor).toMatchObject({
      gates: ["exa_search"],
      name: "sourcing_run_search",
      version: 1,
    });
  });

  it("looks for the run the proposal id already requested before anything else", async () => {
    command.mockResolvedValue(requested(false, "outbox-1"));

    await sourcingRunSearchExecutor.execute(context, payload);

    expect(lookup).toHaveBeenCalledWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      idempotencyKey: proposalId,
      roleId: ids.roleA,
      strategyId,
    });
    expect(lookup.mock.invocationCallOrder[0]).toBeLessThan(
      command.mock.invocationCallOrder[0] ?? 0,
    );
  });

  describe("a takeover after a first attempt that already requested the run", () => {
    beforeEach(() => {
      lookup.mockResolvedValue({ outcome: "found", run: firstAttemptsRun });
    });

    it("reports that run as executed, replayed and with no wake, without running the command", async () => {
      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        replayedExecution,
      );
      expect(command).not.toHaveBeenCalled();
    });

    it("reports it even when the run settings changed since the card", async () => {
      expect(
        await sourcingRunSearchExecutor.execute(context, {
          ...payload,
          costCapMicroUsd: payload.costCapMicroUsd + 1,
        }),
      ).toEqual(replayedExecution);
      expect(command).not.toHaveBeenCalled();
    });

    it.each([
      "not_current_version",
      "role_changed",
      "role_brain_not_approved",
      "role_locked",
      "company_inactive",
    ] as const)(
      "never settles it refused with %s, which the command would now answer",
      async (code) => {
        command.mockResolvedValue({ code, outcome: "precheck_refused" });

        expect(
          await sourcingRunSearchExecutor.execute(context, payload),
        ).toEqual(replayedExecution);
        expect(command).not.toHaveBeenCalled();
      },
    );

    it.each([
      "sourcing_run_thread_archived",
      "sourcing_run_conflict",
      "sourcing_strategy_not_approved",
    ] as const)(
      "never settles it refused with the run door's %s",
      async (code) => {
        command.mockResolvedValue({
          error: { code, kind: "conflict" },
          landed,
          outcome: "run_refused",
        });

        expect(
          await sourcingRunSearchExecutor.execute(context, payload),
        ).toEqual(replayedExecution);
        expect(command).not.toHaveBeenCalled();
      },
    );
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "carries on to the command when the lookup answers %s",
    async (outcome) => {
      lookup.mockResolvedValue({ outcome });
      command.mockResolvedValue(requested(false, "outbox-1"));

      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        expect.objectContaining({ status: "executed" }),
      );
      expect(command).toHaveBeenCalledTimes(1);
    },
  );

  it("starts nothing and settles nothing when the lookup cannot answer", async () => {
    lookup.mockRejectedValue(new Error("database unavailable"));

    await expect(
      sourcingRunSearchExecutor.execute(context, payload),
    ).rejects.toThrow("database unavailable");
    expect(command).not.toHaveBeenCalled();
  });

  it("starts the approved search under the proposal id, on the first confirmation's clock", async () => {
    command.mockResolvedValue(requested(false, "outbox-1"));

    const execution = await sourcingRunSearchExecutor.execute(context, payload);

    expect(execution).toEqual({
      outboxEventId: "outbox-1",
      outcomeCode: "run_requested",
      result: {
        jobId: "00000000-0000-4000-8000-0000000000d1",
        runId: "00000000-0000-4000-8000-0000000000d2",
        runNumber: 3,
        wasReplayed: false,
      },
      status: "executed",
    });
    expect(command).toHaveBeenCalledTimes(1);
    const [calledPorts, calledCommand, clock] = command.mock.calls[0] ?? [];
    expect(calledPorts).toBe(ports);
    expect(calledCommand).toEqual({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: context.correlationId,
      expectedLockVersion: BigInt(7),
      expectedRoleLockVersion: null,
      idempotencyKey: proposalId,
      requireApprovedVersion: true,
      reviewedTimeZone: null,
      roleId: ids.roleA,
      strategyId,
      versionId,
    });
    expect(clock?.now()).toEqual(confirmedAt);
  });

  it("reports a run the command had already requested as executed, with no wake", async () => {
    command.mockResolvedValue(requested(true, null));

    expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual({
      outboxEventId: null,
      outcomeCode: "run_requested",
      result: expect.objectContaining({ wasReplayed: true }),
      status: "executed",
    });
  });

  it("is stale, without calling the command, when the run settings changed since the card", async () => {
    for (const changed of [
      { costCapMicroUsd: payload.costCapMicroUsd + 1 },
      { requestedMatchCount: 100 },
      { batchSize: 200 },
    ]) {
      expect(
        await sourcingRunSearchExecutor.execute(context, {
          ...payload,
          ...changed,
        }),
      ).toEqual({
        outcomeCode: "run_settings_changed",
        result: null,
        status: "stale",
      });
    }
    expect(command).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra key", { ...payload, note: "x" }],
    ["a missing key", { ...payload, roleId: undefined }],
    ["a malformed id", { ...payload, strategyId: "not-an-id" }],
    [
      "a lock version that is not a number",
      { ...payload, expectedLockVersion: "1.5" },
    ],
    [
      "a lock version with a leading zero",
      { ...payload, expectedLockVersion: "07" },
    ],
    ["another provider", { ...payload, source: "crust_search" }],
    ["no payload", null],
    ["a list", []],
  ])(
    "fails with payload_invalid for %s, without calling the command",
    async (_name, bad) => {
      expect(await sourcingRunSearchExecutor.execute(context, bad)).toEqual({
        outcomeCode: "payload_invalid",
        result: null,
        status: "failed",
      });
      expect(command).not.toHaveBeenCalled();
    },
  );

  const stalePrecheck: ApproveAndRunPrecheckRefusalCode[] = [
    "not_current_version",
    "role_changed",
  ];
  const failedPrecheck: ApproveAndRunPrecheckRefusalCode[] = [
    "company_inactive",
    "other_thread_run_active",
    "plan_missing",
    "role_brain_not_approved",
    "role_locked",
    "run_active",
    "time_zone_missing",
    "turn_in_flight",
  ];

  it.each(stalePrecheck)(
    "is stale when the command refuses with %s",
    async (code) => {
      command.mockResolvedValue({ code, outcome: "precheck_refused" });
      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        {
          outcomeCode: code,
          result: null,
          status: "stale",
        },
      );
    },
  );

  it.each(failedPrecheck)(
    "fails when the command refuses with %s",
    async (code) => {
      command.mockResolvedValue({ code, outcome: "precheck_refused" });
      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        {
          outcomeCode: code,
          result: null,
          status: "failed",
        },
      );
    },
  );

  it.each([
    ["sourcing_run_conflict", "stale", "sourcing_run_conflict"],
    [
      "sourcing_strategy_not_approved",
      "stale",
      "sourcing_strategy_not_approved",
    ],
    ["sourcing_run_not_approved", "stale", "sourcing_run_not_approved"],
    ["sourcing_run_forbidden", "failed", "actor_forbidden"],
    ["run_active", "failed", "run_active"],
    ["role_locked", "failed", "role_locked"],
    ["sourcing_run_plan_missing", "failed", "plan_missing"],
    ["sourcing_run_thread_archived", "failed", "thread_archived"],
  ] as const)(
    "maps the run door's %s to %s",
    async (code, status, outcomeCode) => {
      command.mockResolvedValue({
        error: { code, kind: "conflict" },
        landed,
        outcome: "run_refused",
      });
      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        {
          outcomeCode,
          result: null,
          status,
        },
      );
    },
  );

  it.each(["actor_forbidden", "role_not_found", "thread_not_found"] as const)(
    "fails when the read is refused with %s",
    async (code) => {
      command.mockResolvedValue({ code, outcome: "read_refused" });
      expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual(
        {
          outcomeCode: code,
          result: null,
          status: "failed",
        },
      );
    },
  );

  it("ends a proposal on an approval or activation refusal the command should never reach", async () => {
    command.mockResolvedValue({
      error: { code: "sourcing_workspace_conflict", kind: "conflict" },
      outcome: "approval_refused",
    });
    expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual({
      outcomeCode: "approval_conflict",
      result: null,
      status: "stale",
    });
    command.mockResolvedValue({
      error: { code: "sourcing_workspace_forbidden", kind: "forbidden" },
      outcome: "approval_refused",
    });
    expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual({
      outcomeCode: "approval_refused",
      result: null,
      status: "failed",
    });
    command.mockResolvedValue({
      landed,
      outcome: "activation_refused",
      reason: "role_inactive",
    });
    expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual({
      outcomeCode: "activation_refused",
      result: null,
      status: "failed",
    });
  });

  it("settles nothing when the command cannot say whether the run was requested", async () => {
    command.mockResolvedValue({ landed, outcome: "unavailable", step: "run" });
    expect(await sourcingRunSearchExecutor.execute(context, payload)).toEqual({
      status: "unavailable",
    });
  });

  it("lets a thrown error reach the caller, which settles nothing", async () => {
    command.mockRejectedValue(new Error("down"));
    await expect(
      sourcingRunSearchExecutor.execute(context, payload),
    ).rejects.toThrow("down");
  });
});
