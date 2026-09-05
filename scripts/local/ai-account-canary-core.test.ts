import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  agentResolutionCanaryRunPlan,
  canaryCases,
  canaryCapUsd,
  canaryReservation,
  continuationCanaryRunPlan,
  partitionResolutionCanaryRunPlan,
  promptResolutionCanaryRunPlan,
  resolutionCanaryRunPlan,
  runCanary,
  strategyResolutionCanaryRunPlan,
  workflowAcceptanceRunPlan,
  type CanaryCaseId,
  type CanaryDependencies,
  type CanaryInvocation,
  type CanaryPreflight,
} from "./ai-account-canary-core.js";

const commit = "a".repeat(40);
const authorization = Object.freeze({
  operator: "workspace-owner",
  project: "workflows-openai-project",
});
const success = Object.freeze({
  errorCategory: null,
  schemaAccepted: true,
  semanticAccepted: true,
  usage: Object.freeze({
    inputTokens: 10,
    outputTokens: 20,
    status: "reported" as const,
    toolCalls: 0,
  }),
}) satisfies CanaryInvocation;

function ready(overrides: Partial<CanaryPreflight> = {}): CanaryPreflight {
  return Object.freeze({
    backlogCount: 0,
    commit,
    commitMatches: true,
    context: Object.freeze({}),
    credentialVerified: true,
    predecessorVerified: true,
    priorExecution: false,
    promptsVerified: true,
    remainingBudgetUsd: canaryCapUsd,
    targetVerified: true,
    ...overrides,
  });
}

function dependencies(
  state: CanaryPreflight,
  outcomes: readonly CanaryInvocation[] = canaryCases.map(() => success),
) {
  let calls = 0;
  const caseIds: CanaryCaseId[] = [];
  const records: string[] = [];
  const value: CanaryDependencies = {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      return outcomes[calls++] ?? success;
    },
    now: () => new Date(1_000 + calls * 25),
    preflight: async () => state,
    record: async (report) => {
      records.push(JSON.stringify(report));
    },
  };
  return { calls: () => calls, caseIds, records, value };
}

describe("local AI account canary core", () => {
  it("reserves all direct calls and all six attempts for six UI jobs", () => {
    assert.equal(canaryCases.length, 6);
    assert.equal(canaryReservation.a15LogicalJobs, 6);
    assert.equal(canaryReservation.a15MaximumProviderExecutions, 36);
    assert.equal(
      Number((canaryReservation.a14Usd + canaryReservation.a15Usd).toFixed(6)),
      39.496397,
    );
    assert(canaryReservation.a14Usd + canaryReservation.a15Usd < canaryCapUsd);
    assert.deepEqual(
      canaryCases
        .filter(({ capability }) => capability === "company_brain_generation")
        .map(({ inputTokenLimit, requestByteLimit }) => ({
          inputTokenLimit,
          requestByteLimit,
        })),
      [
        { inputTokenLimit: 5_250_000, requestByteLimit: 4_096 },
        { inputTokenLimit: 5_250_000, requestByteLimit: 4_096 },
      ],
    );
  });

  it("reserves the final six workflows after all observed A14 usage", () => {
    assert.deepEqual(
      workflowAcceptanceRunPlan.cases.map(({ id }) => id),
      [
        "role-brain-initial-synthetic-v1",
        "role-brain-diff-synthetic-v1",
        "company-brain-public-openai-grounding-v2",
        "company-brain-honest-unknown-v1",
        "strategy-generation-partitioned-v4",
        "strategy-agent-grounded-v2",
      ],
    );
    assert.deepEqual(workflowAcceptanceRunPlan.reservation, {
      a14Usd: 0,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.1432784,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 36.1445328,
    });
  });

  it("keeps preview provider-free even when a credential is available", async () => {
    const harness = dependencies(ready());
    const result = await runCanary(
      "preview",
      commit,
      authorization,
      harness.value,
    );
    assert.equal(result.status, "preview");
    assert.equal(harness.calls(), 0);
    assert.deepEqual(harness.records, []);
  });

  it("reserves prior uncertainty and only the four unfinished continuation cases", () => {
    assert.deepEqual(
      continuationCanaryRunPlan.cases.map(({ id }) => id),
      canaryCases.slice(2).map(({ id }) => id),
    );
    assert.deepEqual(continuationCanaryRunPlan.reservation, {
      a14Usd: 5.621504,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.000829,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 41.6235874,
    });
  });

  it("reserves both observed cohorts and replaces only the rejected Company review", () => {
    assert.deepEqual(
      resolutionCanaryRunPlan.cases.map(({ id }) => id),
      [
        "company-brain-public-openai-grounding-v2",
        "company-brain-honest-unknown-v1",
        "strategy-generation-synthetic-v1",
        "strategy-agent-synthetic-v1",
      ],
    );
    assert.deepEqual(resolutionCanaryRunPlan.reservation, {
      a14Usd: 5.621504,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.0145288,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 41.6372872,
    });
  });

  it("reserves observed resolution usage and only the untouched Strategy calls", () => {
    assert.deepEqual(
      strategyResolutionCanaryRunPlan.cases.map(({ id }) => id),
      ["strategy-generation-normalized-v2", "strategy-agent-synthetic-v1"],
    );
    assert.deepEqual(strategyResolutionCanaryRunPlan.reservation, {
      a14Usd: 1.327104,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.0599004,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 37.3882588,
    });
  });

  it("reserves the failed generation usage and a new prompt-bound cohort", () => {
    assert.deepEqual(
      promptResolutionCanaryRunPlan.cases.map(({ id }) => id),
      ["strategy-generation-grounded-v3", "strategy-agent-synthetic-v1"],
    );
    assert.deepEqual(promptResolutionCanaryRunPlan.reservation, {
      a14Usd: 1.327104,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.0788784,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 37.4072368,
    });
  });

  it("reserves the partition failure usage and only the untouched Strategy calls", () => {
    assert.deepEqual(
      partitionResolutionCanaryRunPlan.cases.map(({ id }) => id),
      ["strategy-generation-partitioned-v4", "strategy-agent-synthetic-v1"],
    );
    assert.deepEqual(partitionResolutionCanaryRunPlan.reservation, {
      a14Usd: 1.327104,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.0953744,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 37.4237328,
    });
  });

  it("reserves observed partition usage and only the rejected agent call", () => {
    assert.deepEqual(
      agentResolutionCanaryRunPlan.cases.map(({ id }) => id),
      ["strategy-agent-grounded-v2"],
    );
    assert.deepEqual(agentResolutionCanaryRunPlan.reservation, {
      a14Usd: 0.475136,
      a15LogicalJobs: 6,
      a15MaximumProviderExecutions: 36,
      a15Usd: 33.8540544,
      capUsd: 45,
      priorObservedUsd: 0.1269444,
      priorUnknownMaximumUsd: 2.1472,
      totalUsd: 36.6033348,
    });
  });

  it("requires the exact predecessor evidence before a continuation", async () => {
    const harness = dependencies(
      ready({ predecessorVerified: false, remainingBudgetUsd: 45 }),
    );
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      continuationCanaryRunPlan,
    );
    assert.deepEqual(result.blockers, ["predecessor_evidence_mismatch"]);
    assert.equal(harness.calls(), 0);
    assert.deepEqual(harness.records, []);
  });

  it("continues with exactly four cases and never replays completed Role calls", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      continuationCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.equal(harness.calls(), 4);
    assert.deepEqual(
      harness.caseIds,
      canaryCases.slice(2).map(({ id }) => id),
    );
    assert.equal(harness.records.length, 6);
  });

  it("resolves with exactly four cases and never replays either prior public case", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      resolutionCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.deepEqual(harness.caseIds, [
      "company-brain-public-openai-grounding-v2",
      "company-brain-honest-unknown-v1",
      "strategy-generation-synthetic-v1",
      "strategy-agent-synthetic-v1",
    ]);
    assert(!harness.caseIds.includes("company-brain-public-openai-v1"));
    assert(!harness.caseIds.includes("role-brain-initial-synthetic-v1"));
    assert(!harness.caseIds.includes("role-brain-diff-synthetic-v1"));
  });

  it("resolves Strategy with a new generation case and the untouched agent case", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      strategyResolutionCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.deepEqual(harness.caseIds, [
      "strategy-generation-normalized-v2",
      "strategy-agent-synthetic-v1",
    ]);
    assert(!harness.caseIds.includes("strategy-generation-synthetic-v1"));
  });

  it("resolves the prompt with a new generation case and the untouched agent case", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      promptResolutionCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.deepEqual(harness.caseIds, [
      "strategy-generation-grounded-v3",
      "strategy-agent-synthetic-v1",
    ]);
    assert(!harness.caseIds.includes("strategy-generation-normalized-v2"));
  });

  it("resolves the hard-leaf partition with a fresh generation case", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      partitionResolutionCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.deepEqual(harness.caseIds, [
      "strategy-generation-partitioned-v4",
      "strategy-agent-synthetic-v1",
    ]);
    assert(!harness.caseIds.includes("strategy-generation-grounded-v3"));
  });

  it("resolves the agent without replaying accepted Strategy generation", async () => {
    const harness = dependencies(ready({ remainingBudgetUsd: 45 }));
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
      agentResolutionCanaryRunPlan,
    );
    assert.equal(result.status, "passed");
    assert.deepEqual(harness.caseIds, ["strategy-agent-grounded-v2"]);
    assert(!harness.caseIds.includes("strategy-generation-partitioned-v4"));
  });

  for (const [name, state, expected] of [
    ["wrong target", { targetVerified: false }, "target_unverified"],
    ["unexpected backlog", { backlogCount: 1 }, "ai_backlog_present"],
    ["unknown prompt hash", { promptsVerified: false }, "prompt_mismatch"],
    [
      "missing credential",
      { credentialVerified: false },
      "credential_unavailable",
    ],
    ["prior execution", { priorExecution: true }, "cohort_already_attempted"],
    ["exhausted budget", { remainingBudgetUsd: 39 }, "budget_exhausted"],
  ] as const) {
    it(`blocks ${name} before dispatch`, async () => {
      const harness = dependencies(ready(state));
      const result = await runCanary(
        "execute",
        commit,
        authorization,
        harness.value,
      );
      assert.equal(result.status, "blocked");
      assert(result.blockers.includes(expected));
      assert.equal(harness.calls(), 0);
      assert.deepEqual(harness.records, []);
    });
  }

  it("requires the exact commit and fixed authorization labels", async () => {
    const harness = dependencies(ready());
    const result = await runCanary(
      "execute",
      "b".repeat(40),
      { operator: "someone-else", project: "another-project" },
      harness.value,
    );
    assert.deepEqual(result.blockers, ["authorization_missing"]);
    assert.equal(harness.calls(), 0);
  });

  it("runs six cases sequentially and records metadata without provider output", async () => {
    const harness = dependencies(ready());
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
    );
    assert.equal(result.status, "passed");
    assert.equal(harness.calls(), 6);
    assert.equal(result.cases.length, 6);
    assert.deepEqual(Object.keys(result.cases[0] ?? {}).sort(), [
      "caseId",
      "elapsedMs",
      "errorCategory",
      "estimatedCostUsd",
      "schemaAccepted",
      "semanticAccepted",
      "usage",
    ]);
    assert.equal(harness.records.length, 8);
  });

  it("records and stops after the first failed request", async () => {
    const failed = Object.freeze({ ...success, errorCategory: "rate_limit" });
    const harness = dependencies(ready(), [success, failed, success]);
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
    );
    assert.equal(result.status, "failed");
    assert.equal(harness.calls(), 2);
    assert.equal(result.cases.at(-1)?.errorCategory, "rate_limit");
  });

  it("treats missing usage as unknown and enforces returned bounds", async () => {
    const unknown = Object.freeze({
      ...success,
      usage: Object.freeze({
        inputTokens: 4_097,
        outputTokens: 0,
        status: "unknown" as const,
        toolCalls: 0,
      }),
    });
    const harness = dependencies(ready(), [unknown]);
    const result = await runCanary(
      "execute",
      commit,
      authorization,
      harness.value,
    );
    assert.equal(result.status, "failed");
    assert.equal(result.cases[0]?.estimatedCostUsd, null);
    assert.equal(result.cases[0]?.semanticAccepted, false);
  });
});
