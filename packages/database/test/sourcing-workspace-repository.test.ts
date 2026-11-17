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

const spec = Object.freeze<SourcingSearchSpec>({
  kind: "checklist",
  schemaVersion: 1,
  filters: [],
  ranking: [],
  sort: "stable",
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

const storedVersion = Object.freeze({
  changeReason: "Removed the last filter chip",
  createdAt: "2026-09-17T15:00:00.000Z",
  createdByName: "Sam Whitfield",
  criteriaDisplayText: "No ranking criteria yet.",
  filtersDisplayText: "No filters selected.",
  id: versionId,
  promptText: "Founding AEs at fintech startups.",
  queryPlan: Object.freeze({ schemaVersion: 1 }),
  source: "human_edit",
  spec,
  versionNumber: 2,
});

const storedTurn = Object.freeze({
  analysis: null,
  agentReply: "I added a title filter.",
  answers: null,
  assumptions: Object.freeze(["Assumed Ramp means the company Ramp."]),
  baseVersionId: null,
  baseVersionNumber: null,
  completedAt: "2026-09-18T00:05:00.000Z",
  components: Object.freeze([
    Object.freeze({ kind: "text", paragraphs: ["Hi"] }),
  ]),
  costMicroUsd: 1_250,
  createdAt: "2026-09-18T00:00:00.000Z",
  envelopeVersion: 6,
  estimate: null,
  errorCode: null,
  id: "33333333-3333-4333-8333-333333333333",
  kind: "message",
  memberMessage: "Find founding AEs",
  preview: null,
  progressDetail: null,
  progressLabel: "drafting_filters",
  questions: null,
  resultVersionId: versionId,
  status: "succeeded",
  turnIntent: "answer",
  webSources: Object.freeze([]),
});

const storedThread = Object.freeze({
  approved: true,
  archivedAt: null,
  archivedByName: null,
  createdAt: "2026-09-17T00:00:00.000Z",
  hasActiveTurn: false,
  id: strategyId,
  lastActivityAt: "2026-09-18T00:12:00.000Z",
  lockVersion: 1,
  newestRunSource: "exa_search",
  threadNumber: 1,
  title: "Fintech SDRs",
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
  costCapMicroUsd: 2_500_000,
  costMicroUsd: 97_000,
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
  provider: "exa_search",
  queryVariantCap: 3,
  recheckedCount: null,
  requestedMatchCount: null,
  requirementPassCounts: Object.freeze([]),
  resultMatchCount: 0,
  resultNearMissCount: 0,
  returnedCount: 300,
  runNumber: 1,
  scannedCount: null,
  source: "exa_search",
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
  threads: Object.freeze([storedThread]),
  activeRun: null,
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
  strategyId,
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
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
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
        promptText: "Founding AEs at fintech startups.",
        queryPlan: { schemaVersion: 1 },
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
        costCapMicroUsd: 2_500_000,
        costMicroUsd: 97_000,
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
        queryVariantCap: 3,
        recheckedCount: null,
        requestedMatchCount: null,
        requirementPassCounts: [],
        resultMatchCount: 0,
        resultNearMissCount: 0,
        returnedCount: 300,
        runNumber: 1,
        scannedCount: null,
        source: "exa_search",
        status: "completed",
        stopReason: null,
        strategyVersionId: versionId,
      },
      lockVersion: 1n,
      outcome: "loaded",
      roleBrainApproved: true,
      runActive: false,
      strategyId,
      threads: [
        {
          approved: true,
          archivedAt: null,
          archivedByName: null,
          createdAt: new Date("2026-09-17T00:00:00.000Z"),
          hasActiveTurn: false,
          id: strategyId,
          lastActivityAt: new Date("2026-09-18T00:12:00.000Z"),
          lockVersion: 1n,
          newestRunSource: "exa_search",
          threadNumber: 1,
          title: "Fintech SDRs",
        },
      ],
      activeRun: null,
      turns: [
        {
          agentReply: "I added a title filter.",
          answers: null,
          assumptions: ["Assumed Ramp means the company Ramp."],
          baseVersionId: null,
          baseVersionNumber: null,
          completedAt: new Date("2026-09-18T00:05:00.000Z"),
          components: [{ kind: "text", paragraphs: ["Hi"] }],
          costMicroUsd: 1_250,
          createdAt: new Date("2026-09-18T00:00:00.000Z"),
          envelopeVersion: 6,
          analysis: null,
          estimate: null,
          errorCode: null,
          id: "33333333-3333-4333-8333-333333333333",
          kind: "message",
          memberMessage: "Find founding AEs",
          preview: null,
          progressDetail: null,
          progressLabel: "drafting_filters",
          questions: null,
          resultVersionId: versionId,
          status: "succeeded",
          turnIntent: "answer",
          webSources: [],
        },
      ],
    });
  });

  it("reads the v2 door, not the v1 one", async () => {
    const { execute, port } = repository([loadedRow]);
    await port.loadSourcingWorkspace(actor, roleId, null);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain("private.load_sourcing_workspace_v2(");
    expect(sql).not.toContain("private.load_sourcing_workspace(");
  });

  it("keeps a system turn that no Member wrote", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        turns: [
          {
            ...storedTurn,
            agentReply: null,
            memberMessage: null,
            turnIntent: "system",
          },
        ],
      },
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.turns[0]).toMatchObject({
      memberMessage: null,
      turnIntent: "system",
    });
  });

  it.each([
    [
      "a turn with no Member message that is not a system turn",
      { ...storedTurn, memberMessage: null },
    ],
    [
      "a turn missing its components key",
      { ...storedTurn, components: undefined },
    ],
    ["a turn intent outside the set", { ...storedTurn, turnIntent: "shout" }],
  ])("refuses %s", async (_label, turn) => {
    const stored: Record<string, unknown> = { ...turn };
    for (const key of Object.keys(stored)) {
      if (stored[key] === undefined) delete stored[key];
    }
    const { port } = repository([{ ...loadedRow, turns: [stored] }]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a v1-shaped row that lacks the added keys", async () => {
    const rest = Object.fromEntries(
      Object.entries(loadedRow).filter(([key]) => key !== "turns"),
    );
    const v1Version = Object.fromEntries(
      Object.entries(storedVersion).filter(
        ([key]) => key !== "promptText" && key !== "queryPlan",
      ),
    );
    const { port } = repository([
      { ...rest, currentVersion: v1Version, turns: [] },
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a latest run whose provider differs from its source", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        latestRun: { ...storedLatestRun, provider: "crust_search" },
      },
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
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
        threads: Object.freeze([]),
        activeRun: null,
        turns: Object.freeze([]),
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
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
      threads: [],
      activeRun: null,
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
        threads: null,
        activeRun: null,
        turns: null,
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
    expect(result).toEqual({ outcome: "actor_forbidden" });
  });

  it("answers role_not_found without a query for a non-UUID Role id", async () => {
    const { execute, port } = repository([]);
    const result = await port.loadSourcingWorkspace(actor, "not-a-uuid", null);
    expect(result).toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps an analysis turn's kind", async () => {
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        turns: Object.freeze([
          Object.freeze({
            ...storedTurn,
            baseVersionId: versionId,
            baseVersionNumber: 2,
            kind: "analysis",
            resultVersionId: null,
          }),
        ]),
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.turns[0]).toMatchObject({
      baseVersionId: versionId,
      baseVersionNumber: 2,
      kind: "analysis",
      resultVersionId: null,
    });
  });

  it("wraps a turn row with no kind as the caller's runtime error", async () => {
    const withoutKind = Object.fromEntries(
      Object.entries(storedTurn).filter(([key]) => key !== "kind"),
    );
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        turns: Object.freeze([Object.freeze(withoutKind)]),
      }),
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("wraps a malformed row as the caller's runtime error", async () => {
    const { port } = repository([
      Object.freeze({ ...loadedRow, roleBrainApproved: "not-a-boolean" }),
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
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
  strategyId,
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

describe("reading one thread", () => {
  it("passes the named thread to the thread reader", async () => {
    const { execute, port } = repository([loadedRow]);
    await port.loadSourcingWorkspace(actor, roleId, strategyId);
    const [, ...values] = execute.mock.calls[0]!;
    expect(values).toEqual([memberId, authUserId, roleId, strategyId]);
  });

  it("passes no thread when the default is wanted", async () => {
    const { execute, port } = repository([loadedRow]);
    await port.loadSourcingWorkspace(actor, roleId, null);
    const [, ...values] = execute.mock.calls[0]!;
    expect(values).toEqual([memberId, authUserId, roleId, null]);
  });

  it("answers thread_not_found without a query for a non-UUID thread id", async () => {
    const { execute, port } = repository([]);
    expect(await port.loadSourcingWorkspace(actor, roleId, "nope")).toEqual({
      outcome: "thread_not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps a thread_not_found refusal", async () => {
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        outcome: "thread_not_found",
        threads: null,
        activeRun: null,
      }),
    ]);
    expect(await port.loadSourcingWorkspace(actor, roleId, strategyId)).toEqual(
      {
        outcome: "thread_not_found",
      },
    );
  });

  it("maps the Role's active search and the thread that owns it", async () => {
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        activeRun: Object.freeze({
          runId: "44444444-4444-4444-8444-444444444444",
          runNumber: 3,
          status: "running",
          strategyId,
          threadNumber: 1,
          threadTitle: null,
        }),
        runActive: true,
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, strategyId);
    expect(result).toMatchObject({
      activeRun: {
        runId: "44444444-4444-4444-8444-444444444444",
        runNumber: 3,
        status: "running",
        strategyId,
        threadNumber: 1,
        threadTitle: null,
      },
      runActive: true,
    });
  });

  it("refuses a thread row carrying a key it does not know", async () => {
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        threads: Object.freeze([{ ...storedThread, surprise: true }]),
      }),
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, strategyId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a title over eighty characters", async () => {
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        threads: Object.freeze([{ ...storedThread, title: "t".repeat(81) }]),
      }),
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, strategyId),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("the thread operand on a command", () => {
  it("sends the thread as the last operand of an edit", async () => {
    const { execute, port } = repository([savedRow]);
    await port.saveSourcingStrategyEdit(command);
    const [, ...values] = execute.mock.calls[0]!;
    expect(values[values.length - 1]).toBe(strategyId);
  });

  it("sends the thread as the last operand of an approval", async () => {
    const { execute, port } = repository([approvedRow]);
    await port.setSourcingStrategyApproval(approvalCommand);
    const [, ...values] = execute.mock.calls[0]!;
    expect(values[values.length - 1]).toBe(strategyId);
  });

  it("refuses an edit whose thread is not a UUID before the database", async () => {
    const { execute, port } = repository([savedRow]);
    await expect(
      port.saveSourcingStrategyEdit({ ...command, strategyId: "nope" }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(["thread_archived", "thread_not_found", "thread_required"])(
    "maps a %s edit refusal",
    async (outcome) => {
      const { port } = repository([
        {
          lockVersion: null,
          outcome,
          strategyId: null,
          versionId: null,
          versionNumber: null,
        },
      ]);
      expect((await port.saveSourcingStrategyEdit(command)).outcome).toBe(
        outcome,
      );
    },
  );
});

describe("opening, renaming, archiving and restoring a thread", () => {
  const threadCommand = Object.freeze({
    ...actor,
    correlationId,
    roleId,
    strategyId,
  });

  it("maps a created thread and checks it is fully named", async () => {
    const { port } = repository([
      {
        lockVersion: 0n,
        outcome: "created",
        strategyId,
        threadNumber: 2,
        wasReplayed: false,
      },
    ]);
    expect(
      await port.createSourcingChatThread({
        ...actor,
        correlationId,
        idempotencyKey: "thread-1",
        roleId,
      }),
    ).toEqual({
      lockVersion: 0n,
      outcome: "created",
      strategyId,
      threadNumber: 2,
    });
  });

  it("maps a thread_limit refusal that names no thread", async () => {
    const { port } = repository([
      {
        lockVersion: null,
        outcome: "thread_limit",
        strategyId: null,
        threadNumber: null,
        wasReplayed: false,
      },
    ]);
    const result = await port.createSourcingChatThread({
      ...actor,
      correlationId,
      idempotencyKey: "thread-1",
      roleId,
    });
    expect(result.outcome).toBe("thread_limit");
    expect(result.strategyId).toBeNull();
  });

  it("refuses a created row that names no thread", async () => {
    const { port } = repository([
      {
        lockVersion: null,
        outcome: "created",
        strategyId: null,
        threadNumber: null,
        wasReplayed: false,
      },
    ]);
    await expect(
      port.createSourcingChatThread({
        ...actor,
        correlationId,
        idempotencyKey: "thread-1",
        roleId,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a replay flag that disagrees with the outcome", async () => {
    const { port } = repository([
      {
        lockVersion: 0n,
        outcome: "created",
        strategyId,
        threadNumber: 2,
        wasReplayed: true,
      },
    ]);
    await expect(
      port.createSourcingChatThread({
        ...actor,
        correlationId,
        idempotencyKey: "thread-1",
        roleId,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a blank idempotency key before the database", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.createSourcingChatThread({
        ...actor,
        correlationId,
        idempotencyKey: " ",
        roleId,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("renames on the caller's lock", async () => {
    const { execute, port } = repository([
      {
        lockVersion: 4n,
        outcome: "renamed",
        strategyId,
        title: "Fintech SDRs",
      },
    ]);
    const result = await port.renameSourcingChatThread({
      ...threadCommand,
      expectedLockVersion: 3n,
      title: "Fintech SDRs",
    });
    expect(result).toEqual({
      lockVersion: 4n,
      outcome: "renamed",
      strategyId,
      title: "Fintech SDRs",
    });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values).toContain(3n);
    expect(values).toContain("Fintech SDRs");
  });

  it("maps a stale rename as a conflict carrying the winner", async () => {
    const { port } = repository([
      { lockVersion: 5n, outcome: "conflict", strategyId, title: "Other" },
    ]);
    const result = await port.renameSourcingChatThread({
      ...threadCommand,
      expectedLockVersion: 3n,
      title: "Fintech SDRs",
    });
    expect(result).toMatchObject({
      lockVersion: 5n,
      outcome: "conflict",
      title: "Other",
    });
  });

  it("maps an archive and its refusals", async () => {
    const archived = repository([
      {
        archivedAt: new Date("2026-10-08T00:00:00.000Z"),
        lockVersion: 3n,
        outcome: "archived",
        strategyId,
      },
    ]);
    expect(
      await archived.port.archiveSourcingChatThread(threadCommand),
    ).toEqual({
      archivedAt: new Date("2026-10-08T00:00:00.000Z"),
      lockVersion: 3n,
      outcome: "archived",
      strategyId,
    });
    for (const outcome of ["turn_in_flight", "run_active"]) {
      const refused = repository([
        { archivedAt: null, lockVersion: 2n, outcome, strategyId },
      ]);
      expect(
        (await refused.port.archiveSourcingChatThread(threadCommand)).outcome,
      ).toBe(outcome);
    }
  });

  it("refuses an archive timestamp that is not a date", async () => {
    const { port } = repository([
      {
        archivedAt: "yesterday",
        lockVersion: 3n,
        outcome: "archived",
        strategyId,
      },
    ]);
    await expect(port.archiveSourcingChatThread(threadCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("maps a restore and the limit refusal", async () => {
    const restored = repository([
      { lockVersion: 4n, outcome: "restored", strategyId },
    ]);
    expect(
      await restored.port.restoreSourcingChatThread(threadCommand),
    ).toEqual({
      lockVersion: 4n,
      outcome: "restored",
      strategyId,
    });
    const refused = repository([
      { lockVersion: 2n, outcome: "thread_limit", strategyId },
    ]);
    expect(
      (await refused.port.restoreSourcingChatThread(threadCommand)).outcome,
    ).toBe("thread_limit");
    const clashing = repository([
      { lockVersion: 2n, outcome: "conversation_thread_open", strategyId },
    ]);
    expect(
      (await clashing.port.restoreSourcingChatThread(threadCommand)).outcome,
    ).toBe("conversation_thread_open");
  });

  it("wraps an unrecognised outcome as the caller's runtime error", async () => {
    const { port } = repository([
      { lockVersion: 4n, outcome: "elsewhere", strategyId },
    ]);
    await expect(port.restoreSourcingChatThread(threadCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("the strategy analysis doors (PRO-467)", () => {
  const suggestionId = "99999999-9999-4999-8999-999999999999";
  const applyCommand = Object.freeze({
    ...actor,
    changeReason: "Applied analysis suggestion 1: Check selling",
    correlationId,
    criteriaDisplayText: "Requirements: Current work is selling",
    expectedCurrentVersionId: versionId,
    expectedLockVersion: 1n,
    filtersDisplayText: "Current title includes Growth",
    roleId,
    spec,
    strategyId,
    suggestionId,
  });
  const statusCommand = Object.freeze({
    ...actor,
    correlationId,
    roleId,
    status: "dismissed" as const,
    strategyId,
    suggestionId,
  });

  it("reads a succeeded analysis opaquely and leaves its parsing to the application", async () => {
    const analysis = Object.freeze({ suggestions: [], verdict: "about_right" });
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        turns: Object.freeze([
          Object.freeze({ ...storedTurn, analysis, kind: "analysis" }),
        ]),
      }),
    ]);
    const result = await port.loadSourcingWorkspace(actor, roleId, null);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.turns[0]?.analysis).toEqual(analysis);
  });

  it("wraps a turn row with no analysis key as the caller's runtime error", async () => {
    const withoutAnalysis = Object.fromEntries(
      Object.entries(storedTurn).filter(([key]) => key !== "analysis"),
    );
    const { port } = repository([
      Object.freeze({
        ...loadedRow,
        turns: Object.freeze([Object.freeze(withoutAnalysis)]),
      }),
    ]);
    await expect(
      port.loadSourcingWorkspace(actor, roleId, null),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("applies a suggestion through its door with the compare-and-swap operands", async () => {
    const { execute, port } = repository([savedRow]);
    const result = await port.applySourcingAnalysisSuggestion(applyCommand);
    expect(result).toEqual({
      lockVersion: 2n,
      outcome: "saved",
      strategyId,
      versionId,
      versionNumber: 2,
    });
    const callArguments = execute.mock.calls[0]!;
    expect(callArguments).toContain(suggestionId);
    expect(callArguments).toContain(versionId);
    expect(callArguments).toContain(1n);
    expect(callArguments).toContain(JSON.stringify(spec));
  });

  it.each([
    "already_applied",
    "conflict",
    "role_brain_not_approved",
    "suggestion_dismissed",
    "suggestion_not_found",
    "thread_archived",
  ])("maps the %s refusal of an apply", async (outcome) => {
    const { port } = repository([
      {
        lockVersion: null,
        outcome,
        strategyId: null,
        versionId: null,
        versionNumber: null,
      },
    ]);
    const result = await port.applySourcingAnalysisSuggestion(applyCommand);
    expect(result.outcome).toBe(outcome);
    expect(result.versionId).toBeNull();
  });

  it("refuses an apply it cannot describe before sending anything", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.applySourcingAnalysisSuggestion(
        Object.freeze({ ...applyCommand, suggestionId: "not-a-uuid" }),
      ),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      port.applySourcingAnalysisSuggestion(
        Object.freeze({ ...applyCommand, changeReason: " " }),
      ),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps an unrecognised apply outcome as the caller's runtime error", async () => {
    const { port } = repository([
      {
        lockVersion: null,
        outcome: "elsewhere",
        strategyId: null,
        versionId: null,
        versionNumber: null,
      },
    ]);
    await expect(
      port.applySourcingAnalysisSuggestion(applyCommand),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("dismisses and restores through the status door", async () => {
    const dismissed = repository([
      { outcome: "updated", status: "dismissed", suggestionId },
    ]);
    expect(
      await dismissed.port.setSourcingAnalysisSuggestionStatus(statusCommand),
    ).toEqual({ outcome: "updated", status: "dismissed", suggestionId });
    expect(dismissed.execute.mock.calls[0]).toContain("dismissed");

    const refused = repository([
      { outcome: "suggestion_applied", status: "applied", suggestionId },
    ]);
    expect(
      (
        await refused.port.setSourcingAnalysisSuggestionStatus(
          Object.freeze({ ...statusCommand, status: "pending" as const }),
        )
      ).outcome,
    ).toBe("suggestion_applied");
  });

  it.each(["suggestion_not_found", "role_brain_not_approved"])(
    "maps the %s refusal of the status door with no suggestion",
    async (outcome) => {
      const { port } = repository([
        { outcome, status: null, suggestionId: null },
      ]);
      expect(
        await port.setSourcingAnalysisSuggestionStatus(statusCommand),
      ).toEqual({ outcome, status: null, suggestionId: null });
    },
  );

  it("refuses a status the door does not take before sending anything", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.setSourcingAnalysisSuggestionStatus(
        Object.freeze({
          ...statusCommand,
          status: "applied" as unknown as "dismissed",
        }),
      ),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps an unrecognised status outcome or status as the caller's runtime error", async () => {
    for (const row of [
      { outcome: "elsewhere", status: null, suggestionId: null },
      { outcome: "updated", status: "maybe", suggestionId },
    ]) {
      const { port } = repository([row]);
      await expect(
        port.setSourcingAnalysisSuggestionStatus(statusCommand),
      ).rejects.toThrow(safeDatabaseError);
    }
  });
});
