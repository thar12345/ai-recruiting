import { beforeEach, describe, expect, it, vi } from "vitest";

import { emptySourcingBrief } from "@provena/contracts";
import {
  approveAndRunSourcingProposal,
  sourcingProposalRunSettings,
  type ApproveAndRunPrecheckRefusalCode,
  type ApproveAndRunSourcingProposalOutcome,
  type FindRequestedSourcingRunResult,
} from "@provena/application";

import { sourcingProposeSearchExecutor } from "../src/confirmation/sourcing-propose-search-executor.ts";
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

const briefId = "00000000-0000-4000-8000-0000000000c5";
const conversationId = "00000000-0000-4000-8000-0000000000c6";

const payload = {
  batchSize: sourcingProposalRunSettings.batchSize,
  briefId,
  briefVersionNumber: 3,
  conversationId,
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
const loadBrief = vi.fn<ProposalExecutorPorts["loadAgentSourcingBrief"]>();
const ports = Object.freeze({
  findRequestedSourcingRun: lookup,
  loadAgentSourcingBrief: loadBrief,
}) as unknown as ProposalExecutorPorts;
const storedBrief = (versionNumber: number, id = briefId) =>
  ({
    outcome: "loaded",
    record: {
      briefId: id,
      briefJson: emptySourcingBrief(null),
      createdAt: confirmedAt,
      source: "agent",
      versionNumber,
    },
  }) as const;
const context: ProposalExecutorContext = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  clock: { now: () => confirmedAt },
  correlationId: "00000000-0000-4000-8000-0000000000c4",
  idempotencyKey: proposalId,
  ports,
  proposal: {
    conversationId: "00000000-0000-4000-8000-0000000000c5",
    toolCallId: "00000000-0000-4000-8000-0000000000c6",
    turnId: "00000000-0000-4000-8000-0000000000c7",
  },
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
  loadBrief.mockReset();
  loadBrief.mockResolvedValue(storedBrief(3));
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

describe("the sourcing_propose_search executor", () => {
  it("declares the tool's name, version and gate", () => {
    expect(sourcingProposeSearchExecutor).toMatchObject({
      gates: ["exa_search"],
      name: "sourcing_propose_search",
      version: 3,
    });
  });

  it("looks for the run the proposal id already requested before anything else", async () => {
    command.mockResolvedValue(requested(false, "outbox-1"));

    await sourcingProposeSearchExecutor.execute(context, payload);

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
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual(replayedExecution);
      expect(command).not.toHaveBeenCalled();
    });

    it("reports it even when the run settings changed since the card", async () => {
      expect(
        await sourcingProposeSearchExecutor.execute(context, {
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
          await sourcingProposeSearchExecutor.execute(context, payload),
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
          await sourcingProposeSearchExecutor.execute(context, payload),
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

      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual(expect.objectContaining({ status: "executed" }));
      expect(command).toHaveBeenCalledTimes(1);
    },
  );

  it("starts nothing and settles nothing when the lookup cannot answer", async () => {
    lookup.mockRejectedValue(new Error("database unavailable"));

    await expect(
      sourcingProposeSearchExecutor.execute(context, payload),
    ).rejects.toThrow("database unavailable");
    expect(command).not.toHaveBeenCalled();
  });

  it("reads the brief of the proposal's own conversation and Role after the lookup and before the command", async () => {
    command.mockResolvedValue(requested(false, "outbox-1"));

    await sourcingProposeSearchExecutor.execute(context, payload);

    expect(loadBrief).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      conversationId,
      roleId: ids.roleA,
    });
    expect(lookup.mock.invocationCallOrder[0]).toBeLessThan(
      loadBrief.mock.invocationCallOrder[0] ?? 0,
    );
    expect(loadBrief.mock.invocationCallOrder[0]).toBeLessThan(
      command.mock.invocationCallOrder[0] ?? 0,
    );
  });

  describe("a brief that is no longer the one the card was drawn from", () => {
    it.each([
      ["a newer version", storedBrief(4)],
      [
        "another brief id",
        storedBrief(3, "00000000-0000-4000-8000-0000000000c9"),
      ],
      ["no brief at all", { outcome: "none" } as const],
      ["a brief that cannot be found", { outcome: "not_found" } as const],
      [
        "a brief the Member cannot read",
        { outcome: "invalid_request" } as const,
      ],
    ])(
      "is stale with %s, and nothing is approved or run",
      async (_name, loaded) => {
        loadBrief.mockResolvedValue(loaded);

        expect(
          await sourcingProposeSearchExecutor.execute(context, payload),
        ).toEqual({
          outcomeCode: "brief_changed",
          result: null,
          status: "stale",
        });
        expect(command).not.toHaveBeenCalled();
      },
    );

    it("fails for a Member the door forbids, and for a brief that no longer parses", async () => {
      loadBrief.mockResolvedValue({ outcome: "actor_forbidden" });
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode: "actor_forbidden",
        result: null,
        status: "failed",
      });
      loadBrief.mockResolvedValue({
        outcome: "loaded",
        record: {
          briefId,
          briefJson: { schemaVersion: 1 },
          createdAt: confirmedAt,
          source: "agent",
          versionNumber: 3,
        },
      });
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode: "brief_unreadable",
        result: null,
        status: "failed",
      });
      expect(command).not.toHaveBeenCalled();
    });

    it("is not asked when a run the proposal started already exists", async () => {
      lookup.mockResolvedValue({ outcome: "found", run: firstAttemptsRun });
      loadBrief.mockResolvedValue(storedBrief(9));

      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual(replayedExecution);
      expect(loadBrief).not.toHaveBeenCalled();
    });
  });

  it("starts the approved search under the proposal id, on the first confirmation's clock", async () => {
    command.mockResolvedValue(requested(false, "outbox-1"));

    const execution = await sourcingProposeSearchExecutor.execute(
      context,
      payload,
    );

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
      reviewedTimeZone: null,
      roleId: ids.roleA,
      strategyId,
      versionId,
    });
    expect(clock?.now()).toEqual(confirmedAt);
  });

  it("reports a run the command had already requested as executed, with no wake", async () => {
    command.mockResolvedValue(requested(true, null));

    expect(
      await sourcingProposeSearchExecutor.execute(context, payload),
    ).toEqual({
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
        await sourcingProposeSearchExecutor.execute(context, {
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
    ["no brief id", { ...payload, briefId: undefined }],
    ["brief version 0", { ...payload, briefVersionNumber: 0 }],
    ["a malformed conversation id", { ...payload, conversationId: "nope" }],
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
      expect(await sourcingProposeSearchExecutor.execute(context, bad)).toEqual(
        {
          outcomeCode: "payload_invalid",
          result: null,
          status: "failed",
        },
      );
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
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode: code,
        result: null,
        status: "stale",
      });
    },
  );

  it.each(failedPrecheck)(
    "fails when the command refuses with %s",
    async (code) => {
      command.mockResolvedValue({ code, outcome: "precheck_refused" });
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode: code,
        result: null,
        status: "failed",
      });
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
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode,
        result: null,
        status,
      });
    },
  );

  describe("a first click that commits its run after the first lookup", () => {
    const inProgress = [
      [
        "the command's own run_active",
        { code: "run_active", outcome: "precheck_refused" },
      ],
      [
        "the run door's run_active",
        {
          error: { code: "run_active", kind: "conflict" },
          landed,
          outcome: "run_refused",
        },
      ],
    ] as const;

    it.each(inProgress)(
      "looks again after %s and reports the run it finds, instead of failing the proposal",
      async (_name, refusal) => {
        lookup
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce({ outcome: "found", run: firstAttemptsRun });
        command.mockResolvedValue(refusal);

        expect(
          await sourcingProposeSearchExecutor.execute(context, payload),
        ).toEqual(replayedExecution);
        expect(lookup).toHaveBeenCalledTimes(2);
        expect(lookup).toHaveBeenLastCalledWith({
          actorAuthUserId: ids.authUserId,
          actorMemberId: ids.memberId,
          idempotencyKey: proposalId,
          roleId: ids.roleA,
          strategyId,
        });
        expect(command).toHaveBeenCalledTimes(1);
      },
    );

    it.each(inProgress)(
      "still fails the proposal after %s when the second lookup finds no run of its own",
      async (_name, refusal) => {
        command.mockResolvedValue(refusal);

        expect(
          await sourcingProposeSearchExecutor.execute(context, payload),
        ).toEqual({
          outcomeCode: "run_active",
          result: null,
          status: "failed",
        });
        expect(lookup).toHaveBeenCalledTimes(2);
      },
    );

    it("settles nothing when the second lookup cannot answer", async () => {
      lookup
        .mockResolvedValueOnce(notFound)
        .mockRejectedValueOnce(new Error("database unavailable"));
      command.mockResolvedValue({
        code: "run_active",
        outcome: "precheck_refused",
      });

      await expect(
        sourcingProposeSearchExecutor.execute(context, payload),
      ).rejects.toThrow("database unavailable");
    });

    it("does not look again after a refusal that is not a search in progress", async () => {
      command.mockResolvedValue({
        code: "other_thread_run_active",
        outcome: "precheck_refused",
      });

      await sourcingProposeSearchExecutor.execute(context, payload);

      expect(lookup).toHaveBeenCalledTimes(1);
    });
  });

  it.each(["actor_forbidden", "role_not_found", "thread_not_found"] as const)(
    "fails when the read is refused with %s",
    async (code) => {
      command.mockResolvedValue({ code, outcome: "read_refused" });
      expect(
        await sourcingProposeSearchExecutor.execute(context, payload),
      ).toEqual({
        outcomeCode: code,
        result: null,
        status: "failed",
      });
    },
  );

  it("ends a proposal on an approval or activation refusal the command should never reach", async () => {
    command.mockResolvedValue({
      error: { code: "sourcing_workspace_conflict", kind: "conflict" },
      outcome: "approval_refused",
    });
    expect(
      await sourcingProposeSearchExecutor.execute(context, payload),
    ).toEqual({
      outcomeCode: "approval_conflict",
      result: null,
      status: "stale",
    });
    command.mockResolvedValue({
      error: { code: "sourcing_workspace_forbidden", kind: "forbidden" },
      outcome: "approval_refused",
    });
    expect(
      await sourcingProposeSearchExecutor.execute(context, payload),
    ).toEqual({
      outcomeCode: "approval_refused",
      result: null,
      status: "failed",
    });
    command.mockResolvedValue({
      landed,
      outcome: "activation_refused",
      reason: "role_inactive",
    });
    expect(
      await sourcingProposeSearchExecutor.execute(context, payload),
    ).toEqual({
      outcomeCode: "activation_refused",
      result: null,
      status: "failed",
    });
  });

  it("settles nothing when the command cannot say whether the run was requested", async () => {
    command.mockResolvedValue({ landed, outcome: "unavailable", step: "run" });
    expect(
      await sourcingProposeSearchExecutor.execute(context, payload),
    ).toEqual({
      status: "unavailable",
    });
  });

  it("lets a thrown error reach the caller, which settles nothing", async () => {
    command.mockRejectedValue(new Error("down"));
    await expect(
      sourcingProposeSearchExecutor.execute(context, payload),
    ).rejects.toThrow("down");
  });
});
