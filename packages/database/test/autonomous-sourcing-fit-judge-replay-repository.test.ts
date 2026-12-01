import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  autonomousFitJudgeReplayBeginOutcomes,
  autonomousFitJudgeReplayClaimOutcomes,
  autonomousFitJudgeReplayFinalizeOutcomes,
  autonomousFitJudgeReplayPinOutcomes,
  autonomousFitJudgeReplaySettleOutcomes,
} from "@provena/domain";

import { createAutonomousFitJudgeReplayWorkerRepository } from "../src/autonomous-sourcing/fit-judge-replay-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  batch: id(1),
  batchClaim: id(11),
  brief: id(2),
  claim: id(3),
  persona: id(5),
  replay: id(4),
  result: id(9),
  role: id(6),
  run: id(7),
  snapshot: id(8),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor): readonly unknown[] {
  const arguments_ = execute.mock.calls[0] as unknown as unknown[];
  return arguments_.slice(1);
}
function textOf(execute: Executor): string {
  const arguments_ = execute.mock.calls[0] as unknown as [TemplateStringsArray];
  return arguments_[0].join("?");
}
const doors = (execute: Executor) =>
  createAutonomousFitJudgeReplayWorkerRepository(execute, createError);

beforeEach(() => {
  prisma.query.mockReset();
});

const brief = {
  antiPatterns: [],
  company: {
    growth: [],
    sellsTo: [],
    stage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
      latestRound: null,
    },
    stageAndFunding: [],
    whatTheyDo: [],
  },
  locationRule: [],
  mustHaves: [{ id: "m1", sourceKey: "must_have:1", text: "Runs payments" }],
  namedCompanies: [],
  niceToHaves: [],
  role: { companyId: id(20), id: id(21), title: "Payments Engineer" },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
    texts: [],
  },
  targetBackgrounds: [],
};
const persona = {
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: [],
  sourceCompanies: ["Aurora Pay"],
  titles: ["Payments Engineer"],
};
const admittedRow = {
  aiRunId: ids.run,
  attemptNumber: 1,
  batchClaimToken: ids.batchClaim,
  briefId: ids.brief,
  briefJson: brief,
  examplesJson: [],
  learningsJson: ["Prefers fintech experience"],
  learningsVersionId: id(30),
  model: "gpt-6-sol",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  personaJson: persona,
  personaVersionId: ids.persona,
  profileJson: { currentTitle: "Engineer" },
  profileSnapshotId: ids.snapshot,
  projectionVersion: 2,
  promptTemplate: "Judge one profile.",
  promptVersionId: id(31),
  reasoningEffort: "high",
  resultId: ids.result,
  seniorityBandJson: {
    levelMax: "senior",
    levelMin: "mid",
    yearsMax: 10,
    yearsMin: 3,
  },
  turn: 1,
};
const beginKeys = Object.keys(admittedRow);
const nullRow = (keys: readonly string[], outcome: string) =>
  Object.fromEntries(
    keys.map((key) => [key, key === "outcome" ? outcome : null]),
  );
const begin = {
  batchId: ids.batch,
  claimToken: ids.claim,
  repairOfAiRunId: null,
  replayId: ids.replay,
};

const claimedRow = {
  briefId: null,
  claimToken: ids.claim,
  leaseExpiresAt: new Date("2026-11-30T10:11:00.000Z"),
  outcome: "claimed",
  pendingJson: [
    {
      attemptCount: 0,
      batchId: ids.batch,
      batchIndex: 0,
      resultId: ids.result,
    },
    { attemptCount: 1, batchId: id(12), batchIndex: 1, resultId: id(13) },
  ],
  roleId: ids.role,
};
const claimKeys = Object.keys(claimedRow);

describe("fit judge replay repository: claim", () => {
  it("reads a claim with its Role, brief and pending profiles", async () => {
    const execute = executorReturning([claimedRow]);
    await expect(
      doors(execute).claimAutonomousFitJudgeReplay(ids.replay.toUpperCase()),
    ).resolves.toEqual({
      briefId: null,
      claimToken: ids.claim,
      leaseExpiresAt: "2026-11-30T10:11:00.000Z",
      outcome: "claimed",
      pending: [
        {
          attemptCount: 0,
          batchId: ids.batch,
          batchIndex: 0,
          resultId: ids.result,
        },
        { attemptCount: 1, batchId: id(12), batchIndex: 1, resultId: id(13) },
      ],
      roleId: ids.role,
    });
    expect(valuesOf(execute)).toEqual([ids.replay]);
    expect(textOf(execute)).toContain(
      "private.claim_autonomous_sourcing_fit_judge_replay",
    );
    await expect(
      doors(
        executorReturning([{ ...claimedRow, briefId: ids.brief }]),
      ).claimAutonomousFitJudgeReplay(ids.replay),
    ).resolves.toMatchObject({ briefId: ids.brief });
  });

  it("reads every outcome with its own columns", async () => {
    for (const outcome of autonomousFitJudgeReplayClaimOutcomes) {
      const row =
        outcome === "claimed"
          ? claimedRow
          : {
              ...nullRow(claimKeys, outcome),
              leaseExpiresAt:
                outcome === "busy"
                  ? new Date("2026-11-30T10:05:00.000Z")
                  : null,
            };
      await expect(
        doors(executorReturning([row])).claimAutonomousFitJudgeReplay(
          ids.replay,
        ),
      ).resolves.toMatchObject(
        outcome === "busy"
          ? { outcome, retryAt: "2026-11-30T10:05:00.000Z" }
          : { outcome },
      );
    }
  });

  it("refuses an unknown outcome, an extra or missing key, a repeated batch and a bad id", async () => {
    const missing = Object.fromEntries(
      Object.entries(claimedRow).filter(([key]) => key !== "briefId"),
    );
    for (const rows of [
      [{ ...claimedRow, outcome: "elsewhere" }],
      [{ ...claimedRow, extra: 1 }],
      [missing],
      [
        {
          ...claimedRow,
          pendingJson: [claimedRow.pendingJson[0], claimedRow.pendingJson[0]],
        },
      ],
      [
        {
          ...claimedRow,
          pendingJson: [{ ...claimedRow.pendingJson[0], extra: 1 }],
        },
      ],
      [
        {
          ...claimedRow,
          pendingJson: [{ ...claimedRow.pendingJson[0], attemptCount: 2 }],
        },
      ],
      [{ ...claimedRow, pendingJson: "no" }],
      [{ ...claimedRow, roleId: null }],
      [{ ...nullRow(claimKeys, "stale"), claimToken: ids.claim }],
      [{ ...nullRow(claimKeys, "stale"), roleId: ids.role }],
      [{ ...nullRow(claimKeys, "busy"), leaseExpiresAt: null }],
      [{ ...nullRow(claimKeys, "stale"), leaseExpiresAt: new Date() }],
      [],
      [claimedRow, claimedRow],
    ]) {
      await expect(
        doors(executorReturning(rows)).claimAutonomousFitJudgeReplay(
          ids.replay,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a malformed identifier before any query", async () => {
    const execute = executorReturning([]);
    await expect(
      doors(execute).claimAutonomousFitJudgeReplay("nope"),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).pinAutonomousFitJudgeReplayBrief({
        briefId: "nope",
        claimToken: ids.claim,
        replayId: ids.replay,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).beginAutonomousFitJudgeReplayBatch({
        ...begin,
        batchId: "nope",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).beginAutonomousFitJudgeReplayBatch({
        ...begin,
        repairOfAiRunId: "nope",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).finalizeAutonomousFitJudgeReplay({
        claimToken: "nope",
        replayId: ids.replay,
        stopReason: null,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("fit judge replay repository: pin", () => {
  it("pins a brief under the claim and reads every outcome", async () => {
    const execute = executorReturning([{ outcome: "pinned" }]);
    await expect(
      doors(execute).pinAutonomousFitJudgeReplayBrief({
        briefId: ids.brief.toUpperCase(),
        claimToken: ids.claim,
        replayId: ids.replay,
      }),
    ).resolves.toEqual({ outcome: "pinned" });
    expect(valuesOf(execute)).toEqual([ids.replay, ids.claim, ids.brief]);
    expect(textOf(execute)).toContain(
      "private.pin_autonomous_sourcing_fit_judge_replay_brief",
    );
    for (const outcome of autonomousFitJudgeReplayPinOutcomes) {
      await expect(
        doors(
          executorReturning([{ outcome }]),
        ).pinAutonomousFitJudgeReplayBrief({
          briefId: ids.brief,
          claimToken: ids.claim,
          replayId: ids.replay,
        }),
      ).resolves.toEqual({ outcome });
    }
    for (const rows of [
      [{ outcome: "elsewhere" }],
      [{ extra: 1, outcome: "pinned" }],
      [{}],
      [],
    ]) {
      await expect(
        doors(executorReturning(rows)).pinAutonomousFitJudgeReplayBrief({
          briefId: ids.brief,
          claimToken: ids.claim,
          replayId: ids.replay,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

describe("fit judge replay repository: begin", () => {
  it("reads an admitted call with the engine's fit judge's own columns", async () => {
    const execute = executorReturning([admittedRow]);
    const result = await doors(execute).beginAutonomousFitJudgeReplayBatch({
      ...begin,
      claimToken: ids.claim.toUpperCase(),
      repairOfAiRunId: ids.run.toUpperCase(),
    });
    expect(result).toMatchObject({
      aiRunId: ids.run,
      attemptNumber: 1,
      batchClaimToken: ids.batchClaim,
      briefId: ids.brief,
      examples: [],
      learnings: ["Prefers fintech experience"],
      outcome: "admitted",
      projectionVersion: 2,
      turn: 1,
    });
    expect(valuesOf(execute)).toEqual([
      ids.replay,
      ids.claim,
      ids.batch,
      ids.run,
    ]);
    expect(textOf(execute)).toContain(
      "private.begin_autonomous_sourcing_fit_judge_replay_batch",
    );
    const noPersona = await doors(
      executorReturning([
        { ...admittedRow, personaJson: null, personaVersionId: null },
      ]),
    ).beginAutonomousFitJudgeReplayBatch(begin);
    expect(noPersona).toMatchObject({ persona: null, personaVersionId: null });
  });

  it("reads every refusal with null columns, and nothing else", async () => {
    for (const outcome of autonomousFitJudgeReplayBeginOutcomes.filter(
      (candidate) => candidate !== "admitted",
    )) {
      await expect(
        doors(
          executorReturning([nullRow(beginKeys, outcome)]),
        ).beginAutonomousFitJudgeReplayBatch(begin),
      ).resolves.toEqual({ outcome });
    }
    for (const rows of [
      [nullRow(beginKeys, "role_inactive")],
      [{ ...nullRow(beginKeys, "skipped"), resultId: ids.result }],
      [{ ...admittedRow, outcome: "elsewhere" }],
      [{ ...admittedRow, extra: 1 }],
      [
        {
          ...admittedRow,
          examplesJson: [{ outcome: "approved", profile: {} }],
        },
      ],
      [{ ...admittedRow, personaJson: null }],
      [{ ...admittedRow, briefJson: { schemaVersion: 1 } }],
      [{ ...admittedRow, attemptNumber: 3 }],
      [{ ...admittedRow, learningsVersionId: null }],
      [{ ...admittedRow, outputSchemaJson: "no" }],
      [{ ...admittedRow, aiRunId: "nope" }],
      [],
    ]) {
      await expect(
        doors(executorReturning(rows)).beginAutonomousFitJudgeReplayBatch(
          begin,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

const settleKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "notReachedCount",
  "batchStatus",
];
const judgedRow = {
  antiPatternHitKeys: ["anti_pattern:1"],
  confidence: "high",
  fitRank: 1,
  modelVerdict: "maybe",
  mustHaves: [{ basis: "inferred", key: "must_have:1", reading: "met" }],
  resultId: ids.result,
  status: "judged",
  turns: 2,
  verdict: "no",
} as const;
const settle = (fields: Record<string, unknown> = {}) => ({
  aiRunId: ids.run,
  batchClaimToken: ids.batchClaim,
  batchId: ids.batch,
  cost: { costMicroUsd: 12_345, status: "calculated" } as const,
  errorCode: null,
  inputTokenCount: 1000,
  kind: "answered",
  outputTokenCount: 500,
  repairRejections: null,
  row: judgedRow,
  ...fields,
});

describe("fit judge replay repository: settle", () => {
  it("sends exactly the keys the door reads for a judged answer, a cost and a repair", async () => {
    const execute = executorReturning([
      {
        batchStatus: "persisted",
        invalidCount: 0,
        judgedCount: 1,
        notReachedCount: 0,
        outcome: "settled",
      },
    ]);
    await expect(
      doors(execute).settleAutonomousFitJudgeReplayBatch(settle() as never),
    ).resolves.toEqual({
      batchStatus: "persisted",
      invalidCount: 0,
      judgedCount: 1,
      notReachedCount: 0,
      outcome: "settled",
    });
    const values = valuesOf(execute);
    expect(values.slice(0, 3)).toEqual([ids.batch, ids.batchClaim, ids.run]);
    expect(values[3]).toBe("answered");
    expect(JSON.parse(values[4] as string)).toEqual(judgedRow);
    expect(Object.keys(JSON.parse(values[4] as string)).sort()).toEqual([
      "antiPatternHitKeys",
      "confidence",
      "fitRank",
      "modelVerdict",
      "mustHaves",
      "resultId",
      "status",
      "turns",
      "verdict",
    ]);
    expect(values.slice(5)).toEqual([
      null,
      null,
      1000,
      500,
      12_345,
      "calculated",
    ]);
    expect(textOf(execute)).toContain(
      "private.settle_autonomous_sourcing_fit_judge_replay_batch",
    );
  });

  it("sends an invalid answer, a repair request and each failure in their own shape", async () => {
    const ok = [
      {
        batchStatus: "pending",
        invalidCount: 0,
        judgedCount: 0,
        notReachedCount: 0,
        outcome: "settled",
      },
    ];
    const invalid = executorReturning(ok);
    await doors(invalid).settleAutonomousFitJudgeReplayBatch(
      settle({
        row: {
          invalidReason: "nice_to_have_coverage",
          resultId: ids.result,
          status: "invalid",
          turns: 1,
        },
      }) as never,
    );
    expect(JSON.parse(valuesOf(invalid)[4] as string)).toEqual({
      invalidReason: "nice_to_have_coverage",
      resultId: ids.result,
      status: "invalid",
      turns: 1,
    });
    const repair = executorReturning(ok);
    await doors(repair).settleAutonomousFitJudgeReplayBatch(
      settle({
        kind: "repair_requested",
        repairRejections: [
          {
            code: "quote_not_on_profile",
            id: "m1",
            quote: 1,
            section: "must_have",
          },
        ],
        row: null,
      }) as never,
    );
    expect(valuesOf(repair)[4]).toBeNull();
    expect(JSON.parse(valuesOf(repair)[5] as string)).toEqual([
      {
        code: "quote_not_on_profile",
        id: "m1",
        quote: 1,
        section: "must_have",
      },
    ]);
    const failure = executorReturning(ok);
    await doors(failure).settleAutonomousFitJudgeReplayBatch(
      settle({
        cost: { status: "unknown" },
        errorCode: "provider_rate_limited",
        kind: "provider_failed",
        row: null,
      }) as never,
    );
    expect(valuesOf(failure).slice(3)).toEqual([
      "provider_failed",
      null,
      null,
      "provider_rate_limited",
      1000,
      500,
      null,
      "unknown",
    ]);
  });

  it("refuses a command the door would have to guess at, before any query", async () => {
    const execute = executorReturning([]);
    for (const command of [
      settle({ kind: "surprise" }),
      settle({ row: null }),
      settle({ kind: "provider_failed", errorCode: "provider_timeout" }),
      settle({ kind: "provider_failed", row: null, errorCode: null }),
      settle({
        kind: "judge_unavailable",
        row: null,
        errorCode: "provider_rate_limited",
      }),
      settle({ kind: "repair_requested", row: null }),
      settle({ kind: "repair_requested", row: null, repairRejections: [] }),
      settle({ row: { ...judgedRow, verdict: "great" } }),
      settle({ row: { ...judgedRow, turns: 3 } }),
      settle({ row: { ...judgedRow, turns: 0 } }),
      settle({ row: { ...judgedRow, fitRank: 21 } }),
      settle({
        row: {
          ...judgedRow,
          mustHaves: [{ basis: "guessed", key: "must_have:1", reading: "met" }],
        },
      }),
      settle({ row: { ...judgedRow, antiPatternHitKeys: [""] } }),
      settle({ row: { ...judgedRow, resultId: "nope" } }),
      settle({ row: { ...judgedRow, status: "pending" } }),
      settle({
        row: {
          invalidReason: "made_up",
          resultId: ids.result,
          status: "invalid",
          turns: 1,
        },
      }),
      settle({ aiRunId: "nope" }),
      settle({ inputTokenCount: -1 }),
      settle({ cost: { costMicroUsd: 1.5, status: "calculated" } }),
    ]) {
      await expect(
        doors(execute).settleAutonomousFitJudgeReplayBatch(command as never),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads every outcome and refuses a count that cannot be", async () => {
    for (const outcome of autonomousFitJudgeReplaySettleOutcomes) {
      const row =
        outcome === "settled" || outcome === "replayed"
          ? {
              batchStatus: "pending",
              invalidCount: 0,
              judgedCount: 1,
              notReachedCount: 0,
              outcome,
            }
          : nullRow(settleKeys, outcome);
      await expect(
        doors(executorReturning([row])).settleAutonomousFitJudgeReplayBatch(
          settle() as never,
        ),
      ).resolves.toMatchObject({ outcome });
    }
    for (const rows of [
      [
        {
          batchStatus: "claimed",
          invalidCount: 0,
          judgedCount: 1,
          notReachedCount: 0,
          outcome: "settled",
        },
      ],
      [
        {
          batchStatus: "pending",
          invalidCount: 2,
          judgedCount: 1,
          notReachedCount: 0,
          outcome: "settled",
        },
      ],
      [
        {
          batchStatus: "pending",
          invalidCount: 0,
          judgedCount: 1,
          notReachedCount: 0,
          outcome: "elsewhere",
        },
      ],
      [{ ...nullRow(settleKeys, "stale"), judgedCount: 1 }],
      [
        {
          batchStatus: "pending",
          extra: 1,
          invalidCount: 0,
          judgedCount: 1,
          notReachedCount: 0,
          outcome: "settled",
        },
      ],
      [],
    ]) {
      await expect(
        doors(executorReturning(rows)).settleAutonomousFitJudgeReplayBatch(
          settle() as never,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

const finalizeKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "skippedCount",
  "notReachedCount",
];

describe("fit judge replay repository: finalize", () => {
  it("finalizes with a stop reason and reads every outcome", async () => {
    const execute = executorReturning([
      {
        invalidCount: 1,
        judgedCount: 2,
        notReachedCount: 3,
        outcome: "finalized",
        skippedCount: 4,
      },
    ]);
    await expect(
      doors(execute).finalizeAutonomousFitJudgeReplay({
        claimToken: ids.claim,
        replayId: ids.replay,
        stopReason: "brief_not_ready",
      }),
    ).resolves.toEqual({
      invalidCount: 1,
      judgedCount: 2,
      notReachedCount: 3,
      outcome: "finalized",
      skippedCount: 4,
    });
    expect(valuesOf(execute)).toEqual([
      ids.replay,
      ids.claim,
      "brief_not_ready",
    ]);
    for (const outcome of autonomousFitJudgeReplayFinalizeOutcomes) {
      const row =
        outcome === "finalized" || outcome === "replayed"
          ? {
              invalidCount: 0,
              judgedCount: 0,
              notReachedCount: 0,
              outcome,
              skippedCount: 0,
            }
          : nullRow(finalizeKeys, outcome);
      await expect(
        doors(executorReturning([row])).finalizeAutonomousFitJudgeReplay({
          claimToken: ids.claim,
          replayId: ids.replay,
          stopReason: null,
        }),
      ).resolves.toMatchObject({ outcome });
    }
  });

  it("refuses a learning stop reason, an unknown outcome and an extra key", async () => {
    await expect(
      doors(executorReturning([])).finalizeAutonomousFitJudgeReplay({
        claimToken: ids.claim,
        replayId: ids.replay,
        stopReason: "learning_prompt_unavailable" as never,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    for (const rows of [
      [
        {
          invalidCount: 0,
          judgedCount: 0,
          notReachedCount: 0,
          outcome: "elsewhere",
          skippedCount: 0,
        },
      ],
      [
        {
          extra: 1,
          invalidCount: 0,
          judgedCount: 0,
          notReachedCount: 0,
          outcome: "finalized",
          skippedCount: 0,
        },
      ],
      [{ ...nullRow(finalizeKeys, "stale"), judgedCount: 1 }],
      [],
    ]) {
      await expect(
        doors(executorReturning(rows)).finalizeAutonomousFitJudgeReplay({
          claimToken: ids.claim,
          replayId: ids.replay,
          stopReason: null,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

describe("the worker database's fit judge replay doors", () => {
  it("refuse a web runtime, a closed database and answer for the worker", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () => database.claimAutonomousFitJudgeReplay(ids.replay),
      () =>
        database.pinAutonomousFitJudgeReplayBrief({
          briefId: ids.brief,
          claimToken: ids.claim,
          replayId: ids.replay,
        }),
      () => database.beginAutonomousFitJudgeReplayBatch(begin),
      () => database.settleAutonomousFitJudgeReplayBatch(settle() as never),
      () =>
        database.finalizeAutonomousFitJudgeReplay({
          claimToken: ids.claim,
          replayId: ids.replay,
          stopReason: null,
        }),
    ];
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(web)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([nullRow(claimKeys, "not_found")]);
    await expect(calls(worker)[0]!()).resolves.toEqual({
      outcome: "not_found",
    });
    prisma.query.mockResolvedValue([{ outcome: "stale" }]);
    await expect(calls(worker)[1]!()).resolves.toEqual({ outcome: "stale" });
    await worker.close();
    await expect(calls(worker)[0]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });
});
