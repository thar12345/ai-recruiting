import assert from "node:assert/strict";
import { it } from "node:test";

import type { SourcingRunScoredRow } from "@provena/application";
import type { SourcingSignalScores } from "@provena/contracts";

import {
  sourcingCanaryCases,
  sourcingCanaryReservation,
  type SourcingCanaryCaseId,
  type SourcingCanaryDependencies,
  type SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";
import {
  invalidOutputInvocationFor,
  passingInvocationFor,
} from "./sourcing-canary-test-support.js";
import {
  localSourcingCanaryContinuationEvidenceRepoPath,
  localSourcingCanaryPredecessorEvidenceSha256,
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

it("the synthetic inputs include both reference requests and the judgement condition verbatim", () => {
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

it("drives every case in the fixed sixteen-case order and passes when each one does", async (context) => {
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

const continuationArguments = [
  "continue",
  "--confirm-reviewed-s7-continuation",
  commit,
  "workspace-owner",
  "workflows-openai-project",
];

it("rejects continue without its exact confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  for (const label of ["--confirm-reviewed-f14", "--confirm-reviewed-a14"]) {
    const exitCode = await runSourcingCanaryCli(
      [
        "continue",
        label,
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
  }
  assert.equal(preflightCalls, 0);
});

it("rejects execute under the continuation's confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const exitCode = await runSourcingCanaryCli(
    ["execute", ...continuationArguments.slice(1)],
    {
      createInvoker: async () => {
        throw new Error("unreachable");
      },
      now: () => new Date(0),
      preflight: async () => {
        throw new Error("unreachable");
      },
      record: async () => undefined,
    },
  );
  assert.equal(exitCode, 2);
});

it("continue drives the full sixteen-case cohort once its failed predecessor is verified", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(continuationArguments, {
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

it("continue blocks without a verified failed predecessor, dispatching nothing", async (context) => {
  context.mock.method(console, "log", () => undefined);
  let invokerCalls = 0;
  for (const overrides of [{ predecessorVerified: false }, {}]) {
    const exitCode = await runSourcingCanaryCli(continuationArguments, {
      createInvoker: async () => {
        invokerCalls += 1;
        return async () => {
          throw new Error("unreachable");
        };
      },
      now: () => new Date(0),
      preflight: async () => readyPreflight(overrides),
      record: async () => {
        throw new Error("a blocked continuation must record nothing");
      },
    });
    assert.equal(exitCode, 1);
  }
  assert.equal(invokerCalls, 0);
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

it("continuation evidence carries the hash-pinned predecessor and its own format version", () => {
  const report = {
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
  const continuation = JSON.parse(
    evidenceContents(report, undefined, "continuation"),
  ) as Record<string, unknown>;
  assert.equal(
    continuation["formatVersion"],
    "local-sourcing-canary-continuation-v1",
  );
  assert.deepEqual(continuation["predecessorEvidence"], {
    path: "scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_EVIDENCE.json",
    sha256: localSourcingCanaryPredecessorEvidenceSha256,
  });
  assert.equal(
    (continuation["cohort"] as readonly unknown[]).length,
    sourcingCanaryCases.length,
  );

  const initial = JSON.parse(evidenceContents(report, undefined)) as Record<
    string,
    unknown
  >;
  assert.equal(initial["formatVersion"], "local-sourcing-canary-v1");
  assert.equal("predecessorEvidence" in initial, false);
});

it("continuation evidence and output carry none of the synthetic inputs", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(continuationArguments, {
    createInvoker: async () => async (caseId) => passingInvocation(caseId),
    now: () => new Date(0),
    preflight: async () => readyPreflight({ predecessorVerified: true }),
    record: async (report) => {
      recorded.push(evidenceContents(report, undefined, "continuation"));
    },
  });
  assert.equal(exitCode, 0);
  assert(recorded.length > 0);
  const inputs = sourcingCanarySyntheticInputs();
  for (const serialized of [...recorded, ...printed]) {
    for (const input of inputs) {
      assert(
        !serialized.includes(input),
        "continuation evidence must never carry a synthetic input string",
      );
    }
  }
});

const predecessorSha256 = "d".repeat(64);
const attemptArguments = (attempt = "3", sha256 = predecessorSha256) => [
  "attempt",
  "--confirm-reviewed-s7-attempt",
  attempt,
  sha256,
  commit,
  "workspace-owner",
  "workflows-openai-project",
];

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

it("rejects attempt without its exact confirmation label, number or hash", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const bad: readonly (readonly string[])[] = [
    // The other phases' labels.
    [
      "attempt",
      "--confirm-reviewed-s7-continuation",
      "3",
      predecessorSha256,
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    ["attempt", "--confirm-reviewed-f14", ...attemptArguments().slice(2)],
    // The confirmed phases' arity.
    attemptArguments().slice(0, 6),
    [...attemptArguments(), "extra"],
    // The number: below the chain, not an integer, or unreasonable.
    attemptArguments("2"),
    attemptArguments("1"),
    attemptArguments("0"),
    attemptArguments("03"),
    attemptArguments("3.5"),
    attemptArguments("-3"),
    attemptArguments("100"),
    attemptArguments("abc"),
    // The hash: not 64 lowercase hex characters.
    attemptArguments("3", "d".repeat(63)),
    attemptArguments("3", "D".repeat(64)),
    attemptArguments("3", `${"d".repeat(63)}g`),
    attemptArguments("3", ""),
  ];
  for (const arguments_ of bad) {
    assert.equal(
      await runSourcingCanaryCli(arguments_, refusingDependencies),
      2,
      arguments_.join(" "),
    );
  }
});

it("rejects execute and continue under the attempt confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (const mode of ["execute", "continue"]) {
    assert.equal(
      await runSourcingCanaryCli(
        [
          mode,
          "--confirm-reviewed-s7-attempt",
          commit,
          "workspace-owner",
          "workflows-openai-project",
        ],
        refusingDependencies,
      ),
      2,
    );
  }
});

it("attempt drives the full cohort once its failed predecessor is verified", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: SourcingCanaryCaseId[] = [];
  const exitCode = await runSourcingCanaryCli(attemptArguments("4"), {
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
      "--confirm-reviewed-s7-attempt",
      "3",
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
  const report = {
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
  const third = JSON.parse(
    evidenceContents(
      report,
      undefined,
      "attempt",
      sourcingCanaryAttemptTarget(3, predecessorSha256),
    ),
  ) as Record<string, unknown>;
  assert.equal(third["formatVersion"], "local-sourcing-canary-attempt-v1");
  assert.equal(third["attempt"], 3);
  assert.deepEqual(third["predecessorEvidence"], {
    path: localSourcingCanaryContinuationEvidenceRepoPath,
    sha256: predecessorSha256,
  });
  assert.equal(
    (third["cohort"] as readonly unknown[]).length,
    sourcingCanaryCases.length,
  );

  const fifth = JSON.parse(
    evidenceContents(
      report,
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

  // The other formats carry no attempt number.
  for (const phase of ["initial", "continuation"] as const) {
    const other = JSON.parse(
      evidenceContents(report, undefined, phase),
    ) as Record<string, unknown>;
    assert.equal("attempt" in other, false, phase);
  }
  assert.throws(() => evidenceContents(report, undefined, "attempt"));
});

it("attempt evidence and output carry none of the synthetic inputs, even for a failing turn", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const recorded: string[] = [];
  const exitCode = await runSourcingCanaryCli(attemptArguments(), {
    createInvoker: async () => async (caseId) =>
      caseId === "vague_resolve"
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
          sourcingCanaryAttemptTarget(3, predecessorSha256),
        ),
      );
    },
  });
  // A finding is not a pass, but the cohort ran to the end.
  assert.equal(exitCode, 1);
  assert(recorded.length > 0);
  assert(recorded.at(-1)!.includes("spec_schema_invalid"));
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

it("rejects a rehearsal with the wrong shape, unknown cases or an out path inside docs", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const bad: readonly (readonly string[])[] = [
    ["rehearse"],
    ["rehearse", "--cases", "simple_turn"],
    rehearsalArguments().slice(0, 6),
    [...rehearsalArguments(), "extra"],
    // The flags in the wrong order or the wrong names.
    [
      "rehearse",
      "--out",
      ".canary-rehearsal/x.json",
      "--cases",
      "simple_turn",
      "workspace-owner",
      "workflows-openai-project",
    ],
    [
      "rehearse",
      "--cases",
      "simple_turn",
      "--to",
      ".canary-rehearsal/x.json",
      "workspace-owner",
      "workflows-openai-project",
    ],
    // The case list: unknown, empty items, repeats.
    rehearsalArguments("nope"),
    rehearsalArguments("simple_turn,nope"),
    rehearsalArguments(""),
    rehearsalArguments("simple_turn,,vague_resolve"),
    rehearsalArguments("simple_turn,simple_turn"),
    // The report path: inside scripts/local/canary-evidence/, not a .json file, empty.
    rehearsalArguments(
      "simple_turn",
      "scripts/local/canary-evidence/rehearsal.json",
    ),
    rehearsalArguments(
      "simple_turn",
      "scripts/local/canary-evidence/nested/rehearsal.json",
    ),
    rehearsalArguments(
      "simple_turn",
      "./scripts/local/canary-evidence/../canary-evidence/rehearsal.json",
    ),
    rehearsalArguments("simple_turn", "docs"),
    rehearsalArguments("simple_turn", ".canary-rehearsal/x.txt"),
    rehearsalArguments("simple_turn", ""),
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
      "--confirm-reviewed-f14",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    [
      "execute",
      "--cases",
      "simple_turn",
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
  assert.deepEqual(caseIds, ["nyc_sdr_turn", "nyc_sdr_scan"]);
});

it("rehearse takes its authorization words after its flags", async (context) => {
  const printed: string[] = [];
  context.mock.method(console, "log", (line: string) => {
    printed.push(line);
  });
  const exitCode = await runSourcingCanaryCli(
    [
      "rehearse",
      "--cases",
      "simple_turn",
      "--out",
      ".canary-rehearsal/x.json",
      "someone-else",
      "workflows-openai-project",
    ],
    {
      createInvoker: async () => {
        throw new Error("unreachable");
      },
      now: () => new Date(0),
      preflight: async () => {
        throw new Error("unreachable");
      },
      record: async () => undefined,
    },
  );
  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(printed[0]!).blockers, ["authorization_missing"]);
});

it("rehearse still blocks on every non-commit preflight check", async (context) => {
  context.mock.method(console, "log", () => undefined);
  for (const preflight of [
    readyPreflight({ targetVerified: false }),
    readyPreflight({ backlogCount: 2 }),
    readyPreflight({ promptsVerified: false }),
    readyPreflight({ openAiCredentialVerified: false }),
    readyPreflight({ crustCredentialVerified: false }),
  ]) {
    let invoked = 0;
    const exitCode = await runSourcingCanaryCli(
      rehearsalArguments("simple_turn"),
      {
        createInvoker: async () => {
          invoked += 1;
          return async () => passingInvocation("simple_turn");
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
  await runSourcingCanaryCli(rehearsalArguments("nyc_sdr_judgement"), {
    createInvoker: async () => async (caseId) => passingInvocation(caseId),
    now: () => new Date(0),
    preflight: async () => readyPreflight(),
    record: async (report) => {
      const resolved = sourcingCanaryCases.filter((item) =>
        [
          "nyc_sdr_turn",
          "nyc_sdr_scan",
          "nyc_sdr_find_more",
          "nyc_sdr_judgement",
        ].includes(item.id),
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
  assert.equal(last.formatVersion, "local-sourcing-canary-rehearsal-v1");
  assert.deepEqual(last.rehearsal, {
    ran: [
      "nyc_sdr_turn",
      "nyc_sdr_scan",
      "nyc_sdr_find_more",
      "nyc_sdr_judgement",
    ],
    requested: ["nyc_sdr_judgement"],
  });
  assert.deepEqual(
    last.cohort.map((item: { id: string }) => item.id),
    ["nyc_sdr_turn", "nyc_sdr_scan", "nyc_sdr_find_more", "nyc_sdr_judgement"],
  );
  assert.equal(last.predecessorEvidence, undefined);
  assert.equal(last.cases.length, 4);
  assert.equal(last.reservation.crustCreditsCap, 185);
  assert(
    last.reservation.crustCreditsWorstCase <
      sourcingCanaryReservation.crustCreditsWorstCase,
  );
  assert.throws(() =>
    evidenceContents(JSON.parse("{}"), undefined, "rehearsal"),
  );
});
