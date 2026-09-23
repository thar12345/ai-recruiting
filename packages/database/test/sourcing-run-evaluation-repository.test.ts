import { describe, expect, it, vi } from "vitest";

import type { SettleSourcingJudgementBatchCommand } from "@provena/application";

import {
  createSourcingRunEvaluationRepository,
  type SourcingRunEvaluationQueryExecutor,
} from "../src/sourcing-run-evaluation-repository.js";

const ids = {
  aiRun: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  claim: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  result: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  run: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
} as const;

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingRunEvaluationRepository(
      execute as unknown as SourcingRunEvaluationQueryExecutor,
    ),
  };
}

const signalScores = {
  schemaVersion: 1,
  criteria: [],
  judgementPending: 1,
  facts: {
    tenure: { averageMonths: null, currentMonths: null, employers: 0 },
    trajectory: { label: "unknown", promotions: 0, spanMonths: null },
  },
};

const settlement: SettleSourcingJudgementBatchCommand = {
  aiRunId: ids.aiRun,
  batchIndex: 0,
  claimToken: ids.claim,
  costMinor: 0,
  diagnostics: {
    expectedCount: 2,
    validCount: 1,
    missingCount: 1,
    invalidCount: 1,
    reasons: { invalid_profile_shape: 1 },
  },
  errorCode: "sourcing_profile_judgement_output_invalid",
  inputTokenCount: 900,
  jobId: ids.job,
  outputTokenCount: 120,
  retryable: true,
  rows: [
    {
      assessments: [
        {
          explanation: "Evidence in profile.",
          outcome: "matched",
          scoreContribution: 100,
          strategyCriterionId: ids.result,
        },
      ],
      rankingReason: "Relevant experience.",
      resultId: ids.result,
      score: 100,
      thresholdsVersion: 1,
      tier: 1,
    },
  ],
};

describe("sourcing evaluation repository", () => {
  it("maps a claimed batch with its durable token and attempt", async () => {
    const { port, execute } = repository([
      {
        aiRunId: ids.aiRun,
        attemptNumber: 2,
        claimToken: ids.claim,
        criteriaJson: [
          { strategyCriterionId: ids.result, text: "Relevant", weight: "high" },
        ],
        model: "gpt-5.6-luna",
        outcome: "claimed",
        outputSchemaJson: {},
        promptTemplate: "Stored prompt",
        rowsJson: [
          {
            profileJson: {},
            resultId: ids.result,
            signalScoresJson: signalScores,
          },
        ],
      },
    ]);

    const result = await port.beginSourcingJudgementBatch({
      batchIndex: 0,
      jobId: ids.job,
    });

    expect(result).toMatchObject({
      aiRunId: ids.aiRun,
      attemptNumber: 2,
      claimToken: ids.claim,
      outcome: "claimed",
      rows: [{ resultId: ids.result }],
    });
    expect(execute.mock.calls[0]?.[0].join("")).toContain(
      "private.begin_sourcing_judgement_batch",
    );
  });

  it("passes partial rows, diagnostics, usage, and token through one settlement", async () => {
    const { port, execute } = repository([
      { outcome: "settled", scoredCount: 1 },
    ]);

    const result = await port.settleSourcingJudgementBatch(settlement);

    expect(result).toEqual({ outcome: "settled", scoredCount: 1 });
    const [sql, ...values] = execute.mock.calls[0]!;
    expect(sql.join("")).toContain("private.settle_sourcing_judgement_batch");
    expect(values).toEqual([
      ids.job,
      0,
      ids.aiRun,
      ids.claim,
      JSON.stringify(settlement.rows),
      JSON.stringify(settlement.diagnostics),
      settlement.errorCode,
      true,
      900,
      120,
      0,
    ]);
  });

  it("rejects an invalid claim token before a database call", async () => {
    const { port, execute } = repository([]);

    expect(
      await port.settleSourcingJudgementBatch({
        ...settlement,
        claimToken: "bad-token",
      }),
    ).toEqual({ outcome: "stale", scoredCount: null });
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps incomplete finalization failed with exact scored and eligible counts", async () => {
    const { port } = repository([
      {
        eligibleCount: 2,
        outcome: "failed",
        runId: ids.run,
        scoredCount: 1,
      },
    ]);

    expect(await port.finalizeSourcingRunEvaluation(ids.job)).toEqual({
      eligibleCount: 2,
      outcome: "failed",
      runId: ids.run,
      scoredCount: 1,
    });
  });
});
