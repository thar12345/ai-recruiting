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
  projectionVersion: 1,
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
      kind: "legacy",
      rankingReason: "Relevant experience.",
      resultId: ids.result,
      score: 100,
      thresholdsVersion: 1,
      tier: 1,
    },
  ],
};

describe("sourcing evaluation repository", () => {
  describe("beginning an evaluation", () => {
    function beginRepository(plan: unknown, batchCount = 3) {
      const execute = vi
        .fn()
        .mockResolvedValueOnce([
          { batchCount, outcome: "claimed", runId: ids.run },
        ])
        .mockResolvedValueOnce(plan);
      return {
        execute,
        port: createSourcingRunEvaluationRepository(
          execute as unknown as SourcingRunEvaluationQueryExecutor,
        ),
      };
    }

    it("returns the stored row count of each batch in batch order", async () => {
      const { port, execute } = beginRepository([
        { batchIndex: 0, rowCount: 25 },
        { batchIndex: 1, rowCount: 7 },
        { batchIndex: 2, rowCount: 1 },
      ]);

      await expect(port.beginSourcingRunEvaluation(ids.job)).resolves.toEqual({
        batchCount: 3,
        batchRowCounts: [25, 7, 1],
        outcome: "claimed",
        runId: ids.run,
      });
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it("reads no plan for an evaluation that did not claim", async () => {
      const execute = vi
        .fn()
        .mockResolvedValue([
          { batchCount: null, outcome: "stale", runId: ids.run },
        ]);
      const port = createSourcingRunEvaluationRepository(
        execute as unknown as SourcingRunEvaluationQueryExecutor,
      );

      await expect(port.beginSourcingRunEvaluation(ids.job)).resolves.toEqual({
        outcome: "stale",
      });
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a missing batch", [{ batchIndex: 0, rowCount: 25 }]],
      [
        "a gap in the batch indexes",
        [
          { batchIndex: 0, rowCount: 25 },
          { batchIndex: 2, rowCount: 7 },
          { batchIndex: 3, rowCount: 1 },
        ],
      ],
      [
        "a batch over twenty-five rows",
        [
          { batchIndex: 0, rowCount: 26 },
          { batchIndex: 1, rowCount: 7 },
          { batchIndex: 2, rowCount: 1 },
        ],
      ],
      [
        "an empty batch",
        [
          { batchIndex: 0, rowCount: 0 },
          { batchIndex: 1, rowCount: 7 },
          { batchIndex: 2, rowCount: 1 },
        ],
      ],
      [
        "an extra column",
        [
          { batchIndex: 0, extra: 1, rowCount: 25 },
          { batchIndex: 1, rowCount: 7 },
          { batchIndex: 2, rowCount: 1 },
        ],
      ],
    ])("refuses a plan with %s", async (_name, plan) => {
      const { port } = beginRepository(plan);

      await expect(port.beginSourcingRunEvaluation(ids.job)).rejects.toThrow();
    });
  });

  it("maps a claimed batch with its durable token and attempt", async () => {
    const { port, execute } = repository([
      {
        aiRunId: ids.aiRun,
        attemptNumber: 2,
        claimToken: ids.claim,
        criteriaJson: [
          {
            requirementId: null,
            role: "preference",
            strategyCriterionId: ids.result,
            text: "Relevant",
            weight: "high",
          },
        ],
        model: "gpt-5.6-luna",
        outcome: "claimed",
        outputSchemaJson: {},
        promptTemplate: "Stored prompt",
        reasoningEffort: "medium",
        rowsJson: [
          {
            codeChecklistEvidence: null,
            profileJson: {},
            provisionalBand: null,
            provisionalMatchScore: null,
            resultId: ids.result,
            signalScoresJson: signalScores,
          },
        ],
        runKind: "legacy",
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
      reasoningEffort: "medium",
      rows: [{ resultId: ids.result }],
      runKind: "legacy",
    });
    expect(execute.mock.calls[0]?.[0].join("")).toContain(
      "private.begin_sourcing_judgement_batch",
    );
  });

  it("maps an import run's batch as its own run kind and refuses an unknown kind", async () => {
    const claimed = (runKind: string) => ({
      aiRunId: ids.aiRun,
      attemptNumber: 1,
      claimToken: ids.claim,
      criteriaJson: [],
      model: "gpt-5.6-luna",
      outcome: "claimed",
      outputSchemaJson: {},
      promptTemplate: "Stored prompt",
      reasoningEffort: null,
      rowsJson: [],
      runKind,
    });

    await expect(
      repository([
        claimed("checklist_import"),
      ]).port.beginSourcingJudgementBatch({ batchIndex: 0, jobId: ids.job }),
    ).resolves.toMatchObject({
      outcome: "claimed",
      runKind: "checklist_import",
    });
    await expect(
      repository([claimed("import")]).port.beginSourcingJudgementBatch({
        batchIndex: 0,
        jobId: ids.job,
      }),
    ).rejects.toThrow();
  });

  // S6 (PRO-305): a checklist run's claimed batch carries each criterion's
  // role/requirementId and each row's staged code evidence and provisional
  // band/score.
  it("maps a claimed checklist batch with role, requirementId and staged row evidence", async () => {
    const codeEvidence = {
      schemaVersion: 6,
      closeness: 1,
      evaluatorVersion: 1,
      judgement: { state: "none" },
      requirements: [
        {
          id: "payments-infra",
          status: "pending_judgement",
          closeness: null,
          evidence: {
            ageBasis: null,
            companyHeadcount: null,
            companyRoundOn: null,
            companyStage: null,
            estimatedAge: null,
            graduationYear: null,
            inferredGender: null,
            stageMeasured: null,
            years: null,
            definitionId: null,
            employer: null,
            growthMeasured: null,
            growthPctPerYear: null,
            months: null,
            promotions: null,
            truncated: null,
          },
          judgement: null,
        },
      ],
    };
    const { port, execute } = repository([
      {
        aiRunId: ids.aiRun,
        attemptNumber: 1,
        claimToken: ids.claim,
        criteriaJson: [
          {
            requirementId: "payments-infra",
            role: "requirement",
            strategyCriterionId: ids.result,
            text: "has worked on payments infrastructure",
            weight: "low",
          },
        ],
        model: "gpt-6-sol",
        outcome: "claimed",
        outputSchemaJson: {},
        promptTemplate: "Stored prompt",
        reasoningEffort: "medium",
        rowsJson: [
          {
            codeChecklistEvidence: codeEvidence,
            profileJson: {},
            provisionalBand: "match",
            provisionalMatchScore: 80,
            resultId: ids.result,
            signalScoresJson: signalScores,
          },
        ],
        runKind: "checklist",
      },
    ]);

    const result = await port.beginSourcingJudgementBatch({
      batchIndex: 0,
      jobId: ids.job,
    });

    expect(result).toMatchObject({
      criteria: [
        {
          requirementId: "payments-infra",
          role: "requirement",
          strategyCriterionId: ids.result,
        },
      ],
      outcome: "claimed",
      reasoningEffort: "medium",
      rows: [
        {
          codeChecklistEvidence: codeEvidence,
          provisionalBand: "match",
          provisionalMatchScore: 80,
          resultId: ids.result,
        },
      ],
      runKind: "checklist",
    });
    expect(execute.mock.calls[0]?.[0].join("")).toContain(
      "private.begin_sourcing_judgement_batch",
    );
  });

  describe("staged code evidence across the PRO-308, PRO-316 and PRO-343 version bumps", () => {
    const v3Detail = {
      definitionId: null,
      employer: "Acme",
      growthMeasured: null,
      growthPctPerYear: null,
      months: 6,
      promotions: 0,
      truncated: false,
    };
    const stagedEvidence = (
      schemaVersion: number,
      detail: object,
      evaluatorVersion?: number,
    ) => ({
      schemaVersion,
      closeness: 1,
      ...(evaluatorVersion === undefined ? {} : { evaluatorVersion }),
      judgement: { state: "none" },
      requirements: [
        {
          id: "payments-infra",
          status: "pending_judgement",
          closeness: null,
          evidence: detail,
          judgement: null,
        },
      ],
    });
    const claim = (codeChecklistEvidence: unknown) =>
      repository([
        {
          aiRunId: ids.aiRun,
          attemptNumber: 1,
          claimToken: ids.claim,
          criteriaJson: [],
          model: "gpt-6-sol",
          outcome: "claimed",
          outputSchemaJson: {},
          promptTemplate: "Stored prompt",
          reasoningEffort: "medium",
          rowsJson: [
            {
              codeChecklistEvidence,
              profileJson: {},
              provisionalBand: "match",
              provisionalMatchScore: 80,
              resultId: ids.result,
              signalScoresJson: signalScores,
            },
          ],
          runKind: "checklist",
        },
      ]).port.beginSourcingJudgementBatch({ batchIndex: 0, jobId: ids.job });

    it("upgrades a staged v3 row to v6 with the new keys null and evaluator version 1", async () => {
      const result = await claim(stagedEvidence(3, v3Detail));
      expect(result).toMatchObject({
        rows: [
          {
            codeChecklistEvidence: {
              evaluatorVersion: 1,
              schemaVersion: 6,
              requirements: [
                {
                  evidence: {
                    ...v3Detail,
                    ageBasis: null,
                    companyHeadcount: null,
                    companyRoundOn: null,
                    companyStage: null,
                    estimatedAge: null,
                    graduationYear: null,
                    inferredGender: null,
                    stageMeasured: null,
                    years: null,
                  },
                },
              ],
            },
          },
        ],
      });
    });

    const v4Detail = {
      ...v3Detail,
      estimatedAge: 31,
      ageBasis: null,
      companyHeadcount: null,
      companyStage: null,
      graduationYear: null,
      inferredGender: null,
      stageMeasured: null,
      years: null,
    };

    it("upgrades a staged v4 row to v6, keeping its values", async () => {
      const result = await claim(stagedEvidence(4, v4Detail));
      expect(result).toMatchObject({
        rows: [
          {
            codeChecklistEvidence: stagedEvidence(
              6,
              { ...v4Detail, companyRoundOn: null },
              1,
            ),
          },
        ],
      });
    });

    it("upgrades a staged v5 row to v6 as evaluator version 1", async () => {
      const detail = { ...v4Detail, companyRoundOn: "2026-03-15" };
      const result = await claim(stagedEvidence(5, detail));
      expect(result).toMatchObject({
        rows: [{ codeChecklistEvidence: stagedEvidence(6, detail, 1) }],
      });
    });

    it("passes a staged v6 row through with its own evaluator version", async () => {
      const evidence = stagedEvidence(
        6,
        { ...v4Detail, companyRoundOn: null },
        2,
      );
      const result = await claim(evidence);
      expect(result).toMatchObject({
        rows: [{ codeChecklistEvidence: evidence }],
      });
    });

    it("refuses a staged v6 row without a positive integer evaluator version", async () => {
      const detail = { ...v4Detail, companyRoundOn: null };
      await expect(claim(stagedEvidence(6, detail))).rejects.toThrow();
      await expect(claim(stagedEvidence(6, detail, 0))).rejects.toThrow();
    });

    it("refuses a staged v7 row", async () => {
      await expect(claim(stagedEvidence(7, v4Detail, 1))).rejects.toThrow();
    });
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
      1,
    ]);
  });

  it("does not settle a batch without a positive integer projection version", async () => {
    for (const projectionVersion of [0, -1, 1.5, Number.NaN]) {
      const { port, execute } = repository([]);
      await expect(
        port.settleSourcingJudgementBatch({ ...settlement, projectionVersion }),
      ).resolves.toEqual({ outcome: "stale", scoredCount: null });
      expect(execute).not.toHaveBeenCalled();
    }
  });

  // S6 (PRO-305): a checklist settlement's row carries band/checklistEvidenceJson
  // instead of rankingReason/thresholdsVersion, forwarded to the same SQL
  // door opaquely (it branches on the pinned version's own kind).
  it("passes a checklist row's band and evidence through settlement", async () => {
    const checklistSettlement: SettleSourcingJudgementBatchCommand = {
      ...settlement,
      errorCode: null,
      retryable: false,
      rows: [
        {
          assessments: [],
          band: "match",
          checklistEvidenceJson: {
            schemaVersion: 6,
            closeness: 1,
            evaluatorVersion: 1,
            judgement: { state: "complete" },
            requirements: [
              {
                id: "payments-infra",
                status: "pass",
                closeness: 1,
                evidence: {
                  ageBasis: null,
                  companyHeadcount: null,
                  companyRoundOn: null,
                  companyStage: null,
                  estimatedAge: null,
                  graduationYear: null,
                  inferredGender: null,
                  stageMeasured: null,
                  years: null,
                  definitionId: null,
                  employer: null,
                  growthMeasured: null,
                  growthPctPerYear: null,
                  months: null,
                  promotions: null,
                  truncated: null,
                },
                judgement: {
                  explanation: "Led the payments integrations team.",
                  verdict: "met",
                },
              },
            ],
          },
          kind: "checklist",
          resultId: ids.result,
          score: 80,
          tier: 1,
        },
      ],
    };
    const { port, execute } = repository([
      { outcome: "settled", scoredCount: 1 },
    ]);

    const result = await port.settleSourcingJudgementBatch(checklistSettlement);

    expect(result).toEqual({ outcome: "settled", scoredCount: 1 });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values[4]).toEqual(JSON.stringify(checklistSettlement.rows));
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

  it("maps a finalization that re-opened the scan as scan_resumed", async () => {
    const { port } = repository([
      {
        eligibleCount: 26,
        outcome: "scan_resumed",
        runId: ids.run,
        scoredCount: 26,
      },
    ]);

    expect(await port.finalizeSourcingRunEvaluation(ids.job)).toEqual({
      eligibleCount: 26,
      outcome: "scan_resumed",
      runId: ids.run,
      scoredCount: 26,
    });
  });
});
