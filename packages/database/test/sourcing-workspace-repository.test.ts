import { describe, expect, it, vi } from "vitest";

import type {
  SaveSourcingStrategyEditPortCommand,
  SetSourcingStrategyApprovalPortCommand,
  SourcingWorkspaceActor,
} from "@provena/application";

import {
  createSourcingWorkspaceRepository,
  type SourcingWorkspaceQueryExecutor,
} from "../src/sourcing-workspace-repository.js";

// This package's dependency direction refuses a direct `@provena/contracts`
// import; the spec's shape is derived from the port command it already
// imports rather than adding one.
type SourcingSearchSpec = SaveSourcingStrategyEditPortCommand["spec"];

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const strategyId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const correlationId = "55555555-5555-4555-8555-555555555555";
const safeDatabaseError = "The runtime database is unavailable.";

const actor: SourcingWorkspaceActor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const spec: SourcingSearchSpec = Object.freeze({
  filters: Object.freeze([]),
  ranking: Object.freeze([]),
  sort: "stable",
}) as SourcingSearchSpec;

const storedVersion = Object.freeze({
  changeReason: "Removed the last filter chip",
  createdAt: "2026-09-17T15:00:00.000Z",
  createdByName: "Sam Whitfield",
  criteriaDisplayText: "No ranking criteria yet.",
  filtersDisplayText: "No filters selected.",
  id: versionId,
  source: "human_edit",
  spec,
  versionNumber: 2,
});

const storedTurn = Object.freeze({
  agentReply: "I added a title filter.",
  answers: null,
  assumptions: Object.freeze(["Assumed Ramp means the company Ramp."]),
  baseVersionId: null,
  completedAt: "2026-09-18T00:05:00.000Z",
  createdAt: "2026-09-18T00:00:00.000Z",
  estimate: null,
  errorCode: null,
  id: "33333333-3333-4333-8333-333333333333",
  memberMessage: "Find founding AEs",
  preview: null,
  progressDetail: null,
  progressLabel: "drafting_filters",
  questions: null,
  resultVersionId: versionId,
  status: "succeeded",
  webSources: Object.freeze([]),
});

const storedApproval = Object.freeze({
  approvedAt: "2026-09-18T00:10:00.000Z",
  approvedByName: "Sam Whitfield",
  versionId,
  versionNumber: 2,
});

const storedLatestRun = Object.freeze({
  batchSize: 300,
  completedAt: "2026-09-18T00:12:00.000Z",
  createdAt: "2026-09-18T00:11:00.000Z",
  companyCreditsUsedMilli: 0,
  creditCapMilli: null,
  creditsKnown: false,
  creditsUsedMilli: null,
  failureCode: null,
  findMore: Object.freeze({ available: false, reason: "not_approved" }),
  hiddenCount: null,
  pendingJudgementCount: 0,
  id: "44444444-4444-4444-8444-444444444444",
  lineageKind: null,
  lineageScanPoolAsOfDate: null,
  lineageScanVersionId: versionId,
  matchCount: null,
  nearMissCount: null,
  netNewCount: 12,
  notRecheckedCount: null,
  pageCount: 0,
  parentRunId: null,
  poolTotalCount: null,
  recheckedCount: null,
  requestedMatchCount: null,
  requirementPassCounts: Object.freeze([]),
  resultMatchCount: 0,
  resultNearMissCount: 0,
  returnedCount: 300,
  runNumber: 1,
  scannedCount: null,
  status: "completed",
  stopReason: null,
  strategyVersionId: versionId,
});

const loadedRow = Object.freeze({
  approval: storedApproval,
  currentVersion: storedVersion,
  currentVersionId: versionId,
  latestApprovedVersionId: versionId,
  latestEstimate: null,
  latestRun: storedLatestRun,
  lockVersion: 1n,
  outcome: "loaded",
  roleBrainApproved: true,
  runActive: false,
  strategyId,
  turns: Object.freeze([storedTurn]),
});

const savedRow = Object.freeze({
  lockVersion: 2n,
  outcome: "saved",
  strategyId,
  versionId,
  versionNumber: 2,
});

const command: SaveSourcingStrategyEditPortCommand = Object.freeze({
  ...actor,
  changeReason: "Removed the last filter chip",
  correlationId,
  criteriaDisplayText: "No ranking criteria yet.",
  expectedCurrentVersionId: versionId,
  expectedLockVersion: 1n,
  filtersDisplayText: "No filters selected.",
  idempotencyKey: "save-1",
  roleId,
  spec,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingWorkspaceQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingWorkspaceRepository(
      execute,
      () => new Error(safeDatabaseError),
    ),
  };
}

describe("reading a stored strategy", () => {
  it("maps the current version and its pointers", async () => {
    const { port } = repository([loadedRow]);
    const result = await port.loadSourcingWorkspace(actor, roleId);
    expect(result).toEqual({
      approval: {
        approvedAt: new Date("2026-09-18T00:10:00.000Z"),
        approvedByName: "Sam Whitfield",
        versionId,
        versionNumber: 2,
      },
      currentVersion: {
        changeReason: "Removed the last filter chip",
        createdAt: new Date("2026-09-17T15:00:00.000Z"),
        createdByName: "Sam Whitfield",
        criteriaDisplayText: "No ranking criteria yet.",
        filtersDisplayText: "No filters selected.",
        id: versionId,
        source: "human_edit",
        spec,
        versionNumber: 2,
      },
      currentVersionId: versionId,
      latestApprovedVersionId: versionId,
      latestEstimate: null,
      latestRun: {
        batchSize: 300,
        completedAt: new Date("2026-09-18T00:12:00.000Z"),
        createdAt: new Date("2026-09-18T00:11:00.000Z"),
        companyCreditsUsedMilli: 0,
        creditCapMilli: null,
        creditsKnown: false,
        creditsUsedMilli: null,
        failureCode: null,
        findMore: { available: false, reason: "not_approved" },
        hiddenCount: null,
        pendingJudgementCount: 0,
        id: "44444444-4444-4444-8444-444444444444",
        lineageKind: null,
        lineageScanPoolAsOfDate: null,
        lineageScanVersionId: versionId,
        matchCount: null,
        nearMissCount: null,
        netNewCount: 12,
        notRecheckedCount: null,
        pageCount: 0,
        parentRunId: null,
        poolTotalCount: null,
        recheckedCount: null,
        requestedMatchCount: null,
        requirementPassCounts: [],
        resultMatchCount: 0,
        resultNearMissCount: 0,
        returnedCount: 300,
        runNumber: 1,
        scannedCount: null,
        status: "completed",
        stopReason: null,
        strategyVersionId: versionId,
      },
      lockVersion: 1n,
      outcome: "loaded",
      roleBrainApproved: true,
      runActive: false,
      strategyId,
      turns: [
        {
          agentReply: "I added a title filter.",
          answers: null,
          assumptions: ["Assumed Ramp means the company Ramp."],
          baseVersionId: null,
          completedAt: new Date("2026-09-18T00:05:00.000Z"),
          createdAt: new Date("2026-09-18T00:00:00.000Z"),
          estimate: null,
          errorCode: null,
          id: "33333333-3333-4333-8333-333333333333",
          memberMessage: "Find founding AEs",
          preview: null,
          progressDetail: null,
          progressLabel: "drafting_filters",
          questions: null,
          resultVersionId: versionId,
          status: "succeeded",
          webSources: [],
        },
      ],
    });
  });

  it("maps a Role with no strategy root", async () => {
    const { port } = repository([
      Object.freeze({
        approval: null,
        currentVersion: null,
        currentVersionId: null,
        latestApprovedVersionId: null,
        latestEstimate: null,
        latestRun: null,
        lockVersion: null,
        outcome: "loaded",
        roleBrainApproved: true,
        runActive: false,
        strategyId: null,
        turns: Object.freeze([]),
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId);
    expect(result).toEqual({
      approval: null,
      currentVersion: null,
      currentVersionId: null,
      latestApprovedVersionId: null,
      latestEstimate: null,
      latestRun: null,
      lockVersion: null,
      outcome: "loaded",
      roleBrainApproved: true,
      runActive: false,
      strategyId: null,
      turns: [],
    });
  });

  it("maps actor_forbidden without reading strategy columns", async () => {
    const { port } = repository([
      Object.freeze({
        approval: null,
        currentVersion: null,
        currentVersionId: null,
        latestApprovedVersionId: null,
        latestEstimate: null,
        latestRun: null,
        lockVersion: null,
        outcome: "actor_forbidden",
        roleBrainApproved: null,
        runActive: null,
        strategyId: null,
        turns: null,
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId);
    expect(result).toEqual({ outcome: "actor_forbidden" });
  });

  it("answers role_not_found without a query for a non-UUID Role id", async () => {
    const { execute, port } = repository([]);
    const result = await port.loadSourcingWorkspace(actor, "not-a-uuid");
    expect(result).toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a malformed row as the caller's runtime error", async () => {
    const { port } = repository([
      Object.freeze({ ...loadedRow, roleBrainApproved: "not-a-boolean" }),
    ]);
    await expect(port.loadSourcingWorkspace(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("saving a strategy edit", () => {
  it("passes the spec as jsonb and maps the saved row", async () => {
    const { execute, port } = repository([savedRow]);
    const result = await port.saveSourcingStrategyEdit(command);
    expect(result).toEqual({
      lockVersion: 2n,
      outcome: "saved",
      strategyId,
      versionId,
      versionNumber: 2,
    });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values).toContain(JSON.stringify(spec));
  });

  it("maps a replayed outcome", async () => {
    const { port } = repository([{ ...savedRow, outcome: "replayed" }]);
    const result = await port.saveSourcingStrategyEdit(command);
    expect(result.outcome).toBe("replayed");
  });

  it("rejects a blank change reason before it reaches the database", async () => {
    const { execute, port } = repository([savedRow]);
    await expect(
      port.saveSourcingStrategyEdit({ ...command, changeReason: "   " }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps an unrecognised outcome as the caller's runtime error", async () => {
    const { port } = repository([{ ...savedRow, outcome: "unknown" }]);
    await expect(port.saveSourcingStrategyEdit(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const approvalCommand: SetSourcingStrategyApprovalPortCommand = Object.freeze({
  ...actor,
  approved: true,
  correlationId,
  expectedCurrentVersionId: versionId,
  expectedLockVersion: 1n,
  roleId,
});

const approvedRow = Object.freeze({
  latestApprovedVersionId: versionId,
  lockVersion: 2n,
  outcome: "approved",
  strategyId,
});

describe("approving a strategy version", () => {
  it("passes the exact operands and maps the approved row", async () => {
    const { execute, port } = repository([approvedRow]);
    const result = await port.setSourcingStrategyApproval(approvalCommand);
    expect(result).toEqual({
      latestApprovedVersionId: versionId,
      lockVersion: 2n,
      outcome: "approved",
      strategyId,
    });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values).toContain(true);
    expect(values).toContain(versionId);
  });

  it("maps a withdrawn outcome with a null pointer", async () => {
    const { port } = repository([
      Object.freeze({
        latestApprovedVersionId: null,
        lockVersion: 3n,
        outcome: "withdrawn",
        strategyId,
      }),
    ]);
    const result = await port.setSourcingStrategyApproval({
      ...approvalCommand,
      approved: false,
    });
    expect(result).toEqual({
      latestApprovedVersionId: null,
      lockVersion: 3n,
      outcome: "withdrawn",
      strategyId,
    });
  });

  it("maps a refusal with no pointer or lock", async () => {
    const { port } = repository([
      Object.freeze({
        latestApprovedVersionId: null,
        lockVersion: null,
        outcome: "run_active",
        strategyId,
      }),
    ]);
    const result = await port.setSourcingStrategyApproval({
      ...approvalCommand,
      approved: false,
    });
    expect(result.outcome).toBe("run_active");
  });

  it("rejects a missing expected version before it reaches the database", async () => {
    const { execute, port } = repository([approvedRow]);
    await expect(
      port.setSourcingStrategyApproval({
        ...approvalCommand,
        expectedCurrentVersionId: "not-a-uuid",
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps an unrecognised outcome as the caller's runtime error", async () => {
    const { port } = repository([{ ...approvedRow, outcome: "unknown" }]);
    await expect(
      port.setSourcingStrategyApproval(approvalCommand),
    ).rejects.toThrow(safeDatabaseError);
  });
});
