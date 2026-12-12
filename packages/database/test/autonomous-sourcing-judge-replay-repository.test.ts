import { describe, expect, it, vi } from "vitest";

import type {
  AutonomousJudgeReplaySettleRow,
  CompleteAutonomousJudgeReplayLearningCommand,
  RecordAutonomousJudgeReplayLearningAttemptCommand,
  SettleAutonomousJudgeReplayBatchCommand,
} from "@provena/application";
import {
  createAutonomousJudgeReplayWorkerRepository,
  type AutonomousJudgeReplayQueryExecutor,
} from "../src/autonomous-sourcing-judge-replay-repository.ts";

const ids = {
  batch: "44444444-4444-4444-8444-444444444444",
  batchToken: "66666666-6666-4666-8666-666666666666",
  claimToken: "22222222-2222-4222-8222-222222222222",
  prompt: "77777777-7777-4777-8777-777777777777",
  replay: "11111111-1111-4111-8111-111111111111",
  result: "88888888-8888-4888-8888-888888888888",
  run: "99999999-9999-4999-8999-999999999999",
  snapshot: "55555555-5555-4555-8555-555555555555",
  version: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousJudgeReplayQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousJudgeReplayWorkerRepository(execute, error),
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
  ],
  learningsJson: ["Founders are approved."],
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
const claimed = {
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-25T10:11:00.000Z"),
  outcome: "claimed",
  pendingJson: [{ attemptCount: 0, batchId: ids.batch, batchIndex: 0 }],
};
const emptyClaim = {
  claimToken: null,
  leaseExpiresAt: null,
  pendingJson: null,
};

const judgedRow: AutonomousJudgeReplaySettleRow = {
  antiPatternKeys: [],
  modelVerdict: "maybe",
  readings: [
    { reading: "met", stableKey: "must_have:1" },
    { reading: "cant_tell", stableKey: "must_have:2" },
  ],
  resultId: ids.result,
  status: "judged",
  verdict: "maybe",
};
const command: SettleAutonomousJudgeReplayBatchCommand = {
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
      resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      status: "invalid",
    },
  ],
};
const settled = {
  batchStatus: "persisted",
  invalidCount: 1,
  judgedCount: 1,
  notReachedCount: 0,
  outcome: "settled",
};

describe("autonomous judge replay claim", () => {
  it("reads the pending batches in order and passes the replay id", async () => {
    const { execute, port } = repository([claimed]);
    expect(await port.claimAutonomousJudgeReplay(ids.replay)).toEqual({
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-25T10:11:00.000Z",
      outcome: "claimed",
      pending: [{ attemptCount: 0, batchId: ids.batch, batchIndex: 0 }],
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.replay]);
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.claim_autonomous_sourcing_judge_replay(",
    );
  });

  it("reads busy and the other refusals with nothing else set", async () => {
    expect(
      await repository([
        {
          ...emptyClaim,
          leaseExpiresAt: new Date("2026-11-25T10:11:00.000Z"),
          outcome: "busy",
        },
      ]).port.claimAutonomousJudgeReplay(ids.replay),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-25T10:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await repository([
          { ...emptyClaim, outcome },
        ]).port.claimAutonomousJudgeReplay(ids.replay),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, extra data, a repeated batch, a missing key or a second row", async () => {
    for (const rows of [
      [{ ...emptyClaim, outcome: "prompt_unavailable" }],
      [{ ...emptyClaim, claimToken: ids.claimToken, outcome: "stale" }],
      [{ ...emptyClaim, outcome: "busy" }],
      [{ ...claimed, extra: 1 }],
      [{ claimToken: ids.claimToken, outcome: "claimed" }],
      [
        {
          ...claimed,
          pendingJson: [claimed.pendingJson[0], claimed.pendingJson[0]],
        },
      ],
      [
        {
          ...claimed,
          pendingJson: [{ ...claimed.pendingJson[0], attemptCount: 2 }],
        },
      ],
      [
        {
          ...claimed,
          pendingJson: [{ ...claimed.pendingJson[0], batchId: "nope" }],
        },
      ],
      [
        {
          ...claimed,
          pendingJson: [{ ...claimed.pendingJson[0], extra: true }],
        },
      ],
      [{ ...claimed, pendingJson: null }],
      [claimed, claimed],
      [],
    ]) {
      await expect(
        repository(rows).port.claimAutonomousJudgeReplay(ids.replay),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for an identifier that is not a UUID, and lowercases one that is", async () => {
    const bad = repository([claimed]);
    await expect(
      bad.port.claimAutonomousJudgeReplay("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(bad.execute).not.toHaveBeenCalled();
    const upper = repository([claimed]);
    await upper.port.claimAutonomousJudgeReplay(ids.replay.toUpperCase());
    expect(upper.execute.mock.calls[0]?.slice(1)).toEqual([ids.replay]);
  });

  it("reports a database that fails as the factory's error", async () => {
    const execute = vi
      .fn<AutonomousJudgeReplayQueryExecutor>()
      .mockRejectedValue(new Error("secret detail"));
    await expect(
      createAutonomousJudgeReplayWorkerRepository(
        execute,
        error,
      ).claimAutonomousJudgeReplay(ids.replay),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous judge replay begin", () => {
  const begin = {
    batchId: ids.batch,
    claimToken: ids.claimToken,
    replayId: ids.replay,
  };

  it("reads the admitted attempt with its prompt, Role Brain, learnings and profiles", async () => {
    const { execute, port } = repository([admitted]);
    expect(await port.beginAutonomousJudgeReplayBatch(begin)).toEqual({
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
      ],
      jsonSchema: { type: "object" },
      learnings: ["Founders are approved."],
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
      ids.replay,
      ids.claimToken,
      ids.batch,
    ]);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.begin_autonomous_sourcing_judge_replay_batch_v2(",
    );
    expect(sql).not.toContain(
      "private.begin_autonomous_sourcing_judge_replay_batch(",
    );
    expect(sql).toContain('opened.seniority_band_json as "seniorityBand"');
    expect(sql).not.toContain("begin_autonomous_sourcing_judgement_batch");
  });

  it("reads the seniority band of the batch's Role Brain version, frozen, and no band as null", async () => {
    const banded = await repository([
      { ...admitted, seniorityBand: midToSenior },
    ]).port.beginAutonomousJudgeReplayBatch(begin);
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
      ]).port.beginAutonomousJudgeReplayBatch(begin),
    ).resolves.toMatchObject({ outcome: "admitted", seniorityBand: null });
  });

  it("refuses a band the validator would refuse, a refusal that carries one and a row from the version-1 door", async () => {
    const band = (change: Record<string, unknown>) => [
      { ...admitted, seniorityBand: { ...midToSenior, ...change } },
    ];
    const fromVersionOne = Object.fromEntries(
      Object.entries(admitted).filter(([key]) => key !== "seniorityBand"),
    );
    for (const rows of [
      [{ ...refusal("stale"), seniorityBand: midToSenior }],
      [fromVersionOne],
      [{ ...admitted, seniorityBand: "mid to senior" }],
      [{ ...admitted, seniorityBand: { levelMin: "mid" } }],
      band({ note: "x" }),
      band({ levelMax: "staff" }),
      band({ levelMin: "senior", levelMax: "mid" }),
      band({ yearsMax: 51 }),
      band({ yearsMin: 13 }),
    ]) {
      await expect(
        repository(rows).port.beginAutonomousJudgeReplayBatch(begin),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads a result judged without learnings as empty lists and no version", async () => {
    expect(
      await repository([
        {
          ...admitted,
          examplesJson: [],
          learningsJson: [],
          learningsVersionId: null,
        },
      ]).port.beginAutonomousJudgeReplayBatch(begin),
    ).toMatchObject({ examples: [], learnings: [], learningsVersionId: null });
  });

  it("reads every refusal with nothing else set", async () => {
    for (const outcome of [
      "invalid_request",
      "stale",
      "not_found",
      "already_settled",
      "busy",
      "prompt_unavailable",
      "cost_cap_reached",
    ] as const) {
      expect(
        await repository([
          refusal(outcome),
        ]).port.beginAutonomousJudgeReplayBatch(begin),
      ).toEqual({ outcome });
    }
  });

  it("refuses a result the contract could not have produced", async () => {
    const bad = (change: Record<string, unknown>) => [
      { ...admitted, ...change },
    ];
    const withoutKey = Object.fromEntries(
      Object.entries(admitted).filter(([key]) => key !== "aiRunId"),
    );
    for (const rows of [
      [{ ...refusal("stale"), model: "gpt-6-sol" }],
      [refusal("role_inactive")],
      [refusal("monthly_cap_reached")],
      [withoutKey],
      bad({ attemptNumber: 3 }),
      bad({ outputSchemaJson: [] }),
      bad({ reasoningEffort: "extreme" }),
      bad({ learningsJson: null }),
      bad({ examplesJson: "none" }),
      bad({ learningsVersionId: "not-a-uuid" }),
      bad({ learningsVersionId: null }),
      bad({ learningsJson: [""] }),
      bad({ learningsJson: ["x".repeat(301)] }),
      bad({
        examplesJson: [{ ...admitted.examplesJson[0], note: "Wrong stage" }],
      }),
      bad({ examplesJson: [{ ...admitted.examplesJson[0], kind: "other" }] }),
      bad({ rowsJson: [] }),
      bad({ rowsJson: Array.from({ length: 9 }, () => admitted.rowsJson[0]) }),
      bad({ rowsJson: [{ ...admitted.rowsJson[0], extra: 1 }] }),
      bad({ roleBrainJson: { ...brainJson, extra: [] } }),
      bad({ roleBrainJson: { ...brainJson, mustHaveKeys: ["a", "a"] } }),
      [admitted, admitted],
      [],
    ]) {
      await expect(
        repository(rows).port.beginAutonomousJudgeReplayBatch(begin),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for an identifier that is not a UUID", async () => {
    for (const change of [
      { replayId: "x" },
      { claimToken: "x" },
      { batchId: "x" },
    ]) {
      const { execute, port } = repository([admitted]);
      await expect(
        port.beginAutonomousJudgeReplayBatch({ ...begin, ...change }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("autonomous judge replay settle", () => {
  it("sends the readings and verdicts as the door's exact row keys, and never evidence or a reason", async () => {
    const { execute, port } = repository([settled]);
    expect(await port.settleAutonomousJudgeReplayBatch(command)).toEqual({
      batchStatus: "persisted",
      invalidCount: 1,
      judgedCount: 1,
      notReachedCount: 0,
      outcome: "settled",
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values.slice(0, 4)).toEqual([
      ids.batch,
      ids.batchToken,
      ids.run,
      "answered",
    ]);
    expect(JSON.parse(values[4] as string)).toEqual([
      {
        antiPatternKeys: [],
        invalidReason: null,
        modelVerdict: "maybe",
        readings: [
          { reading: "met", stableKey: "must_have:1" },
          { reading: "cant_tell", stableKey: "must_have:2" },
        ],
        resultId: ids.result,
        status: "judged",
        verdict: "maybe",
      },
      {
        antiPatternKeys: null,
        invalidReason: "missing_from_answer",
        modelVerdict: null,
        readings: null,
        resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        status: "invalid",
        verdict: null,
      },
    ]);
    expect(values.slice(5)).toEqual([null, 9_000, 1_500, 40_000, "calculated"]);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.settle_autonomous_sourcing_judge_replay_batch(",
    );
    expect(String(values[4])).not.toMatch(/evidence|reason|modelReading/u);
  });

  it("sends a provider failure with its code and no rows, and an unpriced cost as null", async () => {
    const { execute, port } = repository([
      { ...settled, batchStatus: "pending", invalidCount: 0, judgedCount: 0 },
    ]);
    await port.settleAutonomousJudgeReplayBatch({
      ...command,
      cost: { status: "unknown" },
      errorCode: "provider_rate_limited",
      outcome: "provider_failed",
      rows: null,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.batch,
      ids.batchToken,
      ids.run,
      "provider_failed",
      null,
      "provider_rate_limited",
      9_000,
      1_500,
      null,
      "unknown",
    ]);
  });

  it("reads replayed and every refusal with nothing else set", async () => {
    expect(
      await repository([
        { ...settled, outcome: "replayed" },
      ]).port.settleAutonomousJudgeReplayBatch(command),
    ).toMatchObject({ outcome: "replayed" });
    for (const outcome of ["stale", "invalid_request", "not_found"] as const) {
      expect(
        await repository([
          {
            batchStatus: null,
            invalidCount: null,
            judgedCount: null,
            notReachedCount: null,
            outcome,
          },
        ]).port.settleAutonomousJudgeReplayBatch(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses a settle result with a missing key, an unknown value, a count out of range or data on a refusal", async () => {
    for (const rows of [
      [{ ...settled, extra: 1 }],
      [{ outcome: "settled" }],
      [{ ...settled, outcome: "done" }],
      [{ ...settled, batchStatus: "claimed" }],
      [{ ...settled, judgedCount: 9 }],
      [{ ...settled, invalidCount: -1 }],
      [{ ...settled, outcome: "stale" }],
      [settled, settled],
      [],
    ]) {
      await expect(
        repository(rows).port.settleAutonomousJudgeReplayBatch(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses every command the table would refuse, without a query", async () => {
    const change = (
      patch: Partial<SettleAutonomousJudgeReplayBatchCommand>,
    ) => ({ ...command, ...patch });
    const row = (patch: Record<string, unknown>) =>
      ({ ...judgedRow, ...patch }) as unknown as AutonomousJudgeReplaySettleRow;
    const withRow = (patch: Record<string, unknown>) =>
      change({ rows: [row(patch)] });
    for (const bad of [
      change({ batchId: "x" }),
      change({ batchClaimToken: "x" }),
      change({ aiRunId: "x" }),
      change({ outcome: "done" as never }),
      change({ rows: null }),
      change({ errorCode: "provider_rate_limited" }),
      change({ outcome: "provider_failed", errorCode: null, rows: null }),
      change({
        outcome: "provider_failed",
        errorCode: "made_up" as never,
        rows: null,
      }),
      change({
        outcome: "judge_unavailable",
        errorCode: "provider_rate_limited",
        rows: null,
      }),
      change({ inputTokenCount: -1 }),
      change({ outputTokenCount: 1.5 }),
      change({ cost: { costMicroUsd: -1, status: "calculated" } }),
      change({ cost: { costMicroUsd: 1, status: "guessed" as never } }),
      change({ rows: Array.from({ length: 9 }, () => judgedRow) }),
      change({ rows: [judgedRow, judgedRow] }),
      withRow({ evidence: "Led payments" }),
      withRow({ reason: "Leads payments." }),
      withRow({ status: "pending" }),
      withRow({ modelVerdict: "great" }),
      withRow({ verdict: "strong" }),
      withRow({ modelVerdict: "no", verdict: "maybe" }),
      withRow({ readings: [{ reading: "not_met", stableKey: "must_have:1" }] }),
      withRow({
        readings: [
          { reading: "met", stableKey: "a" },
          { reading: "met", stableKey: "a" },
        ],
      }),
      withRow({
        readings: [{ reading: "met", stableKey: "a", evidence: "x" }],
      }),
      withRow({ readings: [{ reading: "fine", stableKey: "a" }] }),
      withRow({ readings: [{ reading: "met", stableKey: "" }] }),
      withRow({ readings: [{ reading: "met", stableKey: "k".repeat(201) }] }),
      withRow({ antiPatternKeys: ["anti_pattern:1"] }),
      withRow({
        antiPatternKeys: ["a", "a"],
        modelVerdict: "no",
        verdict: "no",
      }),
      withRow({
        antiPatternKeys: [{ stableKey: "a", evidence: "x" }],
        modelVerdict: "no",
        verdict: "no",
      }),
      withRow({ modelVerdict: "strong", verdict: "strong" }),
      change({
        rows: [
          {
            invalidReason: "made_up",
            resultId: ids.result,
            status: "invalid",
          } as never,
        ],
      }),
      change({
        rows: [
          {
            invalidReason: "output_invalid",
            reason: "x",
            resultId: ids.result,
            status: "invalid",
          } as never,
        ],
      }),
    ]) {
      const { execute, port } = repository([settled]);
      await expect(port.settleAutonomousJudgeReplayBatch(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("counts a stable key's length in code points, not in code units", async () => {
    const emoji = "\u{1F600}".repeat(200);
    expect(emoji.length).toBe(400);
    const { execute, port } = repository([settled]);
    await port.settleAutonomousJudgeReplayBatch({
      ...command,
      rows: [
        {
          ...judgedRow,
          readings: [{ reading: "met", stableKey: emoji }],
          verdict: "maybe",
        } as AutonomousJudgeReplaySettleRow,
      ],
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const tooLong = repository([settled]);
    await expect(
      tooLong.port.settleAutonomousJudgeReplayBatch({
        ...command,
        rows: [
          {
            ...judgedRow,
            readings: [{ reading: "met", stableKey: `${emoji}\u{1F600}` }],
          } as AutonomousJudgeReplaySettleRow,
        ],
      }),
    ).rejects.toThrow("database unavailable");
    expect(tooLong.execute).not.toHaveBeenCalled();
  });
});

describe("autonomous judge replay release, finalize and dead letter", () => {
  it("reads the release outcomes and refuses another", async () => {
    for (const outcome of ["released", "stale", "invalid_state"] as const) {
      expect(
        await repository([{ outcome }]).port.releaseAutonomousJudgeReplay({
          claimToken: ids.claimToken,
          replayId: ids.replay,
        }),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ outcome: "done" }],
      [{ outcome: "released", extra: 1 }],
      [],
    ]) {
      await expect(
        repository(rows).port.releaseAutonomousJudgeReplay({
          claimToken: ids.claimToken,
          replayId: ids.replay,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("finalizes with the stop reason as a closed value", async () => {
    const finalized = {
      invalidCount: 1,
      judgedCount: 4,
      notReachedCount: 2,
      outcome: "finalized",
      skippedCount: 3,
    };
    const { execute, port } = repository([finalized]);
    expect(
      await port.finalizeAutonomousJudgeReplay({
        claimToken: ids.claimToken,
        replayId: ids.replay,
        stopReason: "cost_cap_reached",
      }),
    ).toEqual(finalized);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.replay,
      ids.claimToken,
      "cost_cap_reached",
    ]);
    const none = repository([{ ...finalized, outcome: "replayed" }]);
    expect(
      await none.port.finalizeAutonomousJudgeReplay({
        claimToken: ids.claimToken,
        replayId: ids.replay,
        stopReason: null,
      }),
    ).toMatchObject({ outcome: "replayed" });
    expect(none.execute.mock.calls[0]?.slice(1)).toEqual([
      ids.replay,
      ids.claimToken,
      null,
    ]);
    for (const outcome of ["stale", "not_found", "invalid_request"] as const) {
      expect(
        await repository([
          {
            invalidCount: null,
            judgedCount: null,
            notReachedCount: null,
            outcome,
            skippedCount: null,
          },
        ]).port.finalizeAutonomousJudgeReplay({
          claimToken: ids.claimToken,
          replayId: ids.replay,
          stopReason: null,
        }),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ ...finalized, extra: 1 }],
      [{ ...finalized, outcome: "done" }],
      [{ ...finalized, judgedCount: 1001 }],
      [{ ...finalized, outcome: "stale" }],
      [],
    ]) {
      await expect(
        repository(rows).port.finalizeAutonomousJudgeReplay({
          claimToken: ids.claimToken,
          replayId: ids.replay,
          stopReason: null,
        }),
      ).rejects.toThrow("database unavailable");
    }
    const bad = repository([finalized]);
    await expect(
      bad.port.finalizeAutonomousJudgeReplay({
        claimToken: ids.claimToken,
        replayId: ids.replay,
        stopReason: "made_up" as never,
      }),
    ).rejects.toThrow("database unavailable");
    expect(bad.execute).not.toHaveBeenCalled();
  });

  it("reads the dead letter outcomes, with the lease end for busy", async () => {
    expect(
      await repository([
        { outcome: "busy", retryAt: new Date("2026-11-25T10:11:00.000Z") },
      ]).port.deadLetterAutonomousJudgeReplay(ids.replay),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-25T10:11:00.000Z" });
    for (const outcome of ["dead_lettered", "replayed", "not_found"] as const) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterAutonomousJudgeReplay(ids.replay),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ outcome: "busy", retryAt: null }],
      [{ outcome: "dead_lettered", retryAt: new Date() }],
      [{ outcome: "stale", retryAt: null }],
      [{ outcome: "replayed" }],
      [],
    ]) {
      await expect(
        repository(rows).port.deadLetterAutonomousJudgeReplay(ids.replay),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = repository([
      { outcome: "replayed", retryAt: null },
    ]);
    await expect(port.deadLetterAutonomousJudgeReplay("x")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// PRO-663. The learning doors
// ---------------------------------------------------------------------------

const learningContextJson = {
  decisions: [
    {
      decision: "rejected",
      judgeVerdict: "maybe",
      kind: "reject",
      note: "Wrong stage.",
      number: 1,
      quickPicks: ["wrong_level"],
      targetCompany: { group: "mentioned", name: "Quartz Payments" },
    },
  ],
  dismissedLines: ["Avoid anyone who has worked in finance."],
  limits: { examples: 10, humanLines: 1, lines: 15 },
  lines: [
    { number: 1, origin: "human", text: "Prefer people who ran payments." },
  ],
  roleBrain: {
    antiPatterns: [],
    locationRule: [],
    mustHaves: ["Payments experience"],
    niceToHaves: [],
    seniority: [],
    targetBackgrounds: [],
  },
};
const learningAdmitted = {
  aiRunId: ids.run,
  attemptNumber: 1,
  contextJson: learningContextJson,
  model: "gpt-6-sol",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  promptTemplate: "template",
  promptVersionId: ids.prompt,
  reasoningEffort: "medium",
  stopReason: null,
};
const learningRefusal = (
  outcome: string,
  stopReason: string | null = null,
) => ({
  aiRunId: null,
  attemptNumber: null,
  contextJson: null,
  model: null,
  outcome,
  outputSchemaJson: null,
  promptTemplate: null,
  promptVersionId: null,
  reasoningEffort: null,
  stopReason,
});

describe("autonomous judge replay learning begin", () => {
  const begin = { claimToken: ids.claimToken, replayId: ids.replay };

  it("reads the admitted attempt with the prompt and the context of the learning run's own decoder", async () => {
    const { execute, port } = repository([learningAdmitted]);
    expect(await port.beginAutonomousJudgeReplayLearning(begin)).toEqual({
      aiRunId: ids.run,
      attemptNumber: 1,
      context: learningContextJson,
      outcome: "admitted",
      prompt: {
        jsonSchema: { type: "object" },
        model: "gpt-6-sol",
        promptTemplate: "template",
        reasoningEffort: "medium",
      },
      promptVersionId: ids.prompt,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.replay,
      ids.claimToken,
    ]);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.begin_autonomous_sourcing_judge_replay_learning(",
    );
    expect(sql).not.toContain("begin_autonomous_sourcing_learning_attempt");
  });

  it("reads every stop with its reason and every other refusal with nothing else set", async () => {
    for (const stopReason of [
      "learning_prompt_unavailable",
      "learning_output_invalid",
      "learning_agent_unavailable",
      "learning_provider_failed",
      "learning_completion_refused",
      "consent_withdrawn",
      "cost_cap_reached",
    ] as const) {
      expect(
        await repository([
          learningRefusal("stopped", stopReason),
        ]).port.beginAutonomousJudgeReplayLearning(begin),
      ).toEqual({ outcome: "stopped", stopReason });
    }
    for (const outcome of [
      "not_applicable",
      "already_completed",
      "stale",
      "not_found",
      "invalid_request",
    ] as const) {
      expect(
        await repository([
          learningRefusal(outcome),
        ]).port.beginAutonomousJudgeReplayLearning(begin),
      ).toEqual({ outcome });
    }
  });

  it("refuses a result the door could not have produced", async () => {
    const wrong: readonly unknown[][] = [
      [{ ...learningAdmitted, extra: 1 }],
      [{ ...learningAdmitted, outcome: "begun" }],
      [{ ...learningAdmitted, attemptNumber: 3 }],
      [{ ...learningAdmitted, attemptNumber: "1" }],
      [{ ...learningAdmitted, stopReason: "consent_withdrawn" }],
      [{ ...learningAdmitted, outputSchemaJson: [] }],
      [{ ...learningAdmitted, model: "" }],
      [{ ...learningAdmitted, reasoningEffort: "extreme" }],
      [{ ...learningAdmitted, contextJson: null }],
      [
        {
          ...learningAdmitted,
          contextJson: { ...learningContextJson, extra: 1 },
        },
      ],
      [
        {
          ...learningAdmitted,
          contextJson: {
            ...learningContextJson,
            lines: [{ number: 1, origin: "human" }],
          },
        },
      ],
      [{ ...learningAdmitted, aiRunId: "not-a-uuid" }],
      [{ ...learningRefusal("stopped", "made_up") }],
      [{ ...learningRefusal("stopped", null) }],
      [{ ...learningRefusal("stale", "consent_withdrawn") }],
      [{ ...learningRefusal("stale"), model: "gpt-6-sol" }],
      [{ ...learningRefusal("not_applicable"), contextJson: {} }],
      [],
      [learningAdmitted, learningAdmitted],
    ];
    for (const rows of wrong) {
      await expect(
        repository(rows).port.beginAutonomousJudgeReplayLearning(begin),
      ).rejects.toThrow("database unavailable");
    }
    for (const key of Object.keys(learningAdmitted)) {
      const missing = Object.fromEntries(
        Object.entries(learningAdmitted).filter(([name]) => name !== key),
      );
      await expect(
        repository([missing]).port.beginAutonomousJudgeReplayLearning(begin),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("counts a line's length in code points when it reads the context", async () => {
    const lineOf = (length: number) => "🙂".repeat(length);
    expect(
      await repository([
        {
          ...learningAdmitted,
          contextJson: {
            ...learningContextJson,
            lines: [{ number: 1, origin: "human", text: lineOf(300) }],
          },
        },
      ]).port.beginAutonomousJudgeReplayLearning(begin),
    ).toMatchObject({ outcome: "admitted" });
    await expect(
      repository([
        {
          ...learningAdmitted,
          contextJson: {
            ...learningContextJson,
            lines: [{ number: 1, origin: "human", text: lineOf(301) }],
          },
        },
      ]).port.beginAutonomousJudgeReplayLearning(begin),
    ).rejects.toThrow("database unavailable");
  });

  it("sends no query for an identifier that is not a UUID, and reports a failing database as the factory's error", async () => {
    const { execute, port } = repository([learningAdmitted]);
    await expect(
      port.beginAutonomousJudgeReplayLearning({ ...begin, replayId: "x" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.beginAutonomousJudgeReplayLearning({ ...begin, claimToken: "x" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
    const failing = vi
      .fn<AutonomousJudgeReplayQueryExecutor>()
      .mockRejectedValue(new Error("secret detail"));
    await expect(
      createAutonomousJudgeReplayWorkerRepository(
        failing,
        error,
      ).beginAutonomousJudgeReplayLearning(begin),
    ).rejects.toThrow("database unavailable");
  });
});

const recordCommand: RecordAutonomousJudgeReplayLearningAttemptCommand = {
  aiRunId: ids.run,
  cost: { costMicroUsd: 20_000, status: "calculated" },
  errorCode: null,
  inputTokenCount: 9_000,
  outcome: "output_invalid",
  outputTokenCount: 800,
  replayId: ids.replay,
};

describe("autonomous judge replay learning record", () => {
  it("sends the outcome, the code and the cost as the door's operands", async () => {
    const { execute, port } = repository([
      { outcome: "retry", stopReason: null },
    ]);
    expect(
      await port.recordAutonomousJudgeReplayLearningAttempt(recordCommand),
    ).toEqual({ outcome: "retry" });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.replay,
      ids.run,
      "output_invalid",
      null,
      9_000,
      800,
      20_000,
      "calculated",
    ]);
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.record_autonomous_sourcing_judge_replay_learning_attempt(",
    );
    const failed = repository([{ outcome: "retry", stopReason: null }]);
    await failed.port.recordAutonomousJudgeReplayLearningAttempt({
      ...recordCommand,
      cost: { status: "unknown" },
      errorCode: "provider_timeout",
      outcome: "provider_failed",
    });
    expect(failed.execute.mock.calls[0]?.slice(4)).toEqual([
      "provider_timeout",
      9_000,
      800,
      null,
      "unknown",
    ]);
  });

  it("reads a stop with its reason, and every other answer with nothing else set", async () => {
    expect(
      await repository([
        { outcome: "stopped", stopReason: "learning_output_invalid" },
      ]).port.recordAutonomousJudgeReplayLearningAttempt(recordCommand),
    ).toEqual({ outcome: "stopped", stopReason: "learning_output_invalid" });
    for (const outcome of [
      "replayed",
      "not_found",
      "invalid_request",
    ] as const) {
      expect(
        await repository([
          { outcome, stopReason: null },
        ]).port.recordAutonomousJudgeReplayLearningAttempt(recordCommand),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ outcome: "stopped", stopReason: null }],
      [{ outcome: "stopped", stopReason: "made_up" }],
      [{ outcome: "retry", stopReason: "consent_withdrawn" }],
      [{ outcome: "done", stopReason: null }],
      [{ outcome: "retry" }],
      [{ outcome: "retry", stopReason: null, extra: 1 }],
      [],
    ]) {
      await expect(
        repository(rows).port.recordAutonomousJudgeReplayLearningAttempt(
          recordCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses every command the door would refuse, without a query", async () => {
    const bad: readonly RecordAutonomousJudgeReplayLearningAttemptCommand[] = [
      { ...recordCommand, replayId: "x" },
      { ...recordCommand, aiRunId: "x" },
      { ...recordCommand, outcome: "answered" as never },
      { ...recordCommand, errorCode: "provider_timeout" },
      { ...recordCommand, outcome: "provider_failed", errorCode: null },
      {
        ...recordCommand,
        errorCode: "provider_credits_exhausted",
        outcome: "provider_failed",
      },
      {
        ...recordCommand,
        errorCode: "provider_timeout",
        outcome: "agent_unavailable",
      },
      {
        ...recordCommand,
        errorCode: "made_up" as never,
        outcome: "provider_failed",
      },
      { ...recordCommand, inputTokenCount: -1 },
      { ...recordCommand, outputTokenCount: 1.5 },
      { ...recordCommand, cost: { costMicroUsd: -1, status: "calculated" } },
      { ...recordCommand, cost: { status: "made_up" } as never },
    ];
    for (const entry of bad) {
      const { execute, port } = repository([
        { outcome: "retry", stopReason: null },
      ]);
      await expect(
        port.recordAutonomousJudgeReplayLearningAttempt(entry),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
    for (const [outcome, errorCode] of [
      ["provider_failed", "provider_incomplete"],
      ["agent_unavailable", "configuration_unavailable"],
    ] as const) {
      expect(
        await repository([
          { outcome: "replayed", stopReason: null },
        ]).port.recordAutonomousJudgeReplayLearningAttempt({
          ...recordCommand,
          errorCode,
          outcome,
        }),
      ).toEqual({ outcome: "replayed" });
    }
  });
});

const completeCommand: CompleteAutonomousJudgeReplayLearningCommand = {
  aiRunId: ids.run,
  answer: {
    examples: [1, 3],
    lines: [
      { basedOnLine: null, decisions: [1, 2, 3], text: "Agencies lose." },
    ],
  },
  claimToken: ids.claimToken,
  cost: { costMicroUsd: 35_000, status: "calculated" },
  counts: {
    droppedDismissed: 6,
    droppedDuplicate: 5,
    droppedMixedOutcome: 1,
    droppedOverLimit: 7,
    droppedPersonalData: 4,
    droppedProtected: 3,
    droppedUncited: 2,
    examplesFilled: 1,
    humanLinesScreenedOut: 8,
  },
  inputTokenCount: 9_000,
  outputTokenCount: 800,
  replayId: ids.replay,
};
const completedRow = {
  agentLinesWritten: 1,
  examplesWritten: 2,
  humanLinesKept: 2,
  outcome: "completed",
};

describe("autonomous judge replay learning complete", () => {
  it("sends the answer and the nine counts as the door's exact JSON, and nothing else", async () => {
    const { execute, port } = repository([completedRow]);
    expect(
      await port.completeAutonomousJudgeReplayLearning(completeCommand),
    ).toEqual(completedRow);
    const args = execute.mock.calls[0]!.slice(1);
    expect(args.slice(0, 3)).toEqual([ids.replay, ids.claimToken, ids.run]);
    expect(JSON.parse(args[3] as string)).toEqual({
      examples: [1, 3],
      lines: [
        { basedOnLine: null, decisions: [1, 2, 3], text: "Agencies lose." },
      ],
    });
    expect(JSON.parse(args[4] as string)).toEqual(completeCommand.counts);
    expect(Object.keys(JSON.parse(args[4] as string)).sort()).toEqual([
      "droppedDismissed",
      "droppedDuplicate",
      "droppedMixedOutcome",
      "droppedOverLimit",
      "droppedPersonalData",
      "droppedProtected",
      "droppedUncited",
      "examplesFilled",
      "humanLinesScreenedOut",
    ]);
    expect(args.slice(5)).toEqual([9_000, 800, 35_000, "calculated"]);
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.complete_autonomous_sourcing_judge_replay_learning(",
    );
  });

  it("reads a refusal, a replay and the other answers with nothing else set", async () => {
    for (const outcome of [
      "completion_refused",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ] as const) {
      expect(
        await repository([
          {
            agentLinesWritten: null,
            examplesWritten: null,
            humanLinesKept: null,
            outcome,
          },
        ]).port.completeAutonomousJudgeReplayLearning(completeCommand),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ ...completedRow, extra: 1 }],
      [{ ...completedRow, outcome: "kept" }],
      [{ ...completedRow, agentLinesWritten: 51 }],
      [{ ...completedRow, examplesWritten: -1 }],
      [{ ...completedRow, humanLinesKept: "2" }],
      [{ ...completedRow, outcome: "stale" }],
      [{ outcome: "completed" }],
      [],
    ]) {
      await expect(
        repository(rows).port.completeAutonomousJudgeReplayLearning(
          completeCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses every command the door would refuse, without a query", async () => {
    const bad: readonly CompleteAutonomousJudgeReplayLearningCommand[] = [
      { ...completeCommand, replayId: "x" },
      { ...completeCommand, claimToken: "x" },
      { ...completeCommand, aiRunId: "x" },
      {
        ...completeCommand,
        answer: { examples: [0], lines: [] },
      },
      {
        ...completeCommand,
        answer: { examples: [1000], lines: [] },
      },
      {
        ...completeCommand,
        answer: {
          examples: [],
          lines: [{ basedOnLine: null, decisions: [1.5], text: "x" }],
        },
      },
      {
        ...completeCommand,
        answer: {
          examples: [],
          lines: [
            {
              basedOnLine: null,
              decisions: Array.from(
                { length: 21 },
                (_unused, index) => index + 1,
              ),
              text: "x",
            },
          ],
        },
      },
      {
        ...completeCommand,
        answer: {
          examples: [],
          lines: Array.from({ length: 51 }, () => ({
            basedOnLine: null,
            decisions: [1, 2, 3],
            text: "x",
          })),
        },
      },
      {
        ...completeCommand,
        answer: { examples: Array.from({ length: 51 }, () => 1), lines: [] },
      },
      {
        ...completeCommand,
        counts: { ...completeCommand.counts, droppedUncited: -1 },
      },
      {
        ...completeCommand,
        counts: { ...completeCommand.counts, humanLinesScreenedOut: 100_001 },
      },
      { ...completeCommand, inputTokenCount: -1 },
      { ...completeCommand, cost: { costMicroUsd: 1.5, status: "calculated" } },
    ];
    for (const entry of bad) {
      const { execute, port } = repository([completedRow]);
      await expect(
        port.completeAutonomousJudgeReplayLearning(entry),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("sends an unpriced cost as null with its status", async () => {
    const { execute, port } = repository([completedRow]);
    await port.completeAutonomousJudgeReplayLearning({
      ...completeCommand,
      cost: { status: "unpriced" },
    });
    expect(execute.mock.calls[0]?.slice(-2)).toEqual([null, "unpriced"]);
  });
});

describe("autonomous judge replay learning's other doors", () => {
  it("reads a begin of the judge batch that refuses because the learnings are not written", async () => {
    expect(
      await repository([
        refusal("learning_not_ready"),
      ]).port.beginAutonomousJudgeReplayBatch({
        batchId: ids.batch,
        claimToken: ids.claimToken,
        replayId: ids.replay,
      }),
    ).toEqual({ outcome: "learning_not_ready" });
  });

  it("finalizes with each learning stop reason, and still refuses one that does not exist", async () => {
    for (const stopReason of [
      "learning_prompt_unavailable",
      "learning_output_invalid",
      "learning_agent_unavailable",
      "learning_provider_failed",
      "learning_completion_refused",
      "consent_withdrawn",
    ] as const) {
      const { execute, port } = repository([
        {
          invalidCount: 0,
          judgedCount: 0,
          notReachedCount: 3,
          outcome: "finalized",
          skippedCount: 0,
        },
      ]);
      await port.finalizeAutonomousJudgeReplay({
        claimToken: ids.claimToken,
        replayId: ids.replay,
        stopReason,
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.replay,
        ids.claimToken,
        stopReason,
      ]);
    }
  });
});
