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
  autonomousSourcingFitJudgeBeginOutcomes,
  autonomousSourcingFitJudgeCloseOutcomes,
  autonomousSourcingFitJudgePinOutcomes,
  autonomousSourcingFitJudgePlanOutcomes,
  autonomousSourcingFitJudgeSettleOutcomes,
  autonomousSourcingFitJudgeStageOutcomes,
} from "@provena/domain";

import { createAutonomousSourcingFitJudgeRepository } from "../src/autonomous-sourcing/fit-judge-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  batch: id(1),
  brief: id(2),
  claim: id(3),
  cycle: id(4),
  persona: id(5),
  role: id(6),
  run: id(7),
  snapshot: id(8),
  result: id(9),
  repair: id(10),
  batchClaim: id(11),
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
  createAutonomousSourcingFitJudgeRepository(execute, createError);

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
const nullRow = (keys: readonly string[], outcome: string) =>
  Object.fromEntries(
    keys.map((key) => [key, key === "outcome" ? outcome : null]),
  );
const beginKeys = Object.keys(admittedRow);

describe("fit judge repository", () => {
  it("pins the prompt", async () => {
    const execute = executorReturning([
      { outcome: "pinned", promptVersionId: id(31) },
    ]);
    await expect(
      doors(execute).pinAutonomousSourcingFitJudgePrompt(
        ids.cycle.toUpperCase(),
      ),
    ).resolves.toEqual({
      outcome: "pinned",
      promptVersionId: id(31),
    });
    expect(valuesOf(execute)).toEqual([ids.cycle]);
    expect(textOf(execute)).toContain(
      "private.pin_autonomous_sourcing_fit_judge_prompt",
    );
    for (const outcome of autonomousSourcingFitJudgePinOutcomes) {
      const rows = [
        outcome === "pinned" || outcome === "replayed"
          ? { outcome, promptVersionId: id(31) }
          : { outcome, promptVersionId: null },
      ];
      await expect(
        doors(executorReturning(rows)).pinAutonomousSourcingFitJudgePrompt(
          ids.cycle,
        ),
      ).resolves.toMatchObject({ outcome });
    }
  });

  it("refuses an unknown pin outcome, an extra key and a pin on a refusal", async () => {
    for (const rows of [
      [{ outcome: "elsewhere", promptVersionId: null }],
      [{ outcome: "pinned", promptVersionId: id(31), extra: 1 }],
      [{ outcome: "unavailable", promptVersionId: id(31) }],
      [{ outcome: "pinned", promptVersionId: "not-a-uuid" }],
      [],
    ]) {
      await expect(
        doors(executorReturning(rows)).pinAutonomousSourcingFitJudgePrompt(
          ids.cycle,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a malformed identifier before any query", async () => {
    const execute = executorReturning([]);
    await expect(
      doors(execute).pinAutonomousSourcingFitJudgePrompt("nope"),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).loadAutonomousSourcingFitJudgeStage({
        claimToken: ids.claim,
        cycleId: "nope",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      doors(execute).planAutonomousSourcingFitJudgements({
        claimToken: ids.claim,
        cycleId: ids.cycle,
        resultIds: ["nope"],
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads the stage before the plan as candidates and after it as pending batches", async () => {
    const candidates = [
      {
        currentTitle: "Engineer",
        order: 1,
        resultId: ids.result,
        titles: ["Payments Engineer"],
      },
      {
        currentTitle: null,
        order: 2,
        resultId: id(40),
        titles: ["Payments Engineer"],
      },
    ];
    const execute = executorReturning([
      {
        candidatesJson: candidates,
        judgedLimit: 200,
        outcome: "loaded",
        pendingJson: [],
        planned: false,
      },
    ]);
    await expect(
      doors(execute).loadAutonomousSourcingFitJudgeStage({
        claimToken: ids.claim,
        cycleId: ids.cycle,
      }),
    ).resolves.toEqual({
      candidates,
      limit: 200,
      outcome: "loaded",
      pending: [],
      planned: false,
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim]);
    const pending = [
      {
        attemptCount: 1,
        batchId: ids.batch,
        batchIndex: 0,
        resultId: ids.result,
      },
    ];
    await expect(
      doors(
        executorReturning([
          {
            candidatesJson: [],
            judgedLimit: 5,
            outcome: "loaded",
            pendingJson: pending,
            planned: true,
          },
        ]),
      ).loadAutonomousSourcingFitJudgeStage({
        claimToken: ids.claim,
        cycleId: ids.cycle,
      }),
    ).resolves.toMatchObject({ limit: 5, pending, planned: true });
    for (const outcome of autonomousSourcingFitJudgeStageOutcomes.filter(
      (entry) => entry !== "loaded",
    )) {
      await expect(
        doors(
          executorReturning([
            {
              candidatesJson: null,
              judgedLimit: null,
              outcome,
              pendingJson: null,
              planned: null,
            },
          ]),
        ).loadAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
        }),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a stage that lists both candidates and batches, or anything malformed", async () => {
    const candidate = {
      currentTitle: null,
      order: 1,
      resultId: ids.result,
      titles: ["a"],
    };
    const pending = {
      attemptCount: 0,
      batchId: ids.batch,
      batchIndex: 0,
      resultId: ids.result,
    };
    const loaded = {
      candidatesJson: [],
      judgedLimit: 200,
      outcome: "loaded",
      pendingJson: [],
      planned: false,
    };
    for (const row of [
      { ...loaded, candidatesJson: [candidate], pendingJson: [pending] },
      { ...loaded, planned: true, candidatesJson: [candidate] },
      { ...loaded, planned: "yes" },
      { ...loaded, judgedLimit: 0 },
      { ...loaded, candidatesJson: [{ ...candidate, extra: 1 }] },
      { ...loaded, candidatesJson: [{ ...candidate, titles: [""] }] },
      { ...loaded, candidatesJson: [{ ...candidate, order: 0 }] },
      {
        ...loaded,
        planned: true,
        pendingJson: [{ ...pending, attemptCount: 2 }],
      },
      { ...loaded, outcome: "stale" },
      { ...loaded, outcome: "elsewhere" },
    ]) {
      await expect(
        doors(executorReturning([row])).loadAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("plans the listed results and reads the counts", async () => {
    const execute = executorReturning([
      { outcome: "planned", plannedCount: 2, waitingCount: 3 },
    ]);
    await expect(
      doors(execute).planAutonomousSourcingFitJudgements({
        claimToken: ids.claim,
        cycleId: ids.cycle,
        resultIds: [ids.result, id(40)],
      }),
    ).resolves.toEqual({
      outcome: "planned",
      plannedCount: 2,
      waitingCount: 3,
    });
    expect(valuesOf(execute)).toEqual([
      ids.cycle,
      ids.claim,
      [ids.result, id(40)],
    ]);
    for (const outcome of autonomousSourcingFitJudgePlanOutcomes.filter(
      (entry) => entry !== "planned" && entry !== "replayed",
    )) {
      await expect(
        doors(
          executorReturning([
            { outcome, plannedCount: null, waitingCount: null },
          ]),
        ).planAutonomousSourcingFitJudgements({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          resultIds: [],
        }),
      ).resolves.toEqual({ outcome });
    }
    await expect(
      doors(
        executorReturning([
          { outcome: "stale", plannedCount: 1, waitingCount: null },
        ]),
      ).planAutonomousSourcingFitJudgements({
        claimToken: ids.claim,
        cycleId: ids.cycle,
        resultIds: [],
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("admits a call and reads everything the door returns, exact keys only", async () => {
    const execute = executorReturning([admittedRow]);
    const result = await doors(execute).beginAutonomousSourcingFitJudgement({
      batchId: ids.batch,
      claimToken: ids.claim,
      cycleId: ids.cycle,
      repairOfAiRunId: null,
    });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim, ids.batch, null]);
    expect(result).toMatchObject({
      aiRunId: ids.run,
      attemptNumber: 1,
      batchClaimToken: ids.batchClaim,
      briefId: ids.brief,
      examples: [],
      learnings: ["Prefers fintech experience"],
      model: "gpt-6-sol",
      outcome: "admitted",
      persona,
      personaVersionId: ids.persona,
      projectionVersion: 2,
      reasoningEffort: "high",
      row: {
        profileJson: { currentTitle: "Engineer" },
        profileSnapshotId: ids.snapshot,
        resultId: ids.result,
      },
      seniorityBand: {
        levelMax: "senior",
        levelMin: "mid",
        yearsMax: 10,
        yearsMin: 3,
      },
      turn: 1,
    });
    expect((result as { brief: unknown }).brief).toEqual(brief);
    const repair = executorReturning([{ ...admittedRow, turn: 2 }]);
    await expect(
      doors(repair).beginAutonomousSourcingFitJudgement({
        batchId: ids.batch,
        claimToken: ids.claim,
        cycleId: ids.cycle,
        repairOfAiRunId: ids.repair,
      }),
    ).resolves.toMatchObject({ turn: 2 });
    expect(valuesOf(repair)).toEqual([
      ids.cycle,
      ids.claim,
      ids.batch,
      ids.repair,
    ]);
  });

  it("reads a result with no persona and a Role Brain version with no band", async () => {
    await expect(
      doors(
        executorReturning([
          {
            ...admittedRow,
            personaJson: null,
            personaVersionId: null,
            seniorityBandJson: null,
            learningsJson: [],
            learningsVersionId: null,
          },
        ]),
      ).beginAutonomousSourcingFitJudgement({
        batchId: ids.batch,
        claimToken: ids.claim,
        cycleId: ids.cycle,
        repairOfAiRunId: null,
      }),
    ).resolves.toMatchObject({
      persona: null,
      personaVersionId: null,
      seniorityBand: null,
      learnings: [],
    });
  });

  it("answers every refusal with its outcome alone and refuses a refusal that carries data", async () => {
    for (const outcome of autonomousSourcingFitJudgeBeginOutcomes.filter(
      (entry) => entry !== "admitted",
    )) {
      await expect(
        doors(
          executorReturning([nullRow(beginKeys, outcome)]),
        ).beginAutonomousSourcingFitJudgement({
          batchId: ids.batch,
          claimToken: ids.claim,
          cycleId: ids.cycle,
          repairOfAiRunId: null,
        }),
      ).resolves.toEqual({ outcome });
    }
    await expect(
      doors(
        executorReturning([
          { ...nullRow(beginKeys, "busy"), model: "gpt-6-sol" },
        ]),
      ).beginAutonomousSourcingFitJudgement({
        batchId: ids.batch,
        claimToken: ids.claim,
        cycleId: ids.cycle,
        repairOfAiRunId: null,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses an admitted call whose payload is not what the adapter was written for", async () => {
    for (const row of [
      { ...admittedRow, extra: 1 },
      { ...admittedRow, briefJson: { ...brief, schemaVersion: 2 } },
      { ...admittedRow, briefJson: "not a brief" },
      { ...admittedRow, personaJson: { ...persona, label: "A label" } },
      { ...admittedRow, personaJson: { ...persona, educationLevel: "wizard" } },
      {
        ...admittedRow,
        personaJson: { ...persona, experienceYears: { max: 1, min: 3 } },
      },
      { ...admittedRow, personaJson: null },
      { ...admittedRow, personaVersionId: null },
      { ...admittedRow, examplesJson: [{ outcome: "approved", profile: {} }] },
      { ...admittedRow, learningsJson: [1] },
      { ...admittedRow, learningsVersionId: null },
      { ...admittedRow, seniorityBandJson: { levelMax: "senior" } },
      { ...admittedRow, outputSchemaJson: "schema" },
      { ...admittedRow, profileJson: [] },
      { ...admittedRow, turn: 3 },
      { ...admittedRow, attemptNumber: 3 },
      { ...admittedRow, reasoningEffort: "extreme" },
      { ...admittedRow, model: "" },
      { ...admittedRow, resultId: "nope" },
    ]) {
      await expect(
        doors(executorReturning([row])).beginAutonomousSourcingFitJudgement({
          batchId: ids.batch,
          claimToken: ids.claim,
          cycleId: ids.cycle,
          repairOfAiRunId: null,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  const judgedRow = {
    antiPatternHits: [],
    confidence: "high",
    fitRank: 1,
    modelVerdict: "strong",
    mustHaves: [
      {
        basis: "inferred",
        inference: "Runs payments.",
        key: "must_have:1",
        modelReading: "met",
        quotes: ["Ran payments"],
        reading: "met",
      },
    ],
    niceToHaves: [
      {
        key: "nice_to_have:1",
        modelReading: "met",
        quotes: ["Maintainer"],
        reading: "met",
      },
    ],
    reason: "Shows payments work.",
    resultId: ids.result,
    seniorityFit: "within",
    seniorityLevel: "senior",
    status: "judged",
    stillToCheck: "Confirm notice.",
    turns: 1,
    verdict: "strong",
  } as const;
  const command = (fields: Record<string, unknown>) =>
    ({
      aiRunId: ids.run,
      batchClaimToken: ids.batchClaim,
      batchId: ids.batch,
      cost: { costMicroUsd: 90_000, status: "calculated" },
      errorCode: null,
      inputTokenCount: 1000,
      kind: "answered",
      outputTokenCount: 400,
      repairRejections: null,
      row: judgedRow,
      ...fields,
    }) as never;
  const settledRow = {
    batchStatus: "persisted",
    hiddenCount: 0,
    invalidCount: 0,
    judgedCount: 1,
    notJudgedCount: 0,
    outcome: "settled",
    queuedCount: 1,
  };

  it("settles an answered call with the row as exact json and the cost", async () => {
    const execute = executorReturning([settledRow]);
    await expect(
      doors(execute).settleAutonomousSourcingFitJudgement(command({})),
    ).resolves.toEqual({
      batchStatus: "persisted",
      hiddenCount: 0,
      invalidCount: 0,
      judgedCount: 1,
      notJudgedCount: 0,
      outcome: "settled",
      queuedCount: 1,
    });
    const values = valuesOf(execute);
    expect(values.slice(0, 4)).toEqual([
      ids.batch,
      ids.batchClaim,
      ids.run,
      "answered",
    ]);
    expect(JSON.parse(values[4] as string)).toEqual(judgedRow);
    expect(Object.keys(JSON.parse(values[4] as string)).sort()).toEqual(
      Object.keys(judgedRow).sort(),
    );
    expect(values.slice(5)).toEqual([
      null,
      null,
      1000,
      400,
      90_000,
      "calculated",
    ]);
    expect(textOf(execute)).toContain(
      "private.settle_autonomous_sourcing_fit_judgement(",
    );
  });

  it("settles a repair request with codes and ids only", async () => {
    const execute = executorReturning([
      { ...settledRow, batchStatus: "queued", judgedCount: 0, queuedCount: 0 },
    ]);
    await doors(execute).settleAutonomousSourcingFitJudgement(
      command({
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
      }),
    );
    const values = valuesOf(execute);
    expect(values[4]).toBeNull();
    expect(JSON.parse(values[5] as string)).toEqual([
      {
        code: "quote_not_on_profile",
        id: "m1",
        quote: 1,
        section: "must_have",
      },
    ]);
  });

  it("settles an invalid row and a failed call", async () => {
    const execute = executorReturning([
      {
        ...settledRow,
        batchStatus: "queued",
        invalidCount: 1,
        judgedCount: 0,
        queuedCount: 0,
      },
    ]);
    await doors(execute).settleAutonomousSourcingFitJudgement(
      command({
        row: {
          invalidReason: "protected_attribute",
          resultId: ids.result,
          status: "invalid",
          turns: 1,
        },
      }),
    );
    expect(JSON.parse(valuesOf(execute)[4] as string)).toEqual({
      invalidReason: "protected_attribute",
      resultId: ids.result,
      status: "invalid",
      turns: 1,
    });
    const failed = executorReturning([
      { ...settledRow, batchStatus: "queued", judgedCount: 0, queuedCount: 0 },
    ]);
    await doors(failed).settleAutonomousSourcingFitJudgement(
      command({
        cost: { status: "unknown" },
        errorCode: "provider_timeout",
        kind: "provider_failed",
        row: null,
      }),
    );
    expect(valuesOf(failed).slice(3)).toEqual([
      "provider_failed",
      null,
      null,
      "provider_timeout",
      1000,
      400,
      null,
      "unknown",
    ]);
  });

  it("refuses a command whose kind, row, rejections and error do not fit together", async () => {
    const execute = executorReturning([settledRow]);
    for (const bad of [
      { row: null },
      { kind: "provider_failed", errorCode: "provider_timeout" },
      { kind: "provider_failed", row: null, errorCode: null },
      { kind: "provider_failed", row: null, errorCode: "made_up" },
      {
        kind: "judge_unavailable",
        row: null,
        errorCode: "provider_rate_limited",
      },
      { kind: "repair_requested", row: null },
      { kind: "repair_requested", row: null, repairRejections: [] },
      {
        repairRejections: [
          {
            code: "quote_not_on_profile",
            id: "m1",
            quote: 1,
            section: "must_have",
          },
        ],
      },
      {
        kind: "repair_requested",
        row: null,
        repairRejections: [
          { code: "made_up", id: "m1", quote: 1, section: "must_have" },
        ],
      },
      {
        kind: "repair_requested",
        row: null,
        repairRejections: [
          { code: "missing_answer", id: "m1", quote: 4, section: "must_have" },
        ],
      },
      { kind: "bogus" },
      { errorCode: "provider_timeout" },
      { inputTokenCount: -1 },
      { cost: { status: "elsewhere" } },
      { batchId: "nope" },
      { row: { ...judgedRow, verdict: "great" } },
      {
        row: {
          ...judgedRow,
          mustHaves: [
            { ...judgedRow.mustHaves[0], quotes: ["a", "b", "c", "d"] },
          ],
        },
      },
      { row: { ...judgedRow, turns: 3 } },
      { row: { ...judgedRow, seniorityLevel: "wizard" } },
      {
        row: {
          status: "invalid",
          resultId: ids.result,
          invalidReason: "made_up",
          turns: 1,
        },
      },
    ]) {
      await expect(
        doors(execute).settleAutonomousSourcingFitJudgement(command(bad)),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("never sends a key the settle door does not read", async () => {
    const execute = executorReturning([settledRow]);
    await doors(execute).settleAutonomousSourcingFitJudgement(
      command({ row: { ...judgedRow, profileText: "leak", extra: 1 } }),
    );
    expect(JSON.parse(valuesOf(execute)[4] as string)).not.toHaveProperty(
      "extra",
    );
    expect(valuesOf(execute)[4]).not.toContain("leak");
  });

  it("reads every settle outcome and refuses inconsistent counts", async () => {
    for (const outcome of autonomousSourcingFitJudgeSettleOutcomes.filter(
      (entry) => entry !== "settled" && entry !== "replayed",
    )) {
      await expect(
        doors(
          executorReturning([
            nullRow(
              [
                "outcome",
                "judgedCount",
                "queuedCount",
                "hiddenCount",
                "invalidCount",
                "notJudgedCount",
                "batchStatus",
              ],
              outcome,
            ),
          ]),
        ).settleAutonomousSourcingFitJudgement(command({})),
      ).resolves.toEqual({ outcome });
    }
    await expect(
      doors(
        executorReturning([{ ...settledRow, outcome: "replayed" }]),
      ).settleAutonomousSourcingFitJudgement(command({})),
    ).resolves.toMatchObject({ outcome: "replayed" });
    for (const row of [
      { ...settledRow, queuedCount: 0 },
      { ...settledRow, judgedCount: 2 },
      { ...settledRow, batchStatus: "done" },
      { ...settledRow, extra: 1 },
      { ...settledRow, outcome: "elsewhere" },
      { ...nullRow(Object.keys(settledRow), "stale"), judgedCount: 0 },
    ]) {
      await expect(
        doors(executorReturning([row])).settleAutonomousSourcingFitJudgement(
          command({}),
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("closes the stage and reads the count", async () => {
    const execute = executorReturning([
      { notReachedCount: 3, outcome: "closed" },
    ]);
    await expect(
      doors(execute).closeAutonomousSourcingFitJudgeStage({
        claimToken: ids.claim,
        cycleId: ids.cycle,
      }),
    ).resolves.toEqual({ notReachedCount: 3, outcome: "closed" });
    expect(valuesOf(execute)).toEqual([ids.cycle, ids.claim]);
    await expect(
      doors(
        executorReturning([{ notReachedCount: 0, outcome: "replayed" }]),
      ).closeAutonomousSourcingFitJudgeStage({
        claimToken: ids.claim,
        cycleId: ids.cycle,
      }),
    ).resolves.toEqual({ notReachedCount: 0, outcome: "replayed" });
    for (const outcome of autonomousSourcingFitJudgeCloseOutcomes.filter(
      (entry) => entry !== "closed" && entry !== "replayed",
    )) {
      await expect(
        doors(
          executorReturning([{ notReachedCount: null, outcome }]),
        ).closeAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
        }),
      ).resolves.toEqual({ outcome });
    }
    for (const row of [
      { notReachedCount: 0, outcome: "closed" },
      { notReachedCount: 2, outcome: "replayed" },
      { notReachedCount: 1, outcome: "stale" },
      { notReachedCount: 1, outcome: "elsewhere" },
    ]) {
      await expect(
        doors(executorReturning([row])).closeAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
        }),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

describe("the examples door", () => {
  const command = {
    aiRunId: ids.run.toUpperCase(),
    batchClaimToken: ids.batchClaim.toUpperCase(),
    batchId: ids.batch.toUpperCase(),
  };
  const example = (change: Record<string, unknown> = {}) => ({
    outcome: "rejected",
    profileJson: { headline: "Payments lead", profileText: "Led a team." },
    rejectReasons: ["wrong_level", "location"],
    ...change,
  });

  it("reads the decisions the judge may learn from, as outcome, reasons and profile, and sends normalized ids", async () => {
    const execute = executorReturning([
      {
        examplesJson: [
          example(),
          example({ outcome: "approved", rejectReasons: [] }),
        ],
        outcome: "loaded",
      },
    ]);
    await expect(
      doors(execute).loadAutonomousSourcingFitJudgeExamples(command),
    ).resolves.toEqual({
      examples: [
        {
          outcome: "rejected",
          profileJson: {
            headline: "Payments lead",
            profileText: "Led a team.",
          },
          rejectReasons: ["wrong_level", "location"],
        },
        {
          outcome: "approved",
          profileJson: {
            headline: "Payments lead",
            profileText: "Led a team.",
          },
          rejectReasons: [],
        },
      ],
      outcome: "loaded",
    });
    expect(textOf(execute)).toContain(
      "from private.load_autonomous_sourcing_fit_judge_examples(",
    );
    expect(valuesOf(execute)).toEqual([ids.batch, ids.batchClaim, ids.run]);
  });

  it("reads none, and every refusal as its outcome alone", async () => {
    await expect(
      doors(
        executorReturning([{ examplesJson: [], outcome: "loaded" }]),
      ).loadAutonomousSourcingFitJudgeExamples(command),
    ).resolves.toEqual({ examples: [], outcome: "loaded" });
    for (const outcome of ["stale", "not_found", "invalid_request"] as const) {
      await expect(
        doors(
          executorReturning([{ examplesJson: null, outcome }]),
        ).loadAutonomousSourcingFitJudgeExamples(command),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses an answer that is not exactly what the door gives", async () => {
    const loaded = (examples: unknown) => ({
      examplesJson: examples,
      outcome: "loaded",
    });
    for (const row of [
      { examplesJson: [], outcome: "elsewhere" },
      { examplesJson: [example()], outcome: "stale" },
      { examplesJson: [], outcome: "not_found" },
      { examplesJson: null, outcome: "loaded" },
      loaded("none"),
      loaded([example({ note: "A Member's note" })]),
      loaded([example({ outcome: "maybe" })]),
      loaded([
        example({ outcome: "approved", rejectReasons: ["wrong_level"] }),
      ]),
      loaded([example({ rejectReasons: ["made_up"] })]),
      loaded([example({ rejectReasons: ["wrong_level", "wrong_level"] })]),
      loaded([example({ rejectReasons: "wrong_level" })]),
      loaded([example({ profileJson: "text" })]),
      loaded([example({ profileJson: null })]),
      loaded([example({ profileJson: [] })]),
      loaded(Array.from({ length: 51 }, () => example())),
      { ...loaded([]), extra: 1 },
    ]) {
      await expect(
        doors(executorReturning([row])).loadAutonomousSourcingFitJudgeExamples(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      doors(executorReturning([])).loadAutonomousSourcingFitJudgeExamples(
        command,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    for (const bad of [
      { ...command, batchId: "nope" },
      { ...command, batchClaimToken: "nope" },
      { ...command, aiRunId: "nope" },
    ]) {
      const execute = executorReturning([]);
      await expect(
        doors(execute).loadAutonomousSourcingFitJudgeExamples(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("is served to the worker runtime only", async () => {
    prisma.query.mockReset();
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingFitJudgeExamples(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([{ examplesJson: null, outcome: "stale" }]);
    await expect(
      worker.loadAutonomousSourcingFitJudgeExamples(command),
    ).resolves.toEqual({ outcome: "stale" });
    await worker.close();
    await expect(
      worker.loadAutonomousSourcingFitJudgeExamples(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});

describe("the client's fit judge doors", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the six doors to the worker runtime only", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () => database.pinAutonomousSourcingFitJudgePrompt(ids.cycle),
      () =>
        database.loadAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
        }),
      () =>
        database.planAutonomousSourcingFitJudgements({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          resultIds: [],
        }),
      () =>
        database.beginAutonomousSourcingFitJudgement({
          batchId: ids.batch,
          claimToken: ids.claim,
          cycleId: ids.cycle,
          repairOfAiRunId: null,
        }),
      () =>
        database.settleAutonomousSourcingFitJudgement({
          aiRunId: ids.run,
          batchClaimToken: ids.batchClaim,
          batchId: ids.batch,
          cost: { status: "unknown" },
          errorCode: "provider_timeout",
          inputTokenCount: 1,
          kind: "provider_failed",
          outputTokenCount: 1,
          repairRejections: null,
          row: null,
        } as never),
      () =>
        database.closeAutonomousSourcingFitJudgeStage({
          claimToken: ids.claim,
          cycleId: ids.cycle,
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
    prisma.query.mockResolvedValue([
      { outcome: "not_found", promptVersionId: null },
    ]);
    await expect(calls(worker)[0]!()).resolves.toEqual({
      outcome: "not_found",
    });
    prisma.query.mockResolvedValue([
      { notReachedCount: null, outcome: "stale" },
    ]);
    await expect(calls(worker)[5]!()).resolves.toEqual({ outcome: "stale" });
    await worker.close();
    await expect(calls(worker)[0]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });
});
