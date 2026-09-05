import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  canaryCases,
  canaryCapUsd,
  canaryReservation,
  runCanary,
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
  const records: string[] = [];
  const value: CanaryDependencies = {
    createInvoker: async () => async () => outcomes[calls++] ?? success,
    now: () => new Date(1_000 + calls * 25),
    preflight: async () => state,
    record: async (report) => {
      records.push(JSON.stringify(report));
    },
  };
  return { calls: () => calls, records, value };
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
