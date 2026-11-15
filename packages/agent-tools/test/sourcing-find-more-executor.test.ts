import { beforeEach, describe, expect, it, vi } from "vitest";

import { emptySourcingBrief } from "@provena/contracts";
import {
  continueExaSourcingSearch,
  sourcingProposalRunSettings,
  type ContinueExaSourcingSearchResult,
  type FindRequestedSourcingRunResult,
} from "@provena/application";

import { sourcingFindMoreExecutor } from "../src/confirmation/sourcing-find-more-executor.ts";
import type {
  ProposalExecutorContext,
  ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids } from "./support.ts";

vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  continueExaSourcingSearch: vi.fn(),
}));

const command = vi.mocked(continueExaSourcingSearch);
const proposalId = "00000000-0000-4000-8000-0000000000c1";
const strategyId = "00000000-0000-4000-8000-0000000000c2";
const versionId = "00000000-0000-4000-8000-0000000000c3";
const parentRunId = "00000000-0000-4000-8000-0000000000c7";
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
  parentRunId,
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

const childRun = {
  companyId: ids.companyA,
  jobId: "00000000-0000-4000-8000-0000000000d1",
  outboxEventId: "00000000-0000-4000-8000-0000000000d3",
  roleId: ids.roleA,
  runId: "00000000-0000-4000-8000-0000000000d2",
  runNumber: 4,
  wasReplayed: false,
} as const;
const refused = (code: string): ContinueExaSourcingSearchResult =>
  ({ error: { code, kind: "conflict" }, ok: false }) as never;

beforeEach(() => {
  command.mockReset();
  lookup.mockReset();
  lookup.mockResolvedValue(notFound);
  loadBrief.mockReset();
  loadBrief.mockResolvedValue(storedBrief(3));
});

const firstAttemptsRun = {
  ...childRun,
  outboxEventId: null,
  wasReplayed: true,
};
const replayedExecution = {
  outboxEventId: null,
  outcomeCode: "run_requested",
  result: {
    jobId: childRun.jobId,
    runId: childRun.runId,
    runNumber: 4,
    wasReplayed: true,
  },
  status: "executed",
};

describe("the sourcing_find_more executor", () => {
  it("declares the tool's name, version and gate", () => {
    expect(sourcingFindMoreExecutor).toMatchObject({
      gates: ["exa_search"],
      name: "sourcing_find_more",
      version: 1,
    });
  });

  it("refuses a payload that is not exactly what the tool writes", async () => {
    for (const bad of [
      { ...payload, extra: true },
      { ...payload, parentRunId: undefined },
      { ...payload, parentRunId: "nope" },
      { ...payload, source: "crust_search" },
      { ...payload, expectedLockVersion: "07" },
      {},
      null,
    ]) {
      expect(await sourcingFindMoreExecutor.execute(context, bad)).toEqual({
        outcomeCode: "payload_invalid",
        result: null,
        status: "failed",
      });
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
  });

  it("looks for the run the proposal id already requested before anything else", async () => {
    command.mockResolvedValue({ ok: true, run: childRun });

    await sourcingFindMoreExecutor.execute(context, payload);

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
    expect(lookup.mock.invocationCallOrder[0]).toBeLessThan(
      loadBrief.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("continues the pack the card named, at the version and lock it showed, under the proposal id", async () => {
    command.mockResolvedValue({ ok: true, run: childRun });

    expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual({
      outboxEventId: childRun.outboxEventId,
      outcomeCode: "run_requested",
      result: {
        jobId: childRun.jobId,
        runId: childRun.runId,
        runNumber: 4,
        wasReplayed: false,
      },
      status: "executed",
    });
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[1]).toEqual({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: context.correlationId,
      expected: { lockVersion: BigInt(7), versionId },
      idempotencyKey: proposalId,
      parentRunId,
      roleId: ids.roleA,
      strategyId,
    });
    expect(command.mock.calls[0]?.[2]).toBe(context.clock);
  });

  it("reports the run a repeated click replays, with no wake", async () => {
    command.mockResolvedValue({
      ok: true,
      run: { ...childRun, outboxEventId: null, wasReplayed: true },
    });
    expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual(
      replayedExecution,
    );
  });

  describe("a takeover after a first attempt that already requested the run", () => {
    beforeEach(() => {
      lookup.mockResolvedValue({ outcome: "found", run: firstAttemptsRun });
    });

    it("reports that run as executed, replayed and with no wake, without running the command", async () => {
      expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual(
        replayedExecution,
      );
      expect(command).not.toHaveBeenCalled();
      expect(loadBrief).not.toHaveBeenCalled();
    });

    it("reports it even when the settings or the brief changed since the card", async () => {
      loadBrief.mockResolvedValue(storedBrief(9));
      expect(
        await sourcingFindMoreExecutor.execute(context, {
          ...payload,
          costCapMicroUsd: payload.costCapMicroUsd + 1,
        }),
      ).toEqual(replayedExecution);
      expect(command).not.toHaveBeenCalled();
    });

    it.each([
      "sourcing_run_conflict",
      "sourcing_strategy_not_approved",
      "sourcing_run_thread_archived",
      "sourcing_run_pool_changed",
      "sourcing_run_plan_exhausted",
    ])(
      "never settles it refused with %s, which the command would now answer",
      async (code) => {
        command.mockResolvedValue(refused(code));
        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual(replayedExecution);
        expect(command).not.toHaveBeenCalled();
      },
    );
  });

  describe("a refusal of the command the run's own repeat would get", () => {
    it.each([
      "sourcing_run_conflict",
      "sourcing_run_continuation_unavailable",
      "run_active",
    ])(
      "finds the run the first click committed meanwhile and replays it instead of %s",
      async (code) => {
        lookup
          .mockResolvedValueOnce(notFound)
          .mockResolvedValueOnce({ outcome: "found", run: firstAttemptsRun });
        command.mockResolvedValue(refused(code));

        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual(replayedExecution);
        expect(lookup).toHaveBeenCalledTimes(2);
        expect(lookup.mock.calls[1]).toEqual(lookup.mock.calls[0]);
        expect(command.mock.invocationCallOrder[0]).toBeLessThan(
          lookup.mock.invocationCallOrder[1] ?? 0,
        );
      },
    );

    it.each([
      ["sourcing_run_conflict", "stale", "sourcing_run_conflict"],
      [
        "sourcing_run_continuation_unavailable",
        "failed",
        "continuation_unavailable",
      ],
      ["run_active", "failed", "run_active"],
    ])(
      "maps %s when no run was requested under the proposal id",
      async (code, status, outcomeCode) => {
        command.mockResolvedValue(refused(code));
        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual({ outcomeCode, result: null, status });
        expect(lookup).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      { outcome: "actor_forbidden" },
      { outcome: "invalid_request" },
    ] as const)(
      "maps the refusal when the second lookup answers $outcome",
      async (answer) => {
        lookup.mockResolvedValueOnce(notFound).mockResolvedValueOnce(answer);
        command.mockResolvedValue(refused("sourcing_run_conflict"));
        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual({
          outcomeCode: "sourcing_run_conflict",
          result: null,
          status: "stale",
        });
      },
    );

    it("settles nothing when the second lookup throws: the proposal stays held", async () => {
      lookup
        .mockResolvedValueOnce(notFound)
        .mockRejectedValueOnce(new Error("connection reset"));
      command.mockResolvedValue(refused("sourcing_run_conflict"));
      await expect(
        sourcingFindMoreExecutor.execute(context, payload),
      ).rejects.toThrow("connection reset");
    });
  });

  describe("goes stale, and starts nothing, when what the card showed has moved", () => {
    it.each([
      ["batchSize", payload.batchSize + 1],
      ["costCapMicroUsd", payload.costCapMicroUsd + 1],
      ["requestedMatchCount", payload.requestedMatchCount + 1],
    ])("the run settings (%s)", async (key, value) => {
      expect(
        await sourcingFindMoreExecutor.execute(context, {
          ...payload,
          [key]: value,
        }),
      ).toEqual({
        outcomeCode: "run_settings_changed",
        result: null,
        status: "stale",
      });
      expect(loadBrief).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    });

    it("a newer brief version, another brief row, or a brief that is gone", async () => {
      for (const brief of [
        storedBrief(4),
        storedBrief(3, "00000000-0000-4000-8000-0000000000c9"),
        { outcome: "none" } as const,
        { outcome: "not_found" } as const,
      ]) {
        loadBrief.mockResolvedValueOnce(brief);
        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual({
          outcomeCode: "brief_changed",
          result: null,
          status: "stale",
        });
      }
      expect(command).not.toHaveBeenCalled();
    });

    it.each([
      ["sourcing_run_conflict", "sourcing_run_conflict"],
      ["sourcing_run_not_approved", "sourcing_run_not_approved"],
      ["sourcing_strategy_not_approved", "sourcing_strategy_not_approved"],
    ])(
      "the pack, the version or its approval (%s)",
      async (code, outcomeCode) => {
        command.mockResolvedValue(refused(code));
        expect(
          await sourcingFindMoreExecutor.execute(context, payload),
        ).toEqual({
          outcomeCode,
          result: null,
          status: "stale",
        });
      },
    );
  });

  describe("fails, and starts nothing, when the world cannot run it", () => {
    it.each([
      ["sourcing_run_plan_exhausted", "plan_exhausted"],
      ["sourcing_run_continuation_unavailable", "continuation_unavailable"],
      ["sourcing_run_pool_changed", "pool_changed"],
      ["sourcing_run_thread_archived", "thread_archived"],
      ["sourcing_run_thread_not_found", "thread_not_found"],
      ["sourcing_run_role_not_found", "role_not_found"],
      ["sourcing_run_forbidden", "actor_forbidden"],
      ["sourcing_run_plan_missing", "plan_missing"],
      ["sourcing_run_spec_invalid", "spec_invalid"],
      ["role_brain_not_approved", "role_brain_not_approved"],
      ["role_locked", "role_locked"],
      ["sourcing_workspace_forbidden", "actor_forbidden"],
      ["sourcing_workspace_role_not_found", "role_not_found"],
      ["sourcing_workspace_thread_not_found", "thread_not_found"],
    ])("%s", async (code, outcomeCode) => {
      command.mockResolvedValue(refused(code));
      expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual({
        outcomeCode,
        result: null,
        status: "failed",
      });
    });

    it("a brief the Member may not read or that no longer parses", async () => {
      loadBrief.mockResolvedValueOnce({ outcome: "actor_forbidden" });
      expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual({
        outcomeCode: "actor_forbidden",
        result: null,
        status: "failed",
      });
      loadBrief.mockResolvedValueOnce({
        outcome: "loaded",
        record: {
          briefId,
          briefJson: { schemaVersion: 2 },
          createdAt: confirmedAt,
          source: "agent",
          versionNumber: 3,
        },
      });
      expect(await sourcingFindMoreExecutor.execute(context, payload)).toEqual({
        outcomeCode: "brief_unreadable",
        result: null,
        status: "failed",
      });
      expect(command).not.toHaveBeenCalled();
    });
  });

  it("settles nothing when a door throws: the proposal stays held for a takeover", async () => {
    command.mockRejectedValue(new Error("connection reset"));
    await expect(
      sourcingFindMoreExecutor.execute(context, payload),
    ).rejects.toThrow("connection reset");
  });
});
