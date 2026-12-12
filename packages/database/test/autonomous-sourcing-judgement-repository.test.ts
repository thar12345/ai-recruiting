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

import type { SettleAutonomousSourcingJudgementBatchCommand } from "@provena/application";
import {
  createAutonomousSourcingJudgementWorkerRepository,
  type AutonomousSourcingJudgementQueryExecutor,
} from "../src/autonomous-sourcing-judgement-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  batch: "44444444-4444-4444-8444-444444444444",
  batchToken: "66666666-6666-4666-8666-666666666666",
  claimToken: "22222222-2222-4222-8222-222222222222",
  cycle: "11111111-1111-4111-8111-111111111111",
  prompt: "77777777-7777-4777-8777-777777777777",
  result: "88888888-8888-4888-8888-888888888888",
  run: "99999999-9999-4999-8999-999999999999",
  version: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  snapshot: "55555555-5555-4555-8555-555555555555",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingJudgementQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingJudgementWorkerRepository(execute, error),
  };
}

const brainJson = {
  antiPatterns: [{ stableKey: "anti_pattern:1", text: "Hops jobs" }],
  locationRule: [{ text: "London" }],
  mustHaveKeys: ["must_have:1", "must_have:2"],
  mustHaves: [{ stableKey: "must_have:1", text: "Payments" }],
  niceToHaves: [],
  seniority: [{ text: "Staff" }],
  targetBackgrounds: [],
};
const admitted = {
  aiRunId: ids.run,
  attemptNumber: 1,
  batchClaimToken: ids.batchToken,
  examplesJson: [
    {
      judgeVerdict: "no",
      kind: "overrule",
      outcome: "approved",
      quickPicks: ["great_fit"],
    },
    { judgeVerdict: null, kind: "reject", outcome: "rejected", quickPicks: [] },
  ],
  learningsJson: ["Agency backgrounds are rejected.", "Founders are approved."],
  learningsVersionId: ids.version,
  model: "gpt-6-sol",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  projectionVersion: 1,
  promptTemplate: "template",
  promptVersionId: ids.prompt,
  reasoningEffort: "medium",
  roleBrainJson: brainJson,
  rowsJson: [
    {
      profileJson: { currentTitle: "Staff Engineer", schemaVersion: 5 },
      profileSnapshotId: ids.snapshot,
      resultId: ids.result,
    },
  ],
  seniorityBand: null,
};
const midToSenior = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 12,
  yearsMin: 4,
} as const;
const refusal = (outcome: string) => ({
  aiRunId: null,
  attemptNumber: null,
  batchClaimToken: null,
  examplesJson: null,
  learningsJson: null,
  learningsVersionId: null,
  model: null,
  outcome,
  outputSchemaJson: null,
  projectionVersion: null,
  promptTemplate: null,
  promptVersionId: null,
  reasoningEffort: null,
  roleBrainJson: null,
  rowsJson: null,
  seniorityBand: null,
});
const stage = {
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-20T10:11:00.000Z"),
  outcome: "claimed",
  pendingJson: [{ attemptCount: 0, batchId: ids.batch, batchIndex: 0 }],
};
const settledRow = {
  batchStatus: "queued",
  hiddenCount: 1,
  invalidCount: 1,
  judgedCount: 2,
  notJudgedCount: 0,
  outcome: "settled",
  queuedCount: 1,
};

const judgedRow = {
  antiPatternHits: [],
  mustHaveReadings: [
    {
      evidence: "Led payments",
      modelReading: "met",
      reading: "met",
      stableKey: "must_have:1",
    },
  ],
  modelVerdict: "strong",
  reason: "Leads payments.",
  resultId: ids.result,
  seniorityFit: null,
  seniorityLevel: null,
  status: "judged",
  verdict: "strong",
} as const;
const command: SettleAutonomousSourcingJudgementBatchCommand = {
  aiRunId: ids.run,
  batchClaimToken: ids.batchToken,
  batchId: ids.batch,
  cost: { costMicroUsd: 40_000, status: "calculated" },
  errorCode: null,
  inputTokenCount: 9_000,
  outcome: "answered",
  outputTokenCount: 1_500,
  rows: [
    judgedRow,
    {
      invalidReason: "missing_from_answer",
      resultId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "invalid",
    },
  ],
};

describe("autonomous sourcing judgement prompt gate", () => {
  it("reads the pinned prompt and the refusals", async () => {
    const pinned = repository([
      { outcome: "pinned", promptVersionId: ids.prompt },
    ]);
    expect(
      await pinned.port.pinAutonomousSourcingJudgementPrompt(ids.cycle),
    ).toEqual({
      outcome: "pinned",
      promptVersionId: ids.prompt,
    });
    expect(pinned.execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
    for (const outcome of ["unavailable", "stale", "not_found"] as const) {
      const { port } = repository([{ outcome, promptVersionId: null }]);
      expect(
        await port.pinAutonomousSourcingJudgementPrompt(ids.cycle),
      ).toEqual({
        outcome,
      });
    }
  });

  it("refuses a pin that is half-read, unknown or missing its version", async () => {
    for (const rows of [
      [{ outcome: "unavailable", promptVersionId: ids.prompt }],
      [{ outcome: "pinned", promptVersionId: null }],
      [{ outcome: "activated", promptVersionId: null }],
      [{ outcome: "pinned" }],
      [],
    ]) {
      await expect(
        repository(rows).port.pinAutonomousSourcingJudgementPrompt(ids.cycle),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("autonomous sourcing judgement stage claim", () => {
  it("reads the queued batches in order", async () => {
    const { execute, port } = repository([stage]);
    expect(await port.claimAutonomousSourcingJudgementStage(ids.cycle)).toEqual(
      {
        claimToken: ids.claimToken,
        leaseExpiresAt: "2026-11-20T10:11:00.000Z",
        outcome: "claimed",
        pending: [{ attemptCount: 0, batchId: ids.batch, batchIndex: 0 }],
      },
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
  });

  it("reads busy and the other refusals with nothing else set", async () => {
    const empty = { claimToken: null, leaseExpiresAt: null, pendingJson: null };
    expect(
      await repository([
        {
          ...empty,
          leaseExpiresAt: new Date("2026-11-20T10:11:00.000Z"),
          outcome: "busy",
        },
      ]).port.claimAutonomousSourcingJudgementStage(ids.cycle),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-20T10:11:00.000Z" });
    for (const outcome of [
      "stale",
      "not_found",
      "prompt_unavailable",
    ] as const) {
      expect(
        await repository([
          { ...empty, outcome },
        ]).port.claimAutonomousSourcingJudgementStage(ids.cycle),
      ).toEqual({ outcome });
    }
  });

  it("refuses a claim with an unknown outcome, extra data or a repeated batch", async () => {
    const empty = { claimToken: null, leaseExpiresAt: null, pendingJson: null };
    for (const rows of [
      [{ ...empty, outcome: "invalid_state" }],
      [{ ...empty, claimToken: ids.claimToken, outcome: "stale" }],
      [{ ...empty, outcome: "busy" }],
      [{ ...stage, extra: 1 }],
      [{ ...stage, pendingJson: [stage.pendingJson[0], stage.pendingJson[0]] }],
      [
        {
          ...stage,
          pendingJson: [{ ...stage.pendingJson[0], attemptCount: 2 }],
        },
      ],
      [
        {
          ...stage,
          pendingJson: [{ ...stage.pendingJson[0], batchId: "nope" }],
        },
      ],
      [{ ...stage, pendingJson: null }],
      [stage, stage],
    ]) {
      await expect(
        repository(rows).port.claimAutonomousSourcingJudgementStage(ids.cycle),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for an identifier that is not a UUID", async () => {
    const { execute, port } = repository([stage]);
    await expect(
      port.claimAutonomousSourcingJudgementStage("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("normalizes an upper-case identifier before the query", async () => {
    const { execute, port } = repository([stage]);
    await port.claimAutonomousSourcingJudgementStage(ids.cycle.toUpperCase());
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
  });
});

describe("autonomous sourcing judgement begin", () => {
  const begin = {
    batchId: ids.batch,
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
  };

  it("reads the admitted attempt with its prompt, Role Brain and profiles", async () => {
    const { execute, port } = repository([admitted]);
    expect(await port.beginAutonomousSourcingJudgementBatch(begin)).toEqual({
      aiRunId: ids.run,
      attemptNumber: 1,
      batchClaimToken: ids.batchToken,
      examples: [
        {
          judgeVerdict: "no",
          kind: "overrule",
          outcome: "approved",
          quickPicks: ["great_fit"],
        },
        {
          judgeVerdict: null,
          kind: "reject",
          outcome: "rejected",
          quickPicks: [],
        },
      ],
      jsonSchema: { type: "object" },
      learnings: ["Agency backgrounds are rejected.", "Founders are approved."],
      learningsVersionId: ids.version,
      model: "gpt-6-sol",
      outcome: "admitted",
      projectionVersion: 1,
      promptTemplate: "template",
      promptVersionId: ids.prompt,
      reasoningEffort: "medium",
      roleBrain: brainJson,
      rows: admitted.rowsJson,
      seniorityBand: null,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.cycle,
      ids.claimToken,
      ids.batch,
    ]);
  });

  it("calls the version-4 door, which returns the pinned learnings and the pinned band with the batch", async () => {
    const { execute, port } = repository([admitted]);
    await port.beginAutonomousSourcingJudgementBatch(begin);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.begin_autonomous_sourcing_judgement_batch_v4(",
    );
    expect(sql).not.toContain(
      "private.begin_autonomous_sourcing_judgement_batch_v3(",
    );
    expect(sql).not.toContain(
      "private.begin_autonomous_sourcing_judgement_batch(",
    );
    expect(sql).toContain('opened.seniority_band_json as "seniorityBand"');
    expect(sql).toContain("opened.learnings_version_id");
    expect(sql).toContain("opened.learnings_json");
    expect(sql).toContain("opened.examples_json");
  });

  it("reads the seniority band of the pinned version, frozen, and no band as null", async () => {
    const banded = await repository([
      { ...admitted, seniorityBand: midToSenior },
    ]).port.beginAutonomousSourcingJudgementBatch(begin);
    expect(banded).toMatchObject({
      outcome: "admitted",
      seniorityBand: midToSenior,
    });
    expect(
      banded.outcome === "admitted" && Object.isFrozen(banded.seniorityBand),
    ).toBe(true);
    await expect(
      repository([
        { ...admitted, seniorityBand: null },
      ]).port.beginAutonomousSourcingJudgementBatch(begin),
    ).resolves.toMatchObject({ outcome: "admitted", seniorityBand: null });
  });

  it("refuses a band the validator would refuse, a refusal that carries one and a row from the version-3 door", async () => {
    const band = (change: Record<string, unknown>) => [
      { ...admitted, seniorityBand: { ...midToSenior, ...change } },
    ];
    const fromVersionThree = Object.fromEntries(
      Object.entries(admitted).filter(([key]) => key !== "seniorityBand"),
    );
    for (const rows of [
      [{ ...refusal("stale"), seniorityBand: midToSenior }],
      [fromVersionThree],
      [{ ...admitted, seniorityBand: "mid to senior" }],
      [{ ...admitted, seniorityBand: [] }],
      [{ ...admitted, seniorityBand: { levelMin: "mid" } }],
      band({ note: "x" }),
      band({ levelMin: "staff" }),
      band({ levelMin: "senior", levelMax: "mid" }),
      band({ yearsMin: -1 }),
      band({ yearsMax: 51 }),
      band({ yearsMin: 13 }),
      band({ yearsMin: 3.5 }),
      band({ yearsMax: "12" }),
    ]) {
      await expect(
        repository(rows).port.beginAutonomousSourcingJudgementBatch(begin),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads a Role with no learnings as empty lists and no version", async () => {
    const none = {
      ...admitted,
      examplesJson: [],
      learningsJson: [],
      learningsVersionId: null,
    };
    expect(
      await repository([none]).port.beginAutonomousSourcingJudgementBatch(
        begin,
      ),
    ).toMatchObject({ examples: [], learnings: [], learningsVersionId: null });
  });

  it("reads every refusal with nothing else set", async () => {
    for (const outcome of [
      "invalid_request",
      "stale",
      "not_found",
      "already_settled",
      "busy",
      "role_inactive",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ] as const) {
      expect(
        await repository([
          refusal(outcome),
        ]).port.beginAutonomousSourcingJudgementBatch(begin),
      ).toEqual({ outcome });
    }
  });

  it("refuses a result the contract could not have produced", async () => {
    const bad = (change: Record<string, unknown>) => [
      { ...admitted, ...change },
    ];
    for (const rows of [
      [{ ...refusal("stale"), model: "gpt-6-sol" }],
      [refusal("not_enabled")],
      bad({ attemptNumber: 3 }),
      bad({ outputSchemaJson: [] }),
      bad({ reasoningEffort: "extreme" }),
      // The learnings payload: exact keys and closed sets, or the attempt fails closed.
      bad({ learningsJson: null }),
      bad({ examplesJson: "none" }),
      bad({ learningsVersionId: "not-a-uuid" }),
      bad({ learningsVersionId: null }),
      bad({ learningsJson: [""] }),
      bad({ learningsJson: [7] }),
      bad({ learningsJson: ["x".repeat(301)] }),
      bad({ learningsJson: Array.from({ length: 51 }, () => "A line.") }),
      bad({
        examplesJson: Array.from(
          { length: 51 },
          () => admitted.examplesJson[1],
        ),
      }),
      bad({
        examplesJson: [{ ...admitted.examplesJson[1], note: "Wrong stage" }],
      }),
      bad({
        examplesJson: [
          {
            judgeVerdict: null,
            kind: "reject",
            outcome: "rejected",
            quickPicks: [],
            profile: {},
          },
        ],
      }),
      bad({ examplesJson: [{ ...admitted.examplesJson[1], kind: "other" }] }),
      bad({
        examplesJson: [{ ...admitted.examplesJson[1], outcome: "maybe" }],
      }),
      bad({
        examplesJson: [{ ...admitted.examplesJson[1], judgeVerdict: "great" }],
      }),
      bad({
        examplesJson: [
          { ...admitted.examplesJson[1], quickPicks: ["other_pick"] },
        ],
      }),
      bad({ examplesJson: [{ kind: "reject", outcome: "rejected" }] }),
      bad({ rowsJson: [] }),
      bad({ rowsJson: Array.from({ length: 9 }, () => admitted.rowsJson[0]) }),
      bad({ rowsJson: [admitted.rowsJson[0], admitted.rowsJson[0]] }),
      bad({ rowsJson: [{ ...admitted.rowsJson[0], fullName: "Synthetic" }] }),
      // A market company's signals and score reach no judge input: a key beyond the three of a
      // row, the six sections of the Role Brain and the four of an example fails the attempt.
      bad({
        rowsJson: [{ ...admitted.rowsJson[0], marketSignalKinds: ["layoffs"] }],
      }),
      bad({ rowsJson: [{ ...admitted.rowsJson[0], opennessScore: 40 }] }),
      bad({ roleBrainJson: { ...brainJson, marketSignals: [] } }),
      bad({
        examplesJson: [{ ...admitted.examplesJson[1], opennessScore: 40 }],
      }),
      bad({ rowsJson: [{ ...admitted.rowsJson[0], profileJson: [] }] }),
      bad({ roleBrainJson: { ...brainJson, salary: [] } }),
      bad({ roleBrainJson: { ...brainJson, mustHaveKeys: ["must_have:2"] } }),
      bad({
        roleBrainJson: {
          ...brainJson,
          mustHaveKeys: ["must_have:1", "must_have:1"],
        },
      }),
      bad({
        roleBrainJson: {
          ...brainJson,
          mustHaves: Array.from({ length: 21 }, () => brainJson.mustHaves[0]),
        },
      }),
      bad({
        roleBrainJson: {
          ...brainJson,
          niceToHaves: [{ text: "x".repeat(1_001) }],
        },
      }),
      bad({ roleBrainJson: { ...brainJson, locationRule: [{ text: "" }] } }),
    ]) {
      await expect(
        repository(rows).port.beginAutonomousSourcingJudgementBatch(begin),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for an identifier that is not a UUID", async () => {
    const { execute, port } = repository([admitted]);
    for (const change of [
      { batchId: "nope" },
      { claimToken: "nope" },
      { cycleId: "nope" },
    ]) {
      await expect(
        port.beginAutonomousSourcingJudgementBatch({ ...begin, ...change }),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing judgement settle", () => {
  it("sends the rows as JSON with the calculated cost and reads the counts", async () => {
    const { execute, port } = repository([settledRow]);
    expect(await port.settleAutonomousSourcingJudgementBatch(command)).toEqual({
      batchStatus: "queued",
      hiddenCount: 1,
      invalidCount: 1,
      judgedCount: 2,
      notJudgedCount: 0,
      outcome: "settled",
      queuedCount: 1,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values.slice(0, 4)).toEqual([
      ids.batch,
      ids.batchToken,
      ids.run,
      "answered",
    ]);
    expect(JSON.parse(values[4] as string)).toEqual([
      { ...judgedRow, invalidReason: null },
      {
        antiPatternHits: null,
        invalidReason: "missing_from_answer",
        modelVerdict: null,
        mustHaveReadings: null,
        reason: null,
        resultId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        seniorityFit: null,
        seniorityLevel: null,
        status: "invalid",
        verdict: null,
      },
    ]);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.settle_autonomous_sourcing_judgement_batch_v2(",
    );
    expect(sql).not.toContain(
      "private.settle_autonomous_sourcing_judgement_batch(",
    );
    expect(values.slice(5)).toEqual([null, 9_000, 1_500, 40_000, "calculated"]);
  });

  it("sends the level and the fit of a judged row, with exact keys", async () => {
    const above = {
      ...judgedRow,
      seniorityFit: "above",
      seniorityLevel: "lead",
      verdict: "no",
    } as const;
    const byYears = {
      ...judgedRow,
      resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      seniorityFit: "unknown",
      seniorityLevel: null,
    } as const;
    const { execute, port } = repository([settledRow]);
    await port.settleAutonomousSourcingJudgementBatch({
      ...command,
      rows: [above, byYears],
    });
    const sent = JSON.parse(execute.mock.calls[0]![1 + 4] as string) as Record<
      string,
      unknown
    >[];
    expect(sent.map((row) => Object.keys(row).sort())).toEqual([
      [
        "antiPatternHits",
        "invalidReason",
        "modelVerdict",
        "mustHaveReadings",
        "reason",
        "resultId",
        "seniorityFit",
        "seniorityLevel",
        "status",
        "verdict",
      ],
      [
        "antiPatternHits",
        "invalidReason",
        "modelVerdict",
        "mustHaveReadings",
        "reason",
        "resultId",
        "seniorityFit",
        "seniorityLevel",
        "status",
        "verdict",
      ],
    ]);
    expect(sent.map((row) => [row.seniorityLevel, row.seniorityFit])).toEqual([
      ["lead", "above"],
      [null, "unknown"],
    ]);
  });

  it("sends no amount for an unpriced or unknown cost", async () => {
    for (const status of ["unpriced", "unknown"] as const) {
      const { execute, port } = repository([settledRow]);
      await port.settleAutonomousSourcingJudgementBatch({
        ...command,
        cost: { status },
      });
      expect(execute.mock.calls[0]!.slice(1).slice(-2)).toEqual([null, status]);
    }
  });

  it("sends a provider failure and an unavailable judge with their codes and no rows", async () => {
    const failure = repository([
      {
        ...settledRow,
        judgedCount: 0,
        hiddenCount: 0,
        invalidCount: 0,
        queuedCount: 0,
      },
    ]);
    await failure.port.settleAutonomousSourcingJudgementBatch({
      ...command,
      errorCode: "provider_rate_limited",
      outcome: "provider_failed",
      rows: null,
    });
    expect(failure.execute.mock.calls[0]!.slice(1).slice(3, 6)).toEqual([
      "provider_failed",
      null,
      "provider_rate_limited",
    ]);
    const unavailable = repository([settledRow]);
    await unavailable.port.settleAutonomousSourcingJudgementBatch({
      ...command,
      errorCode: "configuration_unavailable",
      outcome: "judge_unavailable",
      rows: null,
    });
    expect(unavailable.execute.mock.calls[0]!.slice(1).slice(3, 6)).toEqual([
      "judge_unavailable",
      null,
      "configuration_unavailable",
    ]);
  });

  it("reads a replay and the refusals", async () => {
    expect(
      await repository([
        { ...settledRow, outcome: "replayed" },
      ]).port.settleAutonomousSourcingJudgementBatch(command),
    ).toMatchObject({ outcome: "replayed" });
    const none = {
      batchStatus: null,
      hiddenCount: null,
      invalidCount: null,
      judgedCount: null,
      notJudgedCount: null,
      queuedCount: null,
    };
    for (const outcome of ["stale", "invalid_request", "not_found"] as const) {
      expect(
        await repository([
          { ...none, outcome },
        ]).port.settleAutonomousSourcingJudgementBatch(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses a settle result the door could not have produced", async () => {
    for (const rows of [
      [{ ...settledRow, outcome: "recorded" }],
      [{ ...settledRow, batchStatus: "done" }],
      [{ ...settledRow, judgedCount: 9 }],
      [{ ...settledRow, extra: 1 }],
      [{ ...settledRow, outcome: "stale" }],
    ]) {
      await expect(
        repository(rows).port.settleAutonomousSourcingJudgementBatch(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing the table's rules would refuse", async () => {
    const one = (row: unknown) => ({ ...command, rows: [row] }) as never;
    const reading = judgedRow.mustHaveReadings[0];
    for (const changed of [
      { ...command, outcome: "answered", rows: null },
      { ...command, outcome: "provider_failed", errorCode: null, rows: null },
      {
        ...command,
        outcome: "provider_failed",
        errorCode: "made_up",
        rows: null,
      },
      {
        ...command,
        outcome: "judge_unavailable",
        errorCode: "provider_rate_limited",
        rows: null,
      },
      { ...command, errorCode: "provider_unavailable" },
      { ...command, outcome: "made_up" },
      { ...command, inputTokenCount: -1 },
      { ...command, outputTokenCount: 2.5 },
      { ...command, cost: { costMicroUsd: -1, status: "calculated" } },
      { ...command, batchId: "nope" },
      { ...command, rows: Array.from({ length: 9 }, () => judgedRow) },
      { ...command, rows: [judgedRow, judgedRow] },
      one({ ...judgedRow, verdict: "great" }),
      one({ ...judgedRow, modelVerdict: "maybe" }),
      one({ ...judgedRow, reason: "One.\nTwo." }),
      one({ ...judgedRow, reason: "x".repeat(301) }),
      one({ ...judgedRow, reason: "" }),
      one({ ...judgedRow, mustHaveReadings: [] }),
      one({
        ...judgedRow,
        mustHaveReadings: [
          { ...reading, reading: "cant_tell", evidence: null },
        ],
      }),
      one({
        ...judgedRow,
        mustHaveReadings: [{ ...reading, modelReading: "cant_tell" }],
      }),
      one({ ...judgedRow, mustHaveReadings: [{ ...reading, evidence: null }] }),
      one({ ...judgedRow, mustHaveReadings: [{ ...reading, extra: 1 }] }),
      one({ ...judgedRow, mustHaveReadings: [reading, reading] }),
      one({
        ...judgedRow,
        mustHaveReadings: [{ ...reading, evidence: "x".repeat(301) }],
      }),
      one({
        ...judgedRow,
        antiPatternHits: [
          { evidence: "Beta Bank", stableKey: "anti_pattern:1" },
        ],
      }),
      one({
        ...judgedRow,
        antiPatternHits: [{ evidence: "", stableKey: "anti_pattern:1" }],
        verdict: "no",
      }),
      one({
        ...judgedRow,
        mustHaveReadings: [{ ...reading, reading: "not_met" }],
      }),
      one({
        resultId: ids.result,
        status: "invalid",
        invalidReason: "made_up",
      }),
      one({
        resultId: "nope",
        status: "invalid",
        invalidReason: "output_invalid",
      }),
      one({ resultId: ids.result, status: "pending" }),
      // The band caps a verdict at no on either side, so no other verdict is sent with a fit
      // outside it, and a level is always placed by a fit.
      one({ ...judgedRow, seniorityFit: "above", seniorityLevel: "lead" }),
      one({ ...judgedRow, seniorityFit: "below", seniorityLevel: "junior" }),
      one({ ...judgedRow, seniorityFit: "above" }),
      one({ ...judgedRow, seniorityFit: "below", verdict: "maybe" }),
      one({ ...judgedRow, seniorityFit: "within", seniorityLevel: "staff" }),
      one({ ...judgedRow, seniorityFit: "within", seniorityLevel: "" }),
      one({ ...judgedRow, seniorityFit: "unknown", seniorityLevel: "senior" }),
      one({ ...judgedRow, seniorityFit: null, seniorityLevel: "senior" }),
      one({ ...judgedRow, seniorityFit: "near" }),
      one({ ...judgedRow, seniorityFit: undefined }),
    ]) {
      const { execute, port } = repository([settledRow]);
      await expect(
        port.settleAutonomousSourcingJudgementBatch(changed as never),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("accepts no for a person outside the band whatever the model said, and any verdict inside it", async () => {
    const { port } = repository([settledRow]);
    for (const row of [
      {
        ...judgedRow,
        seniorityFit: "above",
        seniorityLevel: "executive",
        verdict: "no",
      },
      {
        ...judgedRow,
        seniorityFit: "below",
        seniorityLevel: null,
        verdict: "no",
      },
      { ...judgedRow, seniorityFit: "within", seniorityLevel: "mid" },
      { ...judgedRow, seniorityFit: "unknown", seniorityLevel: null },
      { ...judgedRow, seniorityFit: null, seniorityLevel: null },
    ] as const) {
      await expect(
        port.settleAutonomousSourcingJudgementBatch({
          ...command,
          rows: [row],
        }),
      ).resolves.toMatchObject({ outcome: "settled" });
    }
  });

  it("accepts a lowered verdict and a reading code turned into cant_tell", async () => {
    const lowered = {
      ...judgedRow,
      mustHaveReadings: [
        {
          evidence: null,
          modelReading: "met",
          reading: "cant_tell",
          stableKey: "must_have:1",
        },
      ],
      verdict: "maybe",
    } as const;
    const { port } = repository([settledRow]);
    await expect(
      port.settleAutonomousSourcingJudgementBatch({
        ...command,
        rows: [lowered],
      }),
    ).resolves.toMatchObject({ outcome: "settled" });
  });
});

describe("autonomous sourcing judgement runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const calls = (database: ReturnType<typeof createDatabase>) => [
    () => database.pinAutonomousSourcingJudgementPrompt(ids.cycle),
    () => database.claimAutonomousSourcingJudgementStage(ids.cycle),
    () =>
      database.beginAutonomousSourcingJudgementBatch({
        batchId: ids.batch,
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
      }),
    () => database.settleAutonomousSourcingJudgementBatch(command),
  ];

  it("keeps the judgement doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "web-readiness",
      "worker-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const call of calls(database)) {
        await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps every door unavailable on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    for (const call of calls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
