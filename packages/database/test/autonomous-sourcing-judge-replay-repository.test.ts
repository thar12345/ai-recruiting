import { describe, expect, it, vi } from "vitest";

import type {
  AutonomousJudgeReplaySettleRow,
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
};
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
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.replay,
      ids.claimToken,
      ids.batch,
    ]);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain(
      "private.begin_autonomous_sourcing_judge_replay_batch(",
    );
    expect(sql).not.toContain("begin_autonomous_sourcing_judgement_batch");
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
