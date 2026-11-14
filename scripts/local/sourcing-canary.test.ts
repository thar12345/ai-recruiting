import assert from "node:assert/strict";
import { it } from "node:test";

import type { SourcingRunScoredRow } from "@provena/application";
import type { SourcingSignalScores } from "@provena/contracts";

import {
  sourcingCanaryCases,
  sourcingCanaryReservation,
  sourcingCanaryReservationFor,
  type SourcingCanaryCaseId,
  type SourcingCanaryDependencies,
  type SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";
import {
  invalidOutputInvocationFor,
  passingInvocationFor,
} from "./sourcing-canary-test-support.js";
import {
  localSourcingCanaryExecuteEvidenceRepoPath,
  sourcingCanaryAttemptTarget,
} from "./sourcing-canary-system.js";
import {
  createCanaryRunEvaluationPort,
  evidenceContents,
  runSourcingCanaryCli,
  sourcingCanarySyntheticInputs,
} from "./sourcing-canary.js";

const judgementPrompt = {
  capability: "sourcing_profile_judgement" as const,
  id: "00000000-0000-4000-8000-000000000105",
  model: "gpt-6-sol",
  outputSchema: {},
  promptTemplate: "Stored synthetic prompt",
  reasoningEffort: "medium" as const,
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
    cost: { costMicroUsd: 0, status: "calculated" as const },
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
    projectionVersion: 1,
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
      cost: { status: "unknown" as const },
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
      projectionVersion: 1,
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

it("the offline judgement port claims a checklist run with the prompt row's own effort and each row's staged code evidence", async () => {
  const jobId = "00000000-0000-4000-8000-000000000103";
  const evidence = {
    evaluatorVersion: 1,
    schemaVersion: 6 as const,
    closeness: 1,
    judgement: { state: "none" as const },
    requirements: [],
  };
  const signalScores = {
    schemaVersion: 1 as const,
    criteria: [],
    judgementPending: 0,
    facts: {
      tenure: { averageMonths: null, currentMonths: null, employers: 0 },
      trajectory: { label: "unknown", promotions: 0, spanMonths: null },
    },
  } as unknown as SourcingSignalScores;
  const port = createCanaryRunEvaluationPort(
    jobId,
    "00000000-0000-4000-8000-000000000104",
    [
      {
        requirementId: "carried-a-quota",
        role: "requirement",
        strategyCriterionId: "00000000-0000-4000-8000-000000000106",
        text: "Synthetic requirement",
        weight: "high",
      },
    ],
    [
      [
        {
          id: "00000000-0000-4000-8000-000000000101",
          provisional: {
            band: "near_miss",
            evidence,
            matchScore: 61.5,
            signalScores,
          },
          row: {
            profileJson: { fullName: "Synthetic Person" },
            signalScores: { schemaVersion: 1 },
          } as unknown as SourcingRunScoredRow,
        },
      ],
    ],
    judgementPrompt,
    { runKind: "checklist" },
  );
  const claim = await port.beginSourcingJudgementBatch({
    batchIndex: 0,
    jobId,
  });
  assert.equal(claim.outcome, "claimed");
  if (claim.outcome !== "claimed") return;
  assert.equal(claim.runKind, "checklist");
  assert.equal(
    claim.reasoningEffort,
    "medium",
    "the judge must send the prompt row's own effort, not fall back to low",
  );
  assert.equal(claim.model, "gpt-6-sol");
  assert.equal(claim.rows[0]?.provisionalBand, "near_miss");
  assert.equal(claim.rows[0]?.provisionalMatchScore, 61.5);
  assert.deepEqual(claim.rows[0]?.codeChecklistEvidence, evidence);
  assert.equal(claim.rows[0]?.signalScoresJson, signalScores);
});

it("a legacy judgement claim keeps a null staged evidence and the prompt row's effort", async () => {
  const { port } = canaryEvaluationFixture();
  const claim = await port.beginSourcingJudgementBatch({
    batchIndex: 0,
    jobId: "00000000-0000-4000-8000-000000000103",
  });
  assert.equal(claim.outcome, "claimed");
  if (claim.outcome !== "claimed") return;
  assert.equal(claim.runKind, "legacy");
  assert.equal(claim.reasoningEffort, "medium");
  assert.equal(claim.rows[0]?.codeChecklistEvidence, null);
  assert.equal(claim.rows[0]?.provisionalBand, null);
});

it("the synthetic inputs include both reference requests, the free-text answers and the judgement condition verbatim", () => {
  const inputs = sourcingCanarySyntheticInputs();
  assert(
    inputs.some((input) =>
      input.startsWith("find me software engineers in SF"),
    ),
  );
  assert(
    inputs.some((input) => input.startsWith("SDRs who have worked at Ramp")),
  );
  assert(inputs.some((input) => /carried a quota/iu.test(input)));
  assert(inputs.some((input) => /staffing agencies/iu.test(input)));
});

const commit = "c".repeat(40);
const authorizedArguments = [
  "execute",
  "--confirm-reviewed-pro-490",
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
    exaCredentialVerified: true,
    openAiCredentialVerified: true,
    pinnedModels: ["gpt-6-sol"],
    priorExecution: false,
    promptsVerified: true,
    targetVerified: true,
    ...overrides,
  };
}

/** Satisfies `runSourcingCanary`'s own semantic check for `caseId`: its
 * expected tool, its acceptance criteria and its pinned bounds. */
const passingInvocation = passingInvocationFor;

const refusingDependencies: SourcingCanaryDependencies = {
  createInvoker: async () => {
    throw new Error("unreachable");
  },
  now: () => new Date(0),
  preflight: async () => {
    throw new Error("unreachable");
  },
  record: async () => undefined,
};

const baseReport = {
  authorization: {
    operator: "workspace-owner",
    project: "workflows-openai-project",
  },
  blockers: [],
  cases: [],
  commit,
  completedAt: null,
  reservation: sourcingCanaryReservation,
  startedAt: null,
  status: "running" as const,
};

it("rejects an unrecognized mode without touching preflight", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runSourcingCanaryCli(["bogus"], {
    ...refusingDependencies,
    preflight: async () => {
      preflightCalls += 1;
      throw new Error("unreachable");
    },
  });
  assert.equal(exitCode, 2);
  assert.equal(preflightCalls, 0);
});

it("rejects execute without its exact confirmation label, and the retired labels and continue mode", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (const label of [
    "--confirm-reviewed-a14",
    "--confirm-reviewed-f14",
    "--confirm-reviewed-s7-attempt",
    "--confirm-reviewed-pro-490-attempt",
  ]) {
    assert.equal(
      await runSourcingCanaryCli(
        [
          "execute",
          label,
          commit,
          "workspace-owner",
          "workflows-openai-project",
        ],
        refusingDependencies,
      ),
      2,
      label,
    );
  }
  // The continuation phase and its hard-coded predecessor are gone.
  assert.equal(
    await runSourcingCanaryCli(
      [
        "continue",
        "--confirm-reviewed-s7-continuation",
        commit,
        "workspace-owner",
        "workflows-openai-project",
      ],
      refusingDependencies,
    ),
    2,
  );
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

it("preview prints the five-dollar Exa cap in the reservation, and an explicit cap when one is given", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  assert.equal(
    await runSourcingCanaryCli(["preview"], refusingDependencies),
    0,
  );
  assert.equal(JSON.parse(printed[0]!).reservation.exaUsdCap, 5);
  assert.equal(
    await runSourcingCanaryCli(
      ["preview", "--exa-cap-usd", "7.5"],
      refusingDependencies,
    ),
    0,
  );
  assert.equal(JSON.parse(printed[1]!).reservation.exaUsdCap, 7.5);
  assert.equal(
    JSON.parse(printed[1]!).reservation.exaUsdWorstCase,
    sourcingCanaryReservation.exaUsdWorstCase,
  );
});

it("refuses a malformed, repeated or zero Exa cap before anything runs", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (const flags of [
    ["--exa-cap-usd"],
    ["--exa-cap-usd", "0"],
    ["--exa-cap-usd", "-1"],
    ["--exa-cap-usd", "five"],
    ["--exa-cap-usd", "1", "--exa-cap-usd", "2"],
  ]) {
    assert.equal(
      await runSourcingCanaryCli(
        [...authorizedArguments, ...flags],
        refusingDependencies,
      ),
      2,
      flags.join(" "),
    );
  }
});

it("execute takes the Exa cap flag wherever it sits and reports it in the reservation", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(
    ["execute", "--exa-cap-usd", "2", ...authorizedArguments.slice(1)],
    {
      ...refusingDependencies,
      createInvoker: async () => async (caseId) => passingInvocation(caseId),
      preflight: async () => readyPreflight(),
    },
  );
  assert.equal(exitCode, 0);
  assert.equal(JSON.parse(printed[0]!).reservation.exaUsdCap, 2);
});

it("drives every case in the fixed ten-case order and passes when each one does", async (context) => {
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
  assert.equal(caseIds.length, 10);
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

it("reports a missing Exa key as a blocker, naming the variable and no value", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    ...refusingDependencies,
    preflight: async () => readyPreflight({ exaCredentialVerified: false }),
  });
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(printed[0]!).blockers, [
    "exa_credential_unavailable",
  ]);
});

it("stops the cohort at the first case that fails, never dispatching the rest", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      if (caseId === "vague_web_search_turn") {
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
  assert.deepEqual(caseIds, ["plain_answer_turn", "vague_web_search_turn"]);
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

it("evidence records the Exa spend, the cap and the Exa format, with no predecessor", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => async (caseId) =>
      Object.freeze({
        ...passingInvocation(caseId),
        exaCostMicroUsd: caseId === "plain_answer_turn" ? 14_000 : 0,
      }),
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async (report) => {
      recorded.push(evidenceContents(report, undefined));
    },
  });
  assert.equal(exitCode, 0);
  const evidence = JSON.parse(recorded.at(-1)!) as Record<string, unknown>;
  assert.equal(evidence["formatVersion"], "local-sourcing-canary-v2");
  assert.deepEqual(evidence["exaSpend"], {
    capMicroUsd: 5_000_000,
    spentMicroUsd: 14_000,
  });
  assert.equal("predecessorEvidence" in evidence, false);
  assert.equal(
    (evidence["cases"] as { exaCostMicroUsd: number }[])[0]?.exaCostMicroUsd,
    14_000,
  );
  assert.equal((evidence["reservation"] as { exaUsdCap: number }).exaUsdCap, 5);
  // The Crust-era keys are gone.
  assert.doesNotMatch(recorded.at(-1)!, /crustCredit/u);
});

it("a refused Exa call is recorded as exa_budget_exhausted with the spend so far, and nothing further is dispatched", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(
    [...authorizedArguments, "--exa-cap-usd", "0.02"],
    {
      createInvoker: async () => async (caseId) => {
        caseIds.push(caseId);
        if (caseId === "nyc_sdr_clarify_turn") {
          return Object.freeze({
            ...passingInvocation(caseId),
            errorCategory: "credits",
            errorCode: "exa_budget_exhausted",
            exaCostMicroUsd: 14_000,
            schemaAccepted: false,
            semanticAccepted: false,
          });
        }
        return passingInvocation(caseId);
      },
      now: () => new Date(0),
      preflight: async () => readyPreflight(),
      record: async (report) => {
        recorded.push(evidenceContents(report, undefined));
      },
    },
  );
  assert.equal(exitCode, 1);
  assert.deepEqual(caseIds, [
    "plain_answer_turn",
    "vague_web_search_turn",
    "nyc_sdr_clarify_turn",
  ]);
  const evidence = JSON.parse(recorded.at(-1)!) as {
    cases: { caseId: string; errorCode: string | null }[];
    exaSpend: { spentMicroUsd: number };
    status: string;
  };
  assert.equal(evidence.status, "failed");
  assert.equal(evidence.cases.at(-1)?.errorCode, "exa_budget_exhausted");
  assert.equal(evidence.exaSpend.spentMicroUsd, 14_000);
});

it("execute keeps its own guard: a prior attempt still blocks it and a predecessor never matters", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(authorizedArguments, {
    createInvoker: async () => {
      throw new Error("unreachable");
    },
    now: () => new Date(0),
    preflight: async () =>
      readyPreflight({ predecessorVerified: true, priorExecution: true }),
    record: async () => undefined,
  });
  assert.equal(exitCode, 1);
  assert.match(printed.join("\n"), /cohort_already_attempted/u);
});

const predecessorSha256 = "d".repeat(64);
const attemptArguments = (attempt = "2", sha256 = predecessorSha256) => [
  "attempt",
  "--confirm-reviewed-pro-490-attempt",
  attempt,
  sha256,
  commit,
  "workspace-owner",
  "workflows-openai-project",
];

it("rejects attempt without its exact confirmation label, number or hash", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const bad: readonly (readonly string[])[] = [
    // The other phases' labels.
    ["attempt", "--confirm-reviewed-pro-490", ...attemptArguments().slice(2)],
    [
      "attempt",
      "--confirm-reviewed-s7-attempt",
      ...attemptArguments().slice(2),
    ],
    ["attempt", "--confirm-reviewed-f14", ...attemptArguments().slice(2)],
    // The confirmed phases' arity.
    attemptArguments().slice(0, 6),
    [...attemptArguments(), "extra"],
    // The number: below the chain, not an integer, or unreasonable.
    attemptArguments("1"),
    attemptArguments("0"),
    attemptArguments("02"),
    attemptArguments("2.5"),
    attemptArguments("-2"),
    attemptArguments("100"),
    attemptArguments("abc"),
    // The hash: not 64 lowercase hex characters.
    attemptArguments("2", "d".repeat(63)),
    attemptArguments("2", "D".repeat(64)),
    attemptArguments("2", `${"d".repeat(63)}g`),
    attemptArguments("2", ""),
  ];
  for (const arguments_ of bad) {
    assert.equal(
      await runSourcingCanaryCli(arguments_, refusingDependencies),
      2,
      arguments_.join(" "),
    );
  }
});

it("rejects execute under the attempt confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  assert.equal(
    await runSourcingCanaryCli(
      [
        "execute",
        "--confirm-reviewed-pro-490-attempt",
        commit,
        "workspace-owner",
        "workflows-openai-project",
      ],
      refusingDependencies,
    ),
    2,
  );
});

it("attempt drives the full cohort once its failed predecessor is verified", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(attemptArguments("3"), {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      return passingInvocation(caseId);
    },
    now: () => new Date(0),
    preflight: async () => readyPreflight({ predecessorVerified: true }),
    record: async () => undefined,
  });
  assert.equal(exitCode, 0);
  assert.deepEqual(
    caseIds,
    sourcingCanaryCases.map(({ id }) => id),
  );
});

it("attempt takes the commit and authorization after its number and hash", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(
    [
      "attempt",
      "--confirm-reviewed-pro-490-attempt",
      "2",
      predecessorSha256,
      commit,
      "someone-else",
      "workflows-openai-project",
    ],
    {
      ...refusingDependencies,
      preflight: async () => {
        throw new Error("an unauthorized attempt must not reach preflight");
      },
    },
  );
  assert.equal(exitCode, 1);
  assert.match(printed.join("\n"), /authorization_missing/u);
});

it("attempt blocks without a verified failed predecessor or over its own evidence, dispatching nothing", async (context) => {
  context.mock.method(console, "log", () => undefined);
  let invokerCalls = 0;
  for (const overrides of [
    { predecessorVerified: false },
    {},
    { predecessorVerified: true, priorExecution: true },
  ]) {
    const exitCode = await runSourcingCanaryCli(attemptArguments(), {
      createInvoker: async () => {
        invokerCalls += 1;
        return async () => {
          throw new Error("unreachable");
        };
      },
      now: () => new Date(0),
      preflight: async () => readyPreflight(overrides),
      record: async () => {
        throw new Error("a blocked attempt must record nothing");
      },
    });
    assert.equal(exitCode, 1);
  }
  assert.equal(invokerCalls, 0);
});

it("attempt evidence carries its number, format and the operator-pinned predecessor", () => {
  const second = JSON.parse(
    evidenceContents(
      baseReport,
      undefined,
      "attempt",
      sourcingCanaryAttemptTarget(2, predecessorSha256),
    ),
  ) as Record<string, unknown>;
  assert.equal(second["formatVersion"], "local-sourcing-canary-attempt-v2");
  assert.equal(second["attempt"], 2);
  assert.deepEqual(second["predecessorEvidence"], {
    path: localSourcingCanaryExecuteEvidenceRepoPath,
    sha256: predecessorSha256,
  });
  assert.equal(
    (second["cohort"] as readonly unknown[]).length,
    sourcingCanaryCases.length,
  );

  const fifth = JSON.parse(
    evidenceContents(
      baseReport,
      undefined,
      "attempt",
      sourcingCanaryAttemptTarget(5, "e".repeat(64)),
    ),
  ) as Record<string, unknown>;
  assert.equal(fifth["attempt"], 5);
  assert.deepEqual(fifth["predecessorEvidence"], {
    path: "scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_4_EVIDENCE.json",
    sha256: "e".repeat(64),
  });

  // The execute format carries no attempt number.
  const initial = JSON.parse(
    evidenceContents(baseReport, undefined, "initial"),
  ) as Record<string, unknown>;
  assert.equal("attempt" in initial, false);
  assert.throws(() => evidenceContents(baseReport, undefined, "attempt"));
});

it("attempt evidence and output carry none of the synthetic inputs, even for a failing turn", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(attemptArguments(), {
    createInvoker: async () => async (caseId) =>
      caseId === "vague_web_search_turn"
        ? invalidOutputInvocationFor(caseId)
        : passingInvocation(caseId),
    now: () => new Date(0),
    preflight: async () => readyPreflight({ predecessorVerified: true }),
    record: async (report) => {
      recorded.push(
        evidenceContents(
          report,
          undefined,
          "attempt",
          sourcingCanaryAttemptTarget(2, predecessorSha256),
        ),
      );
    },
  });
  // A finding is not a pass, but the cohort ran to the end.
  assert.equal(exitCode, 1);
  assert(recorded.length > 0);
  assert(recorded.at(-1)!.includes("envelope_schema_invalid"));
  const inputs = sourcingCanarySyntheticInputs();
  for (const serialized of [...recorded, ...printed]) {
    for (const input of inputs) {
      assert(
        !serialized.includes(input),
        "attempt evidence must never carry a synthetic input string",
      );
    }
  }
});

const rehearsalArguments = (
  cases = "nyc_sdr_scan",
  out = ".canary-rehearsal/nyc.json",
) => [
  "rehearse",
  "--cases",
  cases,
  "--out",
  out,
  "workspace-owner",
  "workflows-openai-project",
];

it("rejects a rehearsal with the wrong shape, unknown cases or an out path inside the evidence directory", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const bad: readonly (readonly string[])[] = [
    ["rehearse"],
    ["rehearse", "--cases", "plain_answer_turn"],
    rehearsalArguments().slice(0, 6),
    [...rehearsalArguments(), "extra"],
    // The flags in the wrong order or the wrong names.
    [
      "rehearse",
      "--out",
      ".canary-rehearsal/x.json",
      "--cases",
      "plain_answer_turn",
      "workspace-owner",
      "workflows-openai-project",
    ],
    [
      "rehearse",
      "--cases",
      "plain_answer_turn",
      "--to",
      ".canary-rehearsal/x.json",
      "workspace-owner",
      "workflows-openai-project",
    ],
    // The case list: unknown (the Crust-era ids too), empty items, repeats.
    rehearsalArguments("nope"),
    rehearsalArguments("simple_turn"),
    rehearsalArguments("plain_answer_turn,nope"),
    rehearsalArguments(""),
    rehearsalArguments("plain_answer_turn,,vague_web_search_turn"),
    rehearsalArguments("plain_answer_turn,plain_answer_turn"),
    // The report path: inside scripts/local/canary-evidence/, not a .json file, empty.
    rehearsalArguments(
      "plain_answer_turn",
      "scripts/local/canary-evidence/rehearsal.json",
    ),
    rehearsalArguments(
      "plain_answer_turn",
      "scripts/local/canary-evidence/nested/rehearsal.json",
    ),
    rehearsalArguments(
      "plain_answer_turn",
      "./scripts/local/canary-evidence/../canary-evidence/rehearsal.json",
    ),
    rehearsalArguments("plain_answer_turn", "docs"),
    rehearsalArguments("plain_answer_turn", ".canary-rehearsal/x.txt"),
    rehearsalArguments("plain_answer_turn", ""),
  ];
  for (const arguments_ of bad) {
    assert.equal(
      await runSourcingCanaryCli(arguments_, refusingDependencies),
      2,
      arguments_.join(" "),
    );
  }
});

it("rejects the other modes' labels and arity under rehearse", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (const arguments_ of [
    [
      "rehearse",
      "--confirm-reviewed-pro-490",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    [
      "execute",
      "--cases",
      "plain_answer_turn",
      "--out",
      ".canary-rehearsal/x.json",
      "workspace-owner",
      "workflows-openai-project",
    ],
  ]) {
    assert.equal(
      await runSourcingCanaryCli(arguments_, refusingDependencies),
      2,
    );
  }
});

it("rehearse runs only the named cases and their dependencies, with no commit or predecessor", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(
    rehearsalArguments("nyc_sdr_scan"),
    {
      createInvoker: async () => async (caseId) => {
        caseIds.push(caseId);
        return passingInvocation(caseId);
      },
      now: () => new Date(0),
      // Any clean commit, no predecessor, an earlier execution on record.
      preflight: async () =>
        readyPreflight({
          commit: "e".repeat(40),
          predecessorVerified: false,
          priorExecution: true,
        }),
      record: async () => undefined,
    },
  );
  assert.equal(exitCode, 0);
  assert.deepEqual(caseIds, [
    "nyc_sdr_clarify_turn",
    "nyc_sdr_proposal_turn",
    "nyc_sdr_scan",
  ]);
});

it("rehearse takes its authorization words after its flags and the Exa cap flag", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(
    [
      "rehearse",
      "--cases",
      "plain_answer_turn",
      "--out",
      ".canary-rehearsal/x.json",
      "someone-else",
      "workflows-openai-project",
      "--exa-cap-usd",
      "1",
    ],
    refusingDependencies,
  );
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(printed[0]!).blockers, ["authorization_missing"]);
  assert.equal(JSON.parse(printed[0]!).reservation.exaUsdCap, 1);
});

it("rehearse still blocks on every non-commit preflight check", async (context) => {
  context.mock.method(console, "log", () => undefined);
  for (const preflight of [
    readyPreflight({ targetVerified: false }),
    readyPreflight({ backlogCount: 2 }),
    readyPreflight({ promptsVerified: false }),
    readyPreflight({ openAiCredentialVerified: false }),
    readyPreflight({ exaCredentialVerified: false }),
  ]) {
    let invoked = 0;
    const exitCode = await runSourcingCanaryCli(
      rehearsalArguments("plain_answer_turn"),
      {
        createInvoker: async () => {
          invoked += 1;
          return async () => passingInvocation("plain_answer_turn");
        },
        now: () => new Date(0),
        preflight: async () => preflight,
        record: async () => undefined,
      },
    );
    assert.equal(exitCode, 1);
    assert.equal(invoked, 0);
  }
});

it("a rehearsal report names its own format and scope and is never the reviewed evidence format", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const recorded: string[] = [];
  const ran = [
    "nyc_sdr_clarify_turn",
    "nyc_sdr_proposal_turn",
    "nyc_sdr_scan",
    "nyc_sdr_find_more",
    "nyc_sdr_judgement",
  ];
  await runSourcingCanaryCli(rehearsalArguments("nyc_sdr_judgement"), {
    createInvoker: async () => async (caseId) => passingInvocation(caseId),
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async (report) => {
      const resolved = sourcingCanaryCases.filter((item) =>
        ran.includes(item.id),
      );
      recorded.push(
        evidenceContents(report, undefined, "rehearsal", undefined, {
          cases: resolved,
          requested: ["nyc_sdr_judgement"],
        }),
      );
    },
  });
  const last = JSON.parse(recorded.at(-1)!);
  assert.equal(last.formatVersion, "local-sourcing-canary-rehearsal-v2");
  assert.deepEqual(last.rehearsal, {
    ran,
    requested: ["nyc_sdr_judgement"],
  });
  assert.deepEqual(
    last.cohort.map((item: { id: string }) => item.id),
    ran,
  );
  assert.equal(last.predecessorEvidence, undefined);
  assert.equal(last.cases.length, ran.length);
  assert.equal(last.reservation.exaUsdCap, 5);
  assert(
    last.reservation.exaUsdWorstCase <
      sourcingCanaryReservation.exaUsdWorstCase,
  );
  assert.deepEqual(
    last.reservation,
    sourcingCanaryReservationFor(
      sourcingCanaryCases.filter((item) => ran.includes(item.id)),
    ),
  );
  assert.throws(() =>
    evidenceContents(JSON.parse("{}"), undefined, "rehearsal"),
  );
});
