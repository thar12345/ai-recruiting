import assert from "node:assert/strict";
import { it } from "node:test";

import type { SourcingRunScoredRow } from "@provena/application";

import {
  sourcingCanaryCases,
  type SourcingCanaryCaseId,
  type SourcingCanaryDependencies,
  type SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";
import {
  createCanaryRunEvaluationPort,
  evidenceContents,
  runSourcingCanaryCli,
  sourcingCanarySyntheticInputs,
} from "./sourcing-canary.js";

const judgementPrompt = {
  capability: "sourcing_profile_judgement" as const,
  id: "00000000-0000-4000-8000-000000000105",
  model: "gpt-5.6-luna",
  outputSchema: {},
  promptTemplate: "Stored synthetic prompt",
  reasoningEffort: null,
  schemaHash: "schema-hash",
  templateHash: "template-hash",
  version: 1,
};

function canaryEvaluationFixture() {
  const ids = [
    "00000000-0000-4000-8000-000000000101",
    "00000000-0000-4000-8000-000000000102",
  ];
  const port = createCanaryRunEvaluationPort(
    "00000000-0000-4000-8000-000000000103",
    "00000000-0000-4000-8000-000000000104",
    [
      {
        requirementId: null,
        role: "preference",
        strategyCriterionId: "00000000-0000-4000-8000-000000000106",
        text: "Relevant experience",
        weight: "high",
      },
    ],
    [
      ids.map((id) => ({
        id,
        row: {
          profileJson: { fullName: "Synthetic Person" },
          signalScores: {
            schemaVersion: 1,
            criteria: [],
            judgementPending: 1,
            facts: {
              tenure: {
                averageMonths: null,
                currentMonths: null,
                employers: 0,
              },
              trajectory: { label: "unknown", promotions: 0, spanMonths: null },
            },
          },
        } as unknown as SourcingRunScoredRow,
      })),
    ],
    judgementPrompt,
  );
  return { ids, port };
}

it("the offline judgement port retains valid partial rows and retries only missing profiles", async () => {
  const { ids, port } = canaryEvaluationFixture();
  const jobId = "00000000-0000-4000-8000-000000000103";
  const first = await port.beginSourcingJudgementBatch({
    batchIndex: 0,
    jobId,
  });
  assert.equal(first.outcome, "claimed");
  if (first.outcome !== "claimed") return;
  assert.equal(first.attemptNumber, 1);
  assert.equal(
    (await port.beginSourcingJudgementBatch({ batchIndex: 0, jobId })).outcome,
    "busy",
  );
  const firstSettlement = {
    aiRunId: first.aiRunId,
    batchIndex: 0,
    claimToken: first.claimToken,
    costMinor: 0,
    diagnostics: {
      expectedCount: 2,
      validCount: 1,
      missingCount: 1,
      invalidCount: 1,
      reasons: { invalid_profile_shape: 1 },
    },
    errorCode: "sourcing_profile_judgement_output_invalid" as const,
    inputTokenCount: 10,
    jobId,
    outputTokenCount: 5,
    retryable: true,
    rows: [
      {
        kind: "legacy" as const,
        resultId: ids[0]!,
        score: 80,
        tier: 1,
        rankingReason: "Relevant experience",
        thresholdsVersion: 1,
        assessments: [],
      },
    ],
  };
  assert.deepEqual(await port.settleSourcingJudgementBatch(firstSettlement), {
    outcome: "settled",
    scoredCount: 1,
  });
  assert.equal(
    (await port.finalizeSourcingRunEvaluation(jobId)).outcome,
    "failed",
  );
  assert.deepEqual(await port.settleSourcingJudgementBatch(firstSettlement), {
    outcome: "replayed",
    scoredCount: 1,
  });
  const second = await port.beginSourcingJudgementBatch({
    batchIndex: 0,
    jobId,
  });
  assert.equal(second.outcome, "claimed");
  if (second.outcome !== "claimed") return;
  assert.equal(second.attemptNumber, 2);
  assert.deepEqual(
    second.rows.map((row) => row.resultId),
    [ids[1]],
  );
  assert.deepEqual(
    await port.settleSourcingJudgementBatch({
      ...firstSettlement,
      aiRunId: second.aiRunId,
      claimToken: second.claimToken,
      diagnostics: {
        expectedCount: 1,
        validCount: 1,
        missingCount: 0,
        invalidCount: 0,
        reasons: {},
      },
      errorCode: null,
      rows: [{ ...firstSettlement.rows[0]!, resultId: ids[1]! }],
    }),
    { outcome: "settled", scoredCount: 1 },
  );
  assert.equal(
    (await port.finalizeSourcingRunEvaluation(jobId)).outcome,
    "completed",
  );
  assert.equal(
    (await port.beginSourcingJudgementBatch({ batchIndex: 0, jobId })).outcome,
    "already_scored",
  );
});

it("the offline judgement port fences stale claims and caps paid attempts at three", async () => {
  const { port } = canaryEvaluationFixture();
  const jobId = "00000000-0000-4000-8000-000000000103";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const claim = await port.beginSourcingJudgementBatch({
      batchIndex: 0,
      jobId,
    });
    assert.equal(claim.outcome, "claimed");
    if (claim.outcome !== "claimed") return;
    assert.equal(claim.attemptNumber, attempt);
    const refused = {
      aiRunId: claim.aiRunId,
      batchIndex: 0,
      claimToken: claim.claimToken,
      costMinor: 0,
      diagnostics: {
        expectedCount: 2,
        validCount: 0,
        missingCount: 2,
        invalidCount: 0,
        reasons: {},
      },
      errorCode: "provider_timeout" as const,
      inputTokenCount: 0,
      jobId,
      outputTokenCount: 0,
      retryable: true,
      rows: [],
    };
    assert.deepEqual(
      await port.settleSourcingJudgementBatch({
        ...refused,
        claimToken: "stale-token",
      }),
      { outcome: "stale", scoredCount: null },
    );
    assert.deepEqual(await port.settleSourcingJudgementBatch(refused), {
      outcome: "settled",
      scoredCount: 0,
    });
  }
  assert.equal(
    (await port.beginSourcingJudgementBatch({ batchIndex: 0, jobId })).outcome,
    "retry_exhausted",
  );
  assert.equal(
    (await port.finalizeSourcingRunEvaluation(jobId)).outcome,
    "failed",
  );
  assert.equal(port.settlements().length, 3);
});

const commit = "c".repeat(40);
const authorizedArguments = [
  "execute",
  "--confirm-reviewed-f14",
  commit,
  "workspace-owner",
  "workflows-openai-project",
];

function readyPreflight(
  overrides: Partial<SourcingCanaryPreflight> = {},
): SourcingCanaryPreflight {
  return {
    backlogCount: 0,
    commit,
    commitMatches: true,
    context: Object.freeze({}),
    crustCredentialVerified: true,
    openAiCredentialVerified: true,
    priorExecution: false,
    promptsVerified: true,
    targetVerified: true,
    ...overrides,
  };
}

/** Satisfies `runSourcingCanary`'s own semantic check for `caseId`: a case
 * with a non-null `expectedTool` must show at least one call under that
 * exact tool name, or `toolExpectationMet` fails it. */
function passingInvocation(caseId: SourcingCanaryCaseId) {
  const plan = sourcingCanaryCases.find((candidate) => candidate.id === caseId);
  const expectedTool = plan?.expectedTool ?? null;
  return Object.freeze({
    crustCreditsUsed: 0,
    errorCategory: null,
    matchCount: null,
    perRoundModelMs: Object.freeze([100]),
    perToolMs: Object.freeze([]),
    schemaAccepted: true,
    semanticAccepted: true,
    tierHistogram: null,
    toolCounts:
      expectedTool === null
        ? Object.freeze({})
        : Object.freeze({ [expectedTool]: 1 }),
    usage: Object.freeze({
      inputTokens: 10,
      outputTokens: 5,
      status: "reported" as const,
      toolCalls: expectedTool === null ? 0 : 1,
    }),
  });
}

it("rejects an unrecognized mode without touching preflight", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runSourcingCanaryCli(["bogus"], {
    createInvoker: async () => {
      throw new Error("unreachable");
    },
    now: () => new Date(0),
    preflight: async () => {
      preflightCalls += 1;
      throw new Error("unreachable");
    },
    record: async () => undefined,
  });
  assert.equal(exitCode, 2);
  assert.equal(preflightCalls, 0);
});

it("rejects execute without its exact confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runSourcingCanaryCli(
    [
      "execute",
      "--confirm-reviewed-a14",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    {
      createInvoker: async () => {
        throw new Error("unreachable");
      },
      now: () => new Date(0),
      preflight: async () => {
        preflightCalls += 1;
        throw new Error("unreachable");
      },
      record: async () => undefined,
    },
  );
  assert.equal(exitCode, 2);
  assert.equal(preflightCalls, 0);
});

it("preview never calls preflight or the invoker, even with dependencies wired for execution", async (context) => {
  context.mock.method(console, "log", () => undefined);
  let preflightCalls = 0;
  let invokerCalls = 0;
  const exitCode = await runSourcingCanaryCli(["preview"], {
    createInvoker: async () => {
      invokerCalls += 1;
      return async (caseId: SourcingCanaryCaseId) => {
        void caseId;
        throw new Error("unreachable");
      };
    },
    now: () => new Date(0),
    preflight: async () => {
      preflightCalls += 1;
      return readyPreflight();
    },
    record: async () => undefined,
  });
  assert.equal(exitCode, 0);
  assert.equal(preflightCalls, 0);
  assert.equal(invokerCalls, 0);
});

it("drives every case in the fixed eight-case order and passes when each one does", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const dependencies: SourcingCanaryDependencies = {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      return passingInvocation(caseId);
    },
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async () => undefined,
  };

  const exitCode = await runSourcingCanaryCli(
    authorizedArguments,
    dependencies,
  );

  assert.equal(exitCode, 0);
  assert.deepEqual(
    caseIds,
    sourcingCanaryCases.map(({ id }) => id),
  );
});

it("stops dispatching once one case reports a blocker before execution", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => {
      throw new Error("provider composition refused");
    },
    now: () => new Date(0),
    preflight: async () => readyPreflight({ promptsVerified: false }),
    record: async () => undefined,
  });
  assert.equal(exitCode, 1);
  assert.deepEqual(caseIds, []);
});

it("stops the cohort at the first case that fails, never dispatching the rest", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      if (caseId === "vague_resolve") {
        return Object.freeze({
          ...passingInvocation(caseId),
          errorCategory: "rate_limit",
        });
      }
      return passingInvocation(caseId);
    },
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async () => undefined,
  });
  assert.equal(exitCode, 1);
  assert.deepEqual(caseIds, ["simple_turn", "vague_resolve"]);
});

it("writes metadata-only evidence carrying none of the synthetic inputs", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => async (caseId) => passingInvocation(caseId),
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async (report) => {
      recorded.push(evidenceContents(report, undefined));
    },
  });
  assert.equal(exitCode, 0);
  assert(recorded.length > 0);
  const inputs = sourcingCanarySyntheticInputs();
  assert(inputs.length > 0);
  for (const serialized of [...recorded, ...printed]) {
    for (const input of inputs) {
      assert(
        !serialized.includes(input),
        "evidence must never carry a synthetic input string",
      );
    }
  }
});
